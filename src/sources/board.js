'use strict';

// 全市场数据：代码列表（新浪）+ 日 K 缓存（新浪），供「涨停回调战法」与市场宽度使用
const { fetchText, pool } = require('../http');
const { fetchKlineSina } = require('./market');
const { isMainBoard, isST } = require('../config');
const { recentTradeDates } = require('./limitup');

let allCache = { at: 0, codes: [] };
let codesCache = { at: 0, codes: [] };
const CODES_TTL = 24 * 60 * 60 * 1000;
const klineStore = new Map(); // code -> { at, rows }
const inflight = new Map();   // code -> Promise（并发去重）
const KLINE_TTL = 3 * 60 * 60 * 1000;

// 新浪全 A 列表（分页），code 自带 sh/sz 前缀
async function allAshareCodes() {
  if (allCache.codes.length && Date.now() - allCache.at < CODES_TTL) return allCache.codes;
  const out = [];
  for (let page = 1; page <= 80; page++) {
    const url = `https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=${page}&num=100&sort=symbol&asc=1&node=hs_a`;
    let arr;
    try {
      arr = JSON.parse(await fetchText(url, { referer: 'https://finance.sina.com.cn' }));
    } catch (err) {
      break;
    }
    if (!Array.isArray(arr) || !arr.length) break;
    for (const it of arr) {
      if (!it.symbol || !it.name) continue;
      out.push({ code: String(it.symbol).toLowerCase(), name: it.name });
    }
    if (arr.length < 100) break;
  }
  if (out.length) allCache = { at: Date.now(), codes: out };
  return out;
}

// 沪深主板且非 ST（涨停回调战法扫描范围）
async function mainBoardCodes() {
  if (codesCache.codes.length && Date.now() - codesCache.at < CODES_TTL) return codesCache.codes;
  const all = await allAshareCodes();
  const out = all
    .filter((it) => isMainBoard(it.code) && !isST(it.name))
    .map((it) => ({ code: it.code, name: it.name, sector: '主板' }));
  if (out.length) codesCache = { at: Date.now(), codes: out };
  return out;
}

// 确保 codes 的日 K 已缓存（新浪日 K 70 根，TTL 3 小时），返回 code -> rows 的 Map
async function ensureKlines(codes) {
  const todo = codes.filter((c) => !klineStore.has(c) || Date.now() - klineStore.get(c).at > KLINE_TTL);
  await pool(todo, 6, async (code) => {
    if (inflight.has(code)) {
      await inflight.get(code);
      return;
    }
    const task = (async () => {
      try {
        // 320 根 ≈ 15 个月：保证涨停回调战法历史回测 / 模拟交易覆盖完整近一年（70 根只有约 3.5 个月）
        const rows = await fetchKlineSina(code, 320);
        if (rows.length) klineStore.set(code, { at: Date.now(), rows });
      } finally {
        inflight.delete(code);
      }
    })();
    inflight.set(code, task);
    await task;
  });
  const out = new Map();
  for (const c of codes) {
    const hit = klineStore.get(c);
    if (hit && hit.rows.length) out.set(c, hit.rows);
  }
  return out;
}

// 历史市场宽度：按交易日统计全市场上涨/下跌/平盘家数（复用于情绪周期判定）
async function breadthSeries(days = 22) {
  const codes = await allAshareCodes();
  if (!codes.length) return [];
  const klines = await ensureKlines(codes.map((c) => c.code));
  const dates = recentTradeDates(days);
  const byDate = new Map(dates.map((d) => [d, { date: d, up: 0, down: 0, flat: 0, total: 0, volume: 0 }]));
  for (const rows of klines.values()) {
    for (let i = 1; i < rows.length; i++) {
      const g = byDate.get(String(rows[i].date).replace(/-/g, ''));
      if (!g) continue;
      const prev = rows[i - 1];
      if (!(prev.close > 0 && rows[i].close > 0)) continue;
      g.total++;
      g.volume += Number(rows[i].volume) || 0;
      if (rows[i].close > prev.close) g.up++;
      else if (rows[i].close < prev.close) g.down++;
      else g.flat++;
    }
  }
  const list = [...byDate.values()]
    .filter((x) => x.total > 0)
    .map((x) => ({
      ...x,
      upRatio: x.total ? x.up / x.total : null,
      downRatio: x.total ? x.down / x.total : null,
      advanceDeclineRatio: x.down ? x.up / x.down : null,
      volumeRatio: null
    }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  // 成交量：对比前 5 个交易日均量（视频情绪温度计的 4 个核心指标之一）
  for (let i = 0; i < list.length; i++) {
    const prev = list.slice(Math.max(0, i - 5), i);
    const avgVol = prev.length ? prev.reduce((s, x) => s + x.volume, 0) / prev.length : null;
    list[i].volumeRatio = avgVol && avgVol > 0 ? list[i].volume / avgVol : null;
  }
  return list;
}

// 迷你K线预览：返回 code -> 最近 days 根日K（复用全市场日K缓存，缺失的按并发 6 补拉）
async function miniKlines(codes, days = 40) {
  const missing = codes.filter((c) => !klineStore.has(c) || Date.now() - klineStore.get(c).at > KLINE_TTL);
  if (missing.length) {
    await pool(missing, 6, async (code) => {
      try {
        const rows = await fetchKlineSina(code, Math.max(70, days + 10));
        if (rows.length) klineStore.set(code, { at: Date.now(), rows });
      } catch {
        // 单只失败忽略，前端显示暂无K线
      }
    });
  }
  const out = {};
  for (const c of codes) {
    const hit = klineStore.get(c);
    if (!hit || !hit.rows.length) continue;
    out[c] = hit.rows.slice(-days).map((r) => [
      r.date,
      Number(r.open.toFixed(2)),
      Number(r.close.toFixed(2)),
      Number(r.low.toFixed(2)),
      Number(r.high.toFixed(2))
    ]);
  }
  return out;
}

module.exports = { mainBoardCodes, allAshareCodes, ensureKlines, miniKlines, breadthSeries };
