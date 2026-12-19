'use strict';

const { UA } = require('../config');
const { pool } = require('../http');

const BASE = 'https://push2ex.eastmoney.com/';
const TOKEN = 'ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt';
const cache = new Map();
const TTL = 30 * 60 * 1000;
const seCache = { at: 0, data: null };
const SE_TTL = 3 * 60 * 1000;

const pad = (n) => String(n).padStart(2, '0');

function recentTradeDates(days) {
  const out = [];
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  let guard = 0;
  while (out.length < days && guard++ < 40) {
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) out.push(`${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`);
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return out;
}

const normCode = (it) => `${it.m === 1 ? 'sh' : 'sz'}${it.c}`;

async function requestPool(date, kind) {
  const path = { zt: 'getTopicZTPool', zb: 'getTopicZBPool', dt: 'getTopicDTPool' }[kind];
  // 跌停池不支持按首次封板时间排序（fbt 排序会返回空 pool），改用封单资金
  const sort = kind === 'dt' ? 'fund:asc' : 'fbt:asc';
  const url = `${BASE}${path}?${TOKEN}&Pageindex=0&pagesize=600&sort=${sort}&date=${date}`;
  const res = await fetch(url, { headers: { ...UA, Referer: 'https://quote.eastmoney.com/' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  const data = (json && json.data) || {};
  return { date, kind, total: Number(data.tc) || 0, items: data.pool || [] };
}

function mapZT(it) {
  return {
    code: normCode(it),
    name: it.n,
    price: (Number(it.p) || 0) / 1000,
    changePct: Number(it.zdp) || 0,
    amount: Number(it.amount) || 0,
    turnover: Number(it.hs) || 0,
    boards: Number(it.lbc) || 1,
    openBoards: Number(it.zbc) || 0,
    sector: it.hybk || '',
    firstSeal: it.fbt || null
  };
}

async function fetchDayPool(date) {
  const zt = await requestPool(date, 'zt');
  return zt.items.map((it) => ({
    code: normCode(it),
    name: it.n,
    date,
    changePct: Number(it.zdp) || 0
  }));
}

// 近 N 个交易日的涨停股并集，作为「二进三断板」的候选池
// 注意：断板在 N 天前时，其两根涨停在 N+1、N+2 天前，窗口需比公式的 10 日多取 2 日
async function fetchRecentLimitUp(days = 12) {
  const hit = cache.get(days);
  if (hit && Date.now() - hit.at < TTL) return hit.data;
  const dates = recentTradeDates(days);
  const results = await pool(dates, 3, (d) => fetchDayPool(d));
  const seen = new Map();
  const errors = [];
  results.forEach((r, idx) => {
    if (!r.ok) {
      errors.push(dates[idx]);
      return;
    }
    for (const it of r.value) {
      if (it.code && it.name && !seen.has(it.code)) seen.set(it.code, it);
    }
  });
  const data = {
    stocks: [...seen.values()],
    dates: dates.filter((d, i) => results[i].ok),
    failedDates: errors,
    updatedAt: new Date().toISOString()
  };
  if (data.stocks.length) cache.set(days, { at: Date.now(), data });
  return data;
}

// 近 N 个交易日跌停池（连续跌停战法候选）：仅保留交易日、按日期分组
const dtCache = { at: 0, data: null };
const DT_TTL = 2 * 60 * 1000;
async function fetchRecentLimitDown(days = 2) {
  if (dtCache.data && Date.now() - dtCache.at < DT_TTL) return dtCache.data;
  const dates = recentTradeDates(days);
  const results = await pool(dates, 2, (d) => requestPool(d, 'dt'));
  const byDate = results.map((r, idx) => ({
    date: dates[idx],
    ok: r.ok,
    total: r.ok ? r.value.total : 0,
    items: r.ok
      ? r.value.items.map((it) => ({ code: normCode(it), name: it.n, changePct: Number(it.zdp) || 0 }))
      : []
  }));
  const data = { byDate, updatedAt: new Date().toISOString() };
  if (byDate.some((d) => d.items.length)) {
    dtCache.at = Date.now();
    dtCache.data = data;
  }
  return data;
}

// 情绪周期所需的原始盘面：最新交易日 / 上一交易日的涨停池，最新日的炸板池与跌停池
async function fetchSentimentPools() {
  if (seCache.data && Date.now() - seCache.at < SE_TTL) return seCache.data;
  const dates = recentTradeDates(6);
  const zts = await pool(dates, 3, (d) => requestPool(d, 'zt'));
  const valid = [];
  zts.forEach((r, idx) => {
    if (r.ok && r.value.total > 0) valid.push({ date: dates[idx], ...r.value });
  });
  if (!valid.length) throw new Error('涨停池暂无数据');
  const today = valid[0];
  const prev = valid[1] || valid[0];
  const [zb, dt] = await Promise.allSettled([
    requestPool(today.date, 'zb'),
    requestPool(today.date, 'dt')
  ]);
  const data = {
    date: today.date,
    prevDate: prev.date,
    today: { total: today.total, items: today.items.map(mapZT) },
    prev: { total: prev.total, items: prev.items.map(mapZT) },
    zb: zb.status === 'fulfilled' ? zb.value.total : null,
    dt: dt.status === 'fulfilled' ? dt.value.total : null,
    updatedAt: new Date().toISOString()
  };
  seCache.at = Date.now();
  seCache.data = data;
  return data;
}

// 龙头池原始数据：
// 1) 近 16 个交易日涨停池（东财仅保留约 15 个交易日，池内股票因「近半月无涨停即退出」必然在此窗口内）
// 2) 对涨停池并集股票拉新浪日 K（70 根，前复权），用于回溯近 2 个月最大连板
//    （东财 push2his 在部分网络环境不可达，新浪日 K 已验证稳定）
const dragonCache = { at: 0, data: null };
const DRAGON_TTL = 30 * 60 * 1000;
const klineCache = new Map(); // code -> { at, rows }
const KLINE_TTL = 6 * 60 * 60 * 1000;

async function fetchDragonKlines(codes) {
  const todo = codes.filter((c) => !klineCache.has(c) || Date.now() - klineCache.get(c).at > KLINE_TTL);
  await pool(todo, 6, async (code) => {
    const url = `https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=${code}&scale=240&ma=no&datalen=70`;
    const res = await fetch(url, { headers: { ...UA, Referer: 'https://finance.sina.com.cn' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const list = await res.json();
    const rows = (list || []).map((k) => ({
      date: String(k.day).replace(/-/g, ''),
      open: Number(k.open),
      close: Number(k.close),
      high: Number(k.high),
      low: Number(k.low),
      volume: Number(k.volume)
    }));
    if (rows.length) klineCache.set(code, { at: Date.now(), rows });
  });
  return codes.map((code) => ({ code, rows: (klineCache.get(code) || {}).rows || [] }));
}

async function fetchDragonRaw() {
  if (dragonCache.data && Date.now() - dragonCache.at < DRAGON_TTL) return dragonCache.data;
  const dates = recentTradeDates(16);
  const results = await pool(dates, 3, (d) => requestPool(d, 'zt'));
  const byDate = [];
  const failedDates = [];
  results.forEach((r, idx) => {
    if (!r.ok || !r.value.total) {
      failedDates.push(dates[idx]);
      return;
    }
    byDate.push({ date: dates[idx], items: r.value.items.map(mapZT) });
  });
  if (!byDate.length) throw new Error('涨停池暂无数据');
  const codes = [...new Set(byDate.flatMap((d) => d.items.map((i) => i.code)))];
  const klines = await fetchDragonKlines(codes);
  const data = { byDate, klines, failedDates, updatedAt: new Date().toISOString() };
  dragonCache.at = Date.now();
  dragonCache.data = data;
  return data;
}

// 最新交易日涨停池（轻量单日请求，供主线板块盘中 15 分钟刷新）
async function fetchLatestLimitUpPool() {
  const dates = recentTradeDates(2);
  for (const date of dates) {
    try {
      const r = await requestPool(date, 'zt');
      if (r.total) return { date, total: r.total, items: r.items.map(mapZT) };
    } catch {
      // 继续尝试上一交易日
    }
  }
  return null;
}

// 情绪周期历史回溯（近 N 个交易日）：涨停池 + 炸板/跌停数 + 涨停股日K（用于算昨涨停溢价）
// 数据源仅保留约 15~20 个交易日，能取到多少就返回多少
const histCache = { at: 0, data: null };
const HIST_TTL = 30 * 60 * 1000;
async function fetchSentimentHistoryRaw(days = 22) {
  if (histCache.data && Date.now() - histCache.at < HIST_TTL) return histCache.data;
  const dates = recentTradeDates(days);
  const [ztRes, zbRes, dtRes] = await Promise.all([
    pool(dates, 3, (d) => requestPool(d, 'zt')),
    pool(dates, 3, (d) => requestPool(d, 'zb')),
    pool(dates, 3, (d) => requestPool(d, 'dt'))
  ]);
  const daysData = [];
  for (let i = 0; i < dates.length; i++) {
    const zt = ztRes[i];
    if (!zt.ok || !zt.value.total) continue;
    const prev = ztRes[i + 1];
    daysData.push({
      date: dates[i],
      prevDate: dates[i + 1] || null,
      today: { total: zt.value.total, items: zt.value.items.map(mapZT) },
      prev: prev && prev.ok && prev.value.total
        ? { total: prev.value.total, items: prev.value.items.map(mapZT) }
        : null,
      zb: zbRes[i].ok ? zbRes[i].value.total : null,
      dt: dtRes[i].ok ? dtRes[i].value.total : null
    });
  }
  const codes = [...new Set(daysData.flatMap((d) => [
    ...d.today.items.map((i) => i.code),
    ...((d.prev && d.prev.items) || []).map((i) => i.code)
  ]))];
  const klines = new Map();
  if (codes.length) {
    const rows = await fetchDragonKlines(codes);
    rows.forEach((r) => { if (r.rows && r.rows.length) klines.set(r.code, r.rows); });
  }
  const data = { days: daysData, klines, updatedAt: new Date().toISOString() };
  if (daysData.length) {
    histCache.at = Date.now();
    histCache.data = data;
  }
  return data;
}

module.exports = { fetchRecentLimitUp, fetchRecentLimitDown, fetchSentimentHistoryRaw, fetchSentimentPools, fetchDragonRaw, fetchLatestLimitUpPool, recentTradeDates };
