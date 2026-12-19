'use strict';

// 本机 1 分钟数据服务（零依赖，Node 20+）：把采集器落盘的数据以 HTTP 形式提供给云端投研系统
// 用法：node datasrv.js --data-dir "D:\quant-data" --token <访问令牌> --port 8787
// 只读、仅提供 /api/* 与 /health，不做文件系统浏览；建议只监听 127.0.0.1，由内网穿透对外。

const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const argv = process.argv.slice(2);
const argOf = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
};
const DATA_DIR = path.resolve(argOf('data-dir', process.env.QUANT_DATA_DIR || path.join(__dirname, 'data')));
const PORT = Number(argOf('port', process.env.AGENT_PORT || 8787));
const HOST = argOf('host', '127.0.0.1');
const TOKEN = argOf('token', process.env.AGENT_TOKEN || '') || crypto.randomBytes(9).toString('hex');

const cache = new Map(); // key(date) -> { at, mtimeMs, index: Map(code -> rows[]) }
const MAX_DATES = 4;

function log(msg) {
  console.log(`${new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ')} ${msg}`);
}

function listDates() {
  try {
    return fs.readdirSync(DATA_DIR)
      .filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n) && fs.existsSync(path.join(DATA_DIR, n)))
      .sort();
  } catch (err) {
    return [];
  }
}

// 读取某日全部记录并建立 code → 行 索引；文件更新（含压缩切换）时自动失效
function loadDay(date) {
  const plain = path.join(DATA_DIR, date, 'min.ndjson');
  const gz = path.join(DATA_DIR, date, 'min.ndjson.gz');
  const src = fs.existsSync(plain) ? plain : fs.existsSync(gz) ? gz : null;
  if (!src) return null;
  const st = fs.statSync(src);
  const hit = cache.get(date);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.src === src) return hit.index;
  const raw = src.endsWith('.gz') ? zlib.gunzipSync(fs.readFileSync(src)).toString('utf8') : fs.readFileSync(src, 'utf8');
  const index = new Map();
  for (const line of raw.split('\n')) {
    if (!line) continue;
    const [tag, code, price, vol, amt] = line.split(',');
    if (!tag || !code) continue;
    let arr = index.get(code);
    if (!arr) { arr = []; index.set(code, arr); }
    arr.push([tag, Number(price), Number(vol) || 0, Number(amt) || 0]);
  }
  cache.delete(date);
  cache.set(date, { at: Date.now(), mtimeMs: st.mtimeMs, src, index });
  while (cache.size > MAX_DATES) cache.delete(cache.keys().next().value);
  return index;
}

// 1 分钟快照 → 分时点位（累计量额；开高低用相邻分钟价近似）
function pointsOf(rows) {
  let cumVol = 0;
  let cumAmt = 0;
  let prevPrice = null;
  return rows.map(([tag, price, vol, amt]) => {
    cumVol += vol;
    cumAmt += amt;
    const p = price > 0 ? price : prevPrice;
    const open = prevPrice != null ? prevPrice : p;
    prevPrice = p;
    return {
      t: `${tag.slice(0, 2)}:${tag.slice(2, 4)}`,
      price: p,
      vol: cumVol,
      amt: cumAmt,
      open,
      high: Math.max(open, p),
      low: Math.min(open, p)
    };
  });
}

const okAuth = (req, url) => {
  const given = req.headers['x-agent-token'] || url.searchParams.get('token') || '';
  return given && given.length === TOKEN.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(TOKEN));
};

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;
  if (p === '/health') {
    let health = null;
    try { health = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'health.json'), 'utf8')); } catch (err) {}
    const dates = listDates();
    return send(res, 200, { ok: true, service: 'quant-minute-agent', dataDir: DATA_DIR, dates: dates.length, firstDate: dates[0] || null, lastDate: dates[dates.length - 1] || null, health });
  }
  if (!okAuth(req, url)) return send(res, 401, { error: 'token 不合法' });

  if (p === '/api/days') {
    const code = (url.searchParams.get('code') || '').toLowerCase();
    const dates = listDates();
    if (!code) return send(res, 200, { dates });
    const hit = [];
    for (let i = dates.length - 1; i >= 0 && hit.length < 250; i--) {
      const idx = loadDay(dates[i]);
      if (idx && idx.has(code)) hit.push(dates[i]);
    }
    return send(res, 200, { code, dates: hit.reverse() });
  }
  if (p === '/api/minute') {
    const code = (url.searchParams.get('code') || '').toLowerCase();
    const date = (url.searchParams.get('date') || '').trim();
    if (!/^(sh|sz|bj)\d{6}$/.test(code) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return send(res, 400, { error: 'code 或 date 不合法' });
    const idx = loadDay(date);
    const rows = idx && idx.get(code);
    if (!rows || !rows.length) return send(res, 200, { code, date, gran: null, points: [], note: '本机暂无该日数据' });
    const points = pointsOf(rows);
    return send(res, 200, { code, date, gran: '1分钟', prevClose: null, points, note: null, source: 'local-agent' });
  }
  if (p === '/api/minutes-batch') {
    const codes = (url.searchParams.get('codes') || '').split(',').map((c) => c.trim().toLowerCase()).filter((c) => /^(sh|sz|bj)\d{6}$/.test(c)).slice(0, 30);
    const date = (url.searchParams.get('date') || '').trim();
    if (!codes.length || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return send(res, 400, { error: 'codes 或 date 不合法' });
    const idx = loadDay(date);
    const items = codes.map((code) => {
      const rows = idx && idx.get(code);
      return rows && rows.length ? { code, points: pointsOf(rows) } : { code, points: [] };
    });
    return send(res, 200, { date, gran: '1分钟', items, source: 'local-agent' });
  }
  if (p === '/api/stats') {
    const dates = listDates();
    let bytes = 0;
    for (const d of dates) {
      for (const f of ['min.ndjson', 'min.ndjson.gz']) {
        try { bytes += fs.statSync(path.join(DATA_DIR, d, f)).size; } catch (err) {}
      }
    }
    return send(res, 200, { dates: dates.length, firstDate: dates[0] || null, lastDate: dates[dates.length - 1] || null, bytes, mb: Number((bytes / 1048576).toFixed(2)) });
  }
  return send(res, 404, { error: 'not found' });
});

server.listen(PORT, HOST, () => {
  log(`数据服务已启动：http://${HOST}:${PORT}  数据目录 ${DATA_DIR}`);
  log(`访问令牌：${TOKEN}`);
});
