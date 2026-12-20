'use strict';

const { fetchQuotes, fetchKlineWithFallback } = require('./market');
const { fetchMinute } = require('./detail');
const { fetchText } = require('../http');

// 全市场涨跌家数：东财涨跌分布（一次请求拿到全部区间桶），负数为跌、正数为涨、0 为平
async function fetchBreadth() {
  const url = 'https://push2ex.eastmoney.com/getTopicZDFenBu?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt';
  const j = JSON.parse(await fetchText(url, { referer: 'https://quote.eastmoney.com/' }));
  const buckets = (j && j.data && j.data.fenbu) || [];
  let up = 0;
  let down = 0;
  let flat = 0;
  for (const b of buckets) {
    for (const [k, v] of Object.entries(b)) {
      const n = Number(k);
      const c = Number(v) || 0;
      if (n > 0) up += c;
      else if (n < 0) down += c;
      else flat += c;
    }
  }
  if (!up && !down) return null;
  return { up, down, flat, date: j && j.data && j.data.qdate ? String(j.data.qdate) : null };
}

let dayCache = { at: 0, rows: [] };
let cache = { at: 0, data: null };
const DAY_TTL = 8 * 60 * 1000;
const PULSE_TTL = 8 * 1000;

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const avg = (arr) => (arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : 0);

async function getDayRows() {
  if (dayCache.rows.length && Date.now() - dayCache.at < DAY_TTL) return dayCache.rows;
  const rows = await fetchKlineWithFallback('sh000001', 90, 'day');
  dayCache = { at: Date.now(), rows };
  return rows;
}

function beijingNow() {
  return new Date(Date.now() + (8 * 60 + new Date().getTimezoneOffset()) * 60000);
}

function tradingProgress() {
  const bj = beijingNow();
  const mins = bj.getHours() * 60 + bj.getMinutes();
  if (mins <= 570) return 0.02;
  if (mins <= 690) return Math.max(0.02, (mins - 570) / 240);
  if (mins <= 780) return 0.5;
  if (mins <= 900) return Math.min(1, (120 + (mins - 780)) / 240);
  return 1;
}

function ymd(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// 把分时累计成交额拆成每分钟成交额
function minuteAmounts(minute) {
  if (!minute || !minute.points || minute.points.length < 2) return [];
  const out = [];
  for (let i = 1; i < minute.points.length; i++) {
    const cur = minute.points[i];
    const prev = minute.points[i - 1];
    const delta = Math.max(0, num(cur.amount) - num(prev.amount));
    if (delta > 0) out.push({ t: cur.t, a: delta });
  }
  return out;
}

function ma(closes, n) {
  if (closes.length < n) return null;
  return avg(closes.slice(-n));
}

async function getPulse() {
  if (cache.data && Date.now() - cache.at < PULSE_TTL) return cache.data;

  const [quotes, dayRows, minSh, minSz, breadth] = await Promise.all([
    fetchQuotes(['sh000001', 'sz399001']),
    getDayRows().catch(() => []),
    fetchMinute('sh000001').catch(() => null),
    fetchMinute('sz399001').catch(() => null),
    fetchBreadth().catch(() => null)
  ]);
  const sh = quotes.get('sh000001');
  const sz = quotes.get('sz399001');
  if (!sh) throw new Error('上证指数行情不可用');

  // 分钟量能：沪深两市相加（时间对齐取较短长度）
  const aSh = minuteAmounts(minSh);
  const aSz = minuteAmounts(minSz);
  const n = Math.min(aSh.length, aSz.length);
  const series = n ? aSh.slice(-n).map((p, i) => ({ t: p.t, a: p.a + aSz[aSz.length - n + i].a })) : aSh;

  const lastN = series.slice(-60);
  const recent = series.slice(-5);
  const prev = series.slice(-10, -5);
  const recentSum = recent.reduce((s, p) => s + p.a, 0);
  const prevSum = prev.reduce((s, p) => s + p.a, 0);
  const mRatio = prevSum > 0 ? recentSum / prevSum : null;
  const momentumStatus = mRatio == null ? '平量' : mRatio >= 1.15 ? '放量' : mRatio <= 0.85 ? '缩量' : '平量';

  // 日级别量能：今日两市成交额 vs 近 5 日均额（按交易进度折算）
  const total = num(sh.amount) + num(sz && sz.amount);
  const today = ymd(beijingNow());
  const completed = dayRows.filter((r) => r.date !== today);
  // 日线接口无成交额字段，用指数成交量（手）做同比，保证放量/缩量判断真实可比
  const avg5 = avg(completed.slice(-5).map((r) => r.volume || 0));
  const progress = tradingProgress();
  const dayRatio = avg5 > 0 && progress > 0.03 ? num(sh.volume) / (avg5 * progress) : null;
  const dayStatus = dayRatio == null ? '平量' : dayRatio >= 1.12 ? '放量' : dayRatio <= 0.88 ? '缩量' : '平量';

  // 均线支撑（上证指数）
  const closes = completed.map((r) => r.close).filter((v) => v > 0);
  const price = sh.price;
  const lines = [5, 10, 20].map((n2) => {
    const value = ma([...closes, price], n2);
    const dist = value ? ((price - value) / value) * 100 : null;
    return { n: n2, value: value ? Number(value.toFixed(2)) : null, distPct: dist == null ? null : Number(dist.toFixed(2)), status: value && price < value ? 'below' : 'above' };
  });
  const alerts = lines
    .filter((l) => l.status === 'below')
    .map((l) => ({ n: l.n, level: l.n <= 5 ? '轻度' : l.n <= 10 ? '中度' : '重度', text: `上证指数跌破 ${l.n} 日线（${l.value}）` }));

  const data = {
    ts: new Date().toISOString(),
    phase: sh.price ? 'live' : 'closed',
    index: {
      name: '上证指数',
      price: Number(price.toFixed(2)),
      changePct: Number(num(sh.changePct).toFixed(2)),
      prevClose: Number(num(sh.prevClose).toFixed(2))
    },
    amount: {
      total: Math.round(total),
      sh: Math.round(num(sh.amount)),
      sz: Math.round(num(sz && sz.amount)),
      avg5: Math.round(avg5),
      ratio: dayRatio == null ? null : Number(dayRatio.toFixed(2)),
      status: dayStatus,
      progress: Number(progress.toFixed(3))
    },    momentum: {
      ratio: mRatio == null ? null : Number(mRatio.toFixed(2)),
      status: momentumStatus,
      series: lastN,
      window: lastN.length
    },
    ma: { price: Number(price.toFixed(2)), lines, alerts },
    breadth
  };
  cache = { at: Date.now(), data };
  return data;
}

module.exports = { getPulse };
