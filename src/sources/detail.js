'use strict';

const { SOURCES } = require('../config');
const { fetchText } = require('../http');
const { fetchQuotes, fetchKlineWithFallback } = require('./market');

const cache = new Map();
const TTL = 60 * 1000;
const boardCache = new Map();

// 所属板块/概念（东财 F10 核心题材）：成功缓存 24 小时，失败 10 分钟后重试
async function fetchBoards(code) {
  const hit = boardCache.get(code);
  if (hit && Date.now() - hit.at < (hit.data ? 24 * 3600 * 1000 : 10 * 60 * 1000)) return hit.data;
  const emCode = code.slice(0, 2).toUpperCase() + code.slice(2);
  const url = `https://emweb.securities.eastmoney.com/PC_HSF10/CoreConception/PageAjax?code=${emCode}`;
  try {
    const json = JSON.parse(await fetchText(url, { referer: 'https://emweb.securities.eastmoney.com/' }));
    const list = Array.isArray(json.ssbk) ? json.ssbk.slice() : [];
    list.sort((a, b) => Number(a.BOARD_RANK) - Number(b.BOARD_RANK));
    const names = [...new Set(list.map((x) => x.BOARD_NAME).filter(Boolean))];
    const data = names.length ? { industry: names.slice(0, 3).join(' · '), boards: names.slice(0, 10) } : null;
    boardCache.set(code, { at: Date.now(), data });
    return data;
  } catch {
    boardCache.set(code, { at: Date.now(), data: null });
    return null;
  }
}

// 风险画像：由行情与日K客观指标推导，避免主观判断
function riskProfile(name, q, day) {
  const high = [];
  const mid = [];
  if (/ST/i.test(String(name || ''))) high.push('ST/退市风险');
  if (!q || !(q.price > 0) || !(q.volume > 0)) high.push('停牌或无成交');
  if (q && q.pe < 0) mid.push('亏损');
  if (q && q.totalCap > 0 && q.totalCap < 30) mid.push('小市值');
  if (q && q.turnover > 15) mid.push('高换手');
  if (q && q.amplitude > 8) mid.push('振幅偏大');
  if (day && day.length && day.length < 60) mid.push('次新股');
  if (day && day.length > 21) {
    const g = day[day.length - 1].close / day[day.length - 21].close - 1;
    if (g > 0.5) mid.push('短期涨幅过大');
  }
  return { level: high.length ? '高' : mid.length ? '中' : '低', tags: [...high, ...mid] };
}

const isoDate = (raw) => {
  const s = String(raw || '').replace(/[^0-9]/g, '');
  return s.length >= 8 ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : '';
};

// 北京时间今天（YYYY-MM-DD）
const bjToday = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);

// 行情快照所属交易日（YYYY-MM-DD）：优先 ts（YYYYMMDDHHmmss），其次 quoteDate
//   不能直接用系统当天：非交易日 / 盘前 / 数据源滞后时，行情快照仍是上一交易日的收盘数据
const quoteTradeDate = (q) => (q ? isoDate(q.ts) || isoDate(q.quoteDate) : '');

// 按日期去重（同一日期保留最后一条），避免数据源返回重复 bar
function dedupeByDate(rows) {
  const map = new Map();
  for (const r of rows || []) {
    if (r && r.date) map.set(String(r.date), r);
  }
  return [...map.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

// 日 K 实时兜底：用实时行情合成/覆盖当日 bar，保证 K 线最后一根始终反映盘中最新价
//   腾讯/新浪日 K 盘中通常已含当日，但接口偶尔延迟或停留在昨收——quote 每次实时拉取，最可靠
//   停牌（无成交）或未开盘（无开盘价）时不合成
//   日期以行情快照自身的交易日为准（quote.ts / quoteDate）：若行情仍停留在上一交易日收盘，
//   按系统当天追加会造出一根与上一根数据完全重复的「幽灵 bar」，该根「昨收 = 自身收盘」，
//   十字光标涨跌幅 / 涨跌额恒为 +0.00%，与右上角现价涨跌幅口径冲突
function mergeLiveBar(q, rows) {
  if (!q || !(q.price > 0) || !(q.open > 0) || !(q.volume > 0)) return rows;
  const today = quoteTradeDate(q);
  if (!today) return rows;
  const bar = {
    date: today,
    open: q.open,
    close: q.price,
    high: q.high > 0 ? q.high : q.price,
    low: q.low > 0 ? q.low : q.price,
    volume: q.volume
  };
  const last = rows[rows.length - 1];
  if (!last) return [bar];
  if (last.date === today) {
    return [...rows.slice(0, -1), { ...bar, open: last.open > 0 ? last.open : bar.open }];
  }
  if (last.date > today) return rows; // 行情滞后于日K：保留日K原样，不再追加重复 bar
  return [...rows, bar]; // 接口延迟缺当日 → 追加
}

async function fetchMinute(code) {
  const url = `https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=${code}`;
  const text = await fetchText(url, { referer: 'https://gu.qq.com/' });
  const json = JSON.parse(text);
  const node = json && json.data && json.data[code];
  if (!node || !node.data) return null;
  const points = (node.data.data || []).map((line) => {
    const f = String(line).split(' ');
    const t = f[0] || '';
    return {
      t: `${t.slice(0, 2)}:${t.slice(2, 4)}`,
      price: Number(f[1]) || 0,
      vol: Number(f[2]) || 0,
      amount: Number(f[3]) || 0
    };
  });
  return { date: isoDate(node.data.date), points };
}

// 分时备用源：东财 trends2（volume 为每分钟量，需累加成腾讯口径）
async function fetchMinuteEastmoney(code) {
  const secid = code.startsWith('sh') ? `1.${code.slice(2)}` : `0.${code.slice(2)}`;
  const url = `https://push2his.eastmoney.com/api/qt/stock/trends2/get?secid=${secid}&fields1=f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13&fields2=f51,f52,f53,f54,f55,f56,f57,f58&ndays=1&iscr=0`;
  const text = await fetchText(url, { referer: 'https://quote.eastmoney.com/' });
  const json = JSON.parse(text);
  const node = json && json.data;
  if (!node || !node.trends || !node.trends.length) return null;
  let cumVol = 0;
  let cumAmt = 0;
  const points = node.trends.map((line) => {
    const f = String(line).split(',');
    cumVol += Number(f[5]) || 0;
    cumAmt += Number(f[6]) || 0;
    return {
      t: String(f[0]).slice(11, 16),
      price: Number(f[2]) || 0,
      vol: cumVol,
      amount: cumAmt
    };
  });
  return { date: String(node.trends[0]).slice(0, 10), points, prevClose: Number(node.preClose) || null };
}

async function stockDetail(code) {
  const hit = cache.get(code);
  if (hit && Date.now() - hit.at < TTL) return hit.data;

  const [quoteMap, minute, day, week, month, boardInfo] = await Promise.all([
    fetchQuotes([code]),
    fetchMinute(code)
      .catch(() => null)
      .then((m) => (m && m.points.length ? m : fetchMinuteEastmoney(code).catch(() => null))),
    fetchKlineWithFallback(code, 400, 'day').catch(() => []),
    fetchKlineWithFallback(code, 260, 'week').catch(() => []),
    fetchKlineWithFallback(code, 130, 'month').catch(() => []),
    fetchBoards(code).catch(() => null)
  ]);
  const q = quoteMap.get(code) || null;
  // 日/周/月 K 先按日期去重，避免重复 bar 造成「昨收取到自身收盘」
  const dayRows = dedupeByDate(day);
  const data = {
    code,
    quote: q,
    minute: minute ? { ...minute, prevClose: (q && q.prevClose) || minute.prevClose || null } : null,
    day: mergeLiveBar(q, dayRows.slice(-400)),
    week: dedupeByDate(week).slice(-260),
    month: dedupeByDate(month).slice(-130),
    boardInfo,
    risk: riskProfile(q ? q.name : '', q, dayRows.slice(-400)),
    fetchedAt: new Date().toISOString()
  };
  cache.set(code, { at: Date.now(), data });
  return data;
}

module.exports = { stockDetail, fetchMinute, fetchMinuteEastmoney, fetchBoards };
