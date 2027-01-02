'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

// 读取项目根目录 .env（已在 .gitignore，不会进仓库），供本机配置大模型密钥等
try {
  const envFile = path.join(__dirname, '.env');
  if (fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
      const kv = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
      if (kv && !process.env[kv[1]]) process.env[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '');
    }
  }
} catch (err) {
  console.warn('[env] .env 读取失败：', err.message);
}
const { start, manualRefresh, STRATEGY_DEFS } = require('./src/pipeline');
const { stockDetail, fetchMinuteEastmoney } = require('./src/sources/detail');
const { getPulse } = require('./src/sources/pulse');
const { miniKlines } = require('./src/sources/board');
const { fetchQuotes, fetchKlineSina, fetchMinuteKline, fetchMinuteKlineEastmoney, fetchTodayMinute } = require('./src/sources/market');
const { state } = require('./src/store');
const live = require('./src/live');
const dca = require('./src/dca');
const simreview = require('./src/simreview');

const PORT = Number(process.env.PORT || 8000);
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function sendJson(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 64 * 1024) reject(new Error('请求体过大'));
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error('JSON 解析失败'));
      }
    });
    req.on('error', reject);
  });
}

function meta() {
  return {
    updatedAt: state.updatedAt,
    nextRefreshAt: state.nextRefreshAt,
    startedAt: state.startedAt,
    refreshing: state.refreshing,
    intervalMs: state.meta.refreshIntervalMs,
    offline: state.meta.offline,
    seedAt: state.meta.seedAt,
    lastError: state.lastError,
    phase: state.market ? state.market.phase : { phase: '初始化', open: false },
    pipeline: state.pipeline,
    sources: state.sources,
    strategyScan: state.strategyScan || null,
    counts: {
      stocks: state.market ? state.market.stocks.length : 0,
      sectors: state.sectors.length,
      news: state.news.items.length,
      signals: state.signals.length
    }
  };
}

function filterNews(url) {
  const tier = url.searchParams.get('tier');
  const direction = url.searchParams.get('direction');
  const region = url.searchParams.get('region');
  const q = (url.searchParams.get('q') || '').trim();
  const limit = Math.min(Number(url.searchParams.get('limit')) || 60, 200);
  let items = state.news.items || [];
  if (tier && tier !== 'ALL') items = items.filter((i) => i.tier === tier);
  if (direction && direction !== 'ALL') items = items.filter((i) => i.sentiment.direction === direction);
  if (region && region !== 'ALL') items = items.filter((i) => i.region === region);
  if (q) items = items.filter((i) => `${i.title}${i.digest}`.includes(q));
  return { items: items.slice(0, limit), summary: state.news.summary, total: items.length };
}

// 历史某日的分时（双击日K触发）：当日用 1 分钟真分时；更早按免费源可回溯范围降级为 5/15/30/60 分钟
// —— 本机 1 分钟数据服务（经内网穿透）：优先取自建历史，未配置或不可用时回退外部免费源 ——
const AGENT_URL = String(process.env.MINUTE_SVC_URL || '').replace(/\/+$/, '');
const AGENT_TOKEN = String(process.env.MINUTE_SVC_TOKEN || '');
const agentCache = new Map(); // code|date -> { at, data }
async function agentMinutes(code, date) {
  if (!AGENT_URL) return null;
  const key = `${code}|${date}`;
  const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const ttl = date === today ? 60 * 1000 : 30 * 60 * 1000;
  const hit = agentCache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.data;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const r = await fetch(`${AGENT_URL}/api/minute?code=${code}&date=${date}`, {
      headers: { 'x-agent-token': AGENT_TOKEN, 'ngrok-skip-browser-warning': '1' },
      signal: ctrl.signal
    });
    if (!r.ok) return null;
    const j = await r.json();
    if (!j || !Array.isArray(j.points) || !j.points.length) return null;
    agentCache.set(key, { at: Date.now(), data: j });
    if (agentCache.size > 400) agentCache.delete(agentCache.keys().next().value);
    return j;
  } catch (err) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function dayMinutes(code, date) {
  const daily = await fetchKlineSina(code, 250).catch(() => []);
  const before = daily.filter((r) => r.date < date);
  const prevClose = before.length ? before[before.length - 1].close : null;
  const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  if (date === today) {
    const pts = await fetchTodayMinute(code).catch(() => []);
    if (pts.length) return { code, date, gran: '1分钟', prevClose, points: pts, note: null };
    // 腾讯分时被限流/失败时走东财兜底（与 /api/stock 同一数据源，云端可用）
    const em = await fetchMinuteEastmoney(code).catch(() => null);
    if (em && em.points && em.points.length) {
      return { code, date, gran: '1分钟', prevClose: prevClose != null ? prevClose : em.prevClose, points: em.points, note: null };
    }
  }
  // 本机自建 1 分钟库优先（历史任意交易日都是真 1 分钟），失败再走外部免费源
  const own = await agentMinutes(code, date);
  if (own) return { ...own, prevClose: own.prevClose != null ? own.prevClose : prevClose };
  const gapDays = Math.round((Date.now() - Date.parse(`${date}T15:00:00+08:00`)) / 86400000);
  const scales = gapDays <= 30 ? [5, 15, 30, 60] : gapDays <= 100 ? [15, 30, 60] : gapDays <= 200 ? [30, 60] : [60];
  for (const sc of scales) {
    // 新浪分钟线在云端常被限流（HTTP 501）：失败或空数据时降级到东财分钟线，再继续降档
    let rows = (await fetchMinuteKline(code, sc).catch(() => [])).filter((r) => r.time.startsWith(date));
    if (!rows.length) rows = (await fetchMinuteKlineEastmoney(code, sc, date).catch(() => [])).filter((r) => r.time.startsWith(date));
    if (!rows.length) continue;
    let cum = 0;
    const points = rows.map((r) => {
      cum += r.volume;
      return { t: r.time.slice(11, 16), price: r.close, vol: cum, open: r.open, high: r.high, low: r.low };
    });
    return { code, date, gran: `${sc}分钟`, prevClose, points, note: sc === 60 ? '该日超出逐分钟范围，按 60 分钟粒度展示' : null };
  }
  return {
    code, date, gran: null, prevClose, points: [],
    note: date === today
      ? '分钟数据源暂时不可用（腾讯/东财限流），请稍后刷新重试'
      : '该日非交易日，或已超出免费分钟数据范围（约 1 年）'
  };
}

async function handleApi(req, res, url) {
  const p = url.pathname;
  // 临时：涨停池抓取中转（国内出口访问东财；数据抓取完成后删除本段）
  if (req.method === 'GET' && p === '/api/_ztpool') {
    if (url.searchParams.get('k') !== 'zpfetch2027') return sendJson(res, 403, { error: 'forbidden' });
    const date = (url.searchParams.get('date') || '').replace(/[^0-9]/g, '');
    if (!/^\d{8}$/.test(date)) return sendJson(res, 400, { error: 'date required' });
    try {
      const r = await fetch(`https://push2ex.eastmoney.com/getTopicZTPool?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=600&sort=fbt:asc&date=${date}`, {
        headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://quote.eastmoney.com/' }
      });
      const j = await r.json();
      const pool = (j.data && j.data.pool) || [];
      return sendJson(res, 200, {
        date,
        total: (j.data && j.data.tc) || 0,
        items: pool.map((it) => ({
          code: `${it.m === 1 ? 'sh' : 'sz'}${it.c}`,
          name: it.n,
          price: (Number(it.p) || 0) / 1000,
          chg: Number(it.zdp) || 0,
          amount: Number(it.amount) || 0,
          turnover: Number(it.hs) || 0,
          boards: Number(it.lbc) || 1,
          openBoards: Number(it.zbc) || 0,
          firstSeal: it.fbt ? String(it.fbt).padStart(6, '0') : null,
          lastSeal: it.lbt ? String(it.lbt).padStart(6, '0') : null,
          fund: Number(it.fund) || 0,
          sector: it.hybk || ''
        }))
      });
    } catch (err) {
      return sendJson(res, 502, { error: err.message });
    }
  }
  if (req.method === 'GET' && p === '/api/meta') return sendJson(res, 200, meta());
  if (req.method === 'GET' && p === '/api/market') return sendJson(res, 200, { market: state.market, updatedAt: state.updatedAt });
  if (req.method === 'GET' && p === '/api/pulse') {
    try {
      return sendJson(res, 200, await getPulse());
    } catch (err) {
      return sendJson(res, 502, { error: `大盘脉冲获取失败：${err.message}` });
    }
  }
  if (req.method === 'GET' && p === '/api/sectors') return sendJson(res, 200, { items: state.sectors, updatedAt: state.updatedAt });
  if (req.method === 'GET' && p === '/api/news') return sendJson(res, 200, filterNews(url));
  if (req.method === 'GET' && p === '/api/strategies') return sendJson(res, 200, { items: state.strategies, defs: STRATEGY_DEFS });
  if (req.method === 'GET' && p === '/api/signals') {
    const ss = state.strategyScan;
    return sendJson(res, 200, { items: state.signals, dayLimit: state.sanyinDayLimit || null, auction: state.sanyinAuction || null, updatedAt: state.updatedAt, scannedAt: (ss && (ss.deltaAt || ss.fullAt)) || null });
  }
  if (req.method === 'GET' && p === '/api/sentiment') return sendJson(res, 200, { sentiment: state.sentiment || null, series: state.sentimentSeries || [], updatedAt: state.updatedAt });
  if (req.method === 'GET' && p === '/api/dragon') return sendJson(res, 200, { pool: state.dragonPool || null, theme: state.theme || null, updatedAt: state.updatedAt });
  if (req.method === 'GET' && p === '/api/trades') {
    // accountsByRange.all 与 accounts 是同一份数据，只发一份（前端 all 档回退到 accounts），单次响应少约 0.9MB
    const t = state.trades || null;
    if (!t) return sendJson(res, 200, null);
    const ranges = { ...(t.accountsByRange || {}) };
    delete ranges.all;
    return sendJson(res, 200, { ...t, accountsByRange: ranges });
  }
  // 实时报价（不落库、不缓存）：给「当前持仓」最新价列提供盘中每分钟刷新用的鲜价
  if (req.method === 'GET' && p === '/api/quotes') {
    const codes = String(url.searchParams.get('codes') || '')
      .split(',')
      .map((c) => c.trim().toLowerCase())
      .filter((c) => /^(sh|sz|bj)\d{6}$/.test(c));
    const uniq = [...new Set(codes)].slice(0, 80);
    if (!uniq.length) return sendJson(res, 200, { quotes: {}, at: Date.now() });
    try {
      const map = await fetchQuotes(uniq);
      const quotes = {};
      for (const [code, q] of map) {
        if (!q || !(q.price > 0)) continue;
        quotes[code] = { price: q.price, prevClose: q.prevClose, changePct: q.changePct, ts: q.ts || '', quoteDate: q.quoteDate || '' };
      }
      return sendJson(res, 200, { quotes, at: Date.now() });
    } catch (err) {
      return sendJson(res, 502, { error: `实时报价获取失败：${err.message}` });
    }
  }
  if (req.method === 'GET' && p === '/api/live') {
    return sendJson(res, 200, await live.snapshot());
  }
  if (req.method === 'GET' && p === '/api/trades/review') {
    const period = url.searchParams.get('period') || 'week';
    const date = url.searchParams.get('date') || '';
    const strategyId = url.searchParams.get('strategy') || 'all';
    if (!state.trades) return sendJson(res, 200, null);
    return sendJson(res, 200, simreview.review(state.trades, { period, date, strategyId }));
  }
  if (req.method === 'POST' && p === '/api/trades/review/ai') {
    const body = await readBody(req);
    try {
      if (!state.trades) return sendJson(res, 400, { error: '模拟交易数据尚未生成' });
      return sendJson(res, 200, await simreview.aiReview(state.trades, body || {}));
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }
  if (req.method === 'GET' && p === '/api/live/review') {
    const period = url.searchParams.get('period') || 'week';
    const date = url.searchParams.get('date') || '';
    const strategy = url.searchParams.get('strategy') || 'all';
    return sendJson(res, 200, live.review(period, /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined, strategy));
  }
  if (req.method === 'POST' && p === '/api/live/review/ai') {
    const body = await readBody(req);
    try {
      return sendJson(res, 200, await live.aiReview(body.period, body.date, body.strategy));
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }
  if (req.method === 'POST' && p === '/api/live/prices') {
    const db = live.load();
    const r = await live.refreshPrices(db);
    return sendJson(res, 200, { ...r, data: await live.snapshot() });
  }
  if (req.method === 'PATCH' && p === '/api/live/account') {
    const body = await readBody(req);
    try {
      return sendJson(res, 200, { account: live.updateAccount(body) });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }
  if (p === '/api/live/import' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      return sendJson(res, 200, live.importDb(body));
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }
  if (p === '/api/live/positions' && req.method === 'POST') {
    const body = await readBody(req);
    try {
      return sendJson(res, 200, { item: live.addPosition(body) });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }
  if (p.startsWith('/api/live/positions/')) {
    const id = decodeURIComponent(p.split('/').pop());
    if (req.method === 'PATCH') {
      const body = await readBody(req);
      try {
        return sendJson(res, 200, { item: live.updatePosition(id, body) });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }
    if (req.method === 'DELETE') {
      try {
        return sendJson(res, 200, { item: live.removePosition(id) });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }
  }
  if (req.method === 'GET' && p.startsWith('/api/kline/')) {
    const code = p.split('/').pop().replace(/[^a-z0-9]/gi, '');
    return sendJson(res, 200, { code, closes: state.kline[code] || [] });
  }
  if (req.method === 'GET' && p === '/api/minutes') {
    const code = (url.searchParams.get('code') || '').trim();
    const date = (url.searchParams.get('date') || '').trim();
    if (!/^(sh|sz|bj)\d{6}$/.test(code) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return sendJson(res, 400, { error: 'code 或 date 不合法' });
    }
    try {
      return sendJson(res, 200, await dayMinutes(code, date));
    } catch (err) {
      return sendJson(res, 502, { error: `分时数据获取失败：${err.message}` });
    }
  }
  if (req.method === 'GET' && p === '/api/mini-kline') {
    const codes = (url.searchParams.get('codes') || '')
      .split(',')
      .map((c) => c.trim())
      .filter((c) => /^(sh|sz|bj)\d{6}$/.test(c))
      .slice(0, 30);
    if (!codes.length) return sendJson(res, 400, { error: 'codes 不能为空' });
    const days = Math.min(Math.max(Number(url.searchParams.get('days')) || 40, 10), 60);
    try {
      return sendJson(res, 200, { items: await miniKlines(codes, days) });
    } catch (err) {
      return sendJson(res, 502, { error: `迷你K线获取失败：${err.message}` });
    }
  }
  if (req.method === 'GET' && p.startsWith('/api/stock/')) {
    const code = p.split('/').pop().replace(/[^a-z0-9]/gi, '');
    if (!/^(sh|sz|bj)\d{6}$/.test(code)) return sendJson(res, 400, { error: '代码格式不正确' });
    try {
      const data = await stockDetail(code);
      const th = state.theme || {};
      const sig = (state.signals || []).find((x) => x.code === code);
      const boardIndustry = data.boardInfo && data.boardInfo.industry
        ? String(data.boardInfo.industry).split(' · ')[0]
        : '';
      // 展示优先行业映射（东财行业名）→ F10 行业链 → 信号行业；"主板"仅作最后兜底
      const sector = (th.industryMap && th.industryMap[code])
        || (data.boardInfo && data.boardInfo.industry)
        || (sig && sig.sector && sig.sector !== '主板' ? sig.sector : '')
        || '';
      const matchSector = (th.industryMap && th.industryMap[code])
        || boardIndustry
        || (sig && sig.sector)
        || '';
      return sendJson(res, 200, {
        ...data,
        sector,
        isMainTheme: !!(matchSector && (th.mainSectors || []).includes(matchSector))
      });
    } catch (err) {
      return sendJson(res, 502, { error: `行情获取失败：${err.message}` });
    }
  }
  // ---- 长期定投账本 ----
  if (req.method === 'GET' && p === '/api/dca') {
    return sendJson(res, 200, dca.snapshot());
  }
  if (req.method === 'GET' && p === '/api/dca/report') {
    const period = url.searchParams.get('period') || 'weekly';
    return sendJson(res, 200, await dca.report(period, url.searchParams.get('force') === '1'));
  }
  if (req.method === 'POST' && p === '/api/dca/refresh') {
    const r = await dca.manualRefresh();
    return sendJson(res, 200, { ...r, data: dca.snapshot() });
  }
  if (req.method === 'POST' && p === '/api/dca/items') {
    const body = await readBody(req);
    if (!String((body && body.name) || '').trim()) return sendJson(res, 400, { error: '标的名称不能为空' });
    try {
      const item = dca.addItem(body);
      return sendJson(res, 200, { item, data: dca.snapshot() });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }
  if (p === '/api/dca/settings' && req.method === 'PATCH') {
    const body = await readBody(req);
    return sendJson(res, 200, { settings: dca.updateSettings(body), data: dca.snapshot() });
  }
  if (p.startsWith('/api/dca/items/')) {
    const id = decodeURIComponent(p.split('/').pop());
    if (req.method === 'PATCH') {
      const body = await readBody(req);
      try {
        const item = dca.updateItem(id, body);
        return sendJson(res, 200, { item, data: dca.snapshot() });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }
    if (req.method === 'DELETE') {
      try {
        const r = dca.removeItem(id);
        return sendJson(res, 200, { ...r, data: dca.snapshot() });
      } catch (err) {
        return sendJson(res, 404, { error: err.message });
      }
    }
  }
  if (req.method === 'POST' && p === '/api/refresh') {
    const result = await manualRefresh();
    return sendJson(res, 200, { ...result, meta: meta() });
  }
  if (req.method === 'PATCH' && p.startsWith('/api/strategies/')) {
    const id = p.split('/').pop();
    const target = (state.strategies || []).find((s) => s.id === id);
    if (!target) return sendJson(res, 404, { error: '战法不存在' });
    const body = await readBody(req);
    if (typeof body.enabled === 'boolean') target.enabled = body.enabled;
    if (body.params && typeof body.params === 'object') {
      for (const [k, v] of Object.entries(body.params)) {
        if (k in target.params && Number.isFinite(Number(v))) target.params[k] = Number(v);
      }
    }
    return sendJson(res, 200, { strategy: target });
  }
  return sendJson(res, 404, { error: '接口不存在' });
}

function serveStatic(req, res, url) {
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';
  const filePath = path.join(PUBLIC_DIR, path.normalize(pathname));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.readFile(filePath, (err, buf) => {
    if (err) {
      fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (err2, html) => {
        if (err2) {
          res.writeHead(404);
          return res.end('Not Found');
        }
        res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
        res.end(html);
      });
      return;
    }
    const ext = path.extname(filePath);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300'
    });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      return res.end('Method Not Allowed');
    }
    serveStatic(req, res, url);
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[quantum-ai] listening on 0.0.0.0:${PORT}`);
  start();
  dca.startAutoRefresh();
});
