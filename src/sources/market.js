'use strict';

const { SOURCES } = require('../config');
const { fetchText } = require('../http');

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

// 腾讯行情：一次批量取多只，GBK 编码
async function fetchQuotes(codes, batchSize = 40) {
  const out = new Map();
  const batches = [];
  for (let i = 0; i < codes.length; i += batchSize) batches.push(codes.slice(i, i + batchSize));
  for (const batch of batches) {
    const text = await fetchText(SOURCES.quotes + batch.join(','), { encoding: 'gbk' });
    for (const line of text.split(';')) {
      const m = line.match(/v_(\w+)="([^"]*)"/);
      if (!m) continue;
      const f = m[2].split('~');
      if (f.length < 40 || !f[3]) continue;
      out.set(m[1], {
        code: m[1],
        name: f[1],
        price: num(f[3]),
        prevClose: num(f[4]),
        open: num(f[5]),
        ts: f[30] || '',              // 行情时间戳 yyyymmddHHMMSS（用于判断是否为今日竞价后的行情）
        quoteDate: String(f[30] || '').slice(0, 8),
        change: num(f[31]),
        changePct: num(f[32]),
        high: num(f[33]),
        low: num(f[34]),
        volume: num(f[36]),          // 手
        amount: num(f[37]) * 10000,   // 元
        turnover: num(f[38]),
        pe: num(f[39]),
        amplitude: num(f[43]),
        floatCap: num(f[44]),
        totalCap: num(f[45]),
        pb: num(f[46]),
        volRatio: num(f[49])
      });
    }
  }
  return out;
}

async function fetchKline(code, days = 120, period = 'day') {
  const url = `${SOURCES.kline}${code},${period},,,${days},qfq`;
  const text = await fetchText(url, { referer: 'https://gu.qq.com/' });
  const json = JSON.parse(text);
  const node = json && json.data && json.data[code];
  if (!node) throw new Error('无K线数据');
  const rows = node[`qfq${period}`] || node[period] || node.qfqday || node.day || [];
  return rows.map((r) => ({
    date: r[0],
    open: num(r[1]),
    close: num(r[2]),
    high: num(r[3]),
    low: num(r[4]),
    volume: num(r[5])
  }));
}

const klineCache = new Map();
const KLINE_TTL = 10 * 60 * 1000;
// 腾讯 K 线被限流后短暂跳过，避免每只票都白跑一次
let tencentBlockedUntil = 0;

// 新浪日线备用源（scale=240 为日线；volume 单位股，统一折算成手）
async function fetchKlineSina(code, days) {
  const url = `https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=${code}&scale=240&ma=no&datalen=${Math.min(days, 1000)}`;
  const text = await fetchText(url, { referer: 'https://finance.sina.com.cn' });
  const arr = JSON.parse(text);
  if (!Array.isArray(arr) || !arr.length) throw new Error('新浪K线为空');
  return arr.map((r) => ({
    date: String(r.day).slice(0, 10),
    open: num(r.open),
    close: num(r.close),
    high: num(r.high),
    low: num(r.low),
    volume: num(r.volume) / 100
  }));
}

const isoWeek = (dateStr) => {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const first = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((d - first) / 86400000 - 3 + ((first.getUTCDay() + 6) % 7)) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
};

// 腾讯周/月线不可用时，用日线聚合，保证周 K / 月 K 永远有数据
function aggregateKline(daily, period) {
  if (period === 'day') return daily;
  const groups = new Map();
  for (const r of daily) {
    const key = period === 'month' ? r.date.slice(0, 7) : isoWeek(r.date);
    if (!groups.has(key)) {
      groups.set(key, { date: r.date, open: r.open, close: r.close, high: r.high, low: r.low, volume: r.volume });
    } else {
      const g = groups.get(key);
      g.close = r.close;
      g.high = Math.max(g.high, r.high);
      g.low = Math.min(g.low, r.low);
      g.volume += r.volume;
      g.date = r.date;
    }
  }
  return [...groups.values()];
}

async function fallbackKline(code, days, period) {
  if (period === 'day') return fetchKlineSina(code, Math.max(days, 250));
  const daily = await fetchKlineSina(code, 1000);
  return aggregateKline(daily, period).slice(-days);
}

async function fetchKlineWithFallback(code, days = 120, period = 'day') {
  if (Date.now() < tencentBlockedUntil) return fallbackKline(code, days, period);
  try {
    const rows = await fetchKline(code, days, period);
    if (rows.length) return rows;
    throw new Error('腾讯K线为空');
  } catch (err) {
    if (/50[13]/.test(err.message)) tencentBlockedUntil = Date.now() + 10 * 60 * 1000;
    return fallbackKline(code, days, period);
  }
}

async function fetchKlineCached(code, days = 120, ttl = KLINE_TTL) {
  const hit = klineCache.get(code);
  if (hit && Date.now() - hit.at < ttl && hit.days >= days) return hit.rows;
  const rows = await fetchKlineWithFallback(code, days);
  if (rows.length) klineCache.set(code, { at: Date.now(), rows, days });
  return rows;
}

// 分钟 K 线（新浪，scale=5/15/30/60）：供双击日 K 查看历史某日的分钟走势
// 覆盖范围：5 分钟约 1 个月、15 分钟约 3 个月、30 分钟约 6 个月、60 分钟约 1 年
async function fetchMinuteKline(code, scale, len = 1023) {
  const url = `https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=${code}&scale=${scale}&ma=no&datalen=${len}`;
  const text = await fetchText(url, { referer: 'https://finance.sina.com.cn' });
  const arr = JSON.parse(text);
  if (!Array.isArray(arr)) throw new Error('新浪分钟线为空');
  return arr.map((r) => ({
    time: String(r.day),
    open: num(r.open),
    close: num(r.close),
    high: num(r.high),
    low: num(r.low),
    volume: num(r.volume) / 100
  }));
}

// 当日 1 分钟分时（腾讯）：返回 [{ t: 'HH:MM', price, vol: 累计量（手） }]
async function fetchTodayMinute(code) {
  const text = await fetchText(`https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=${code}`);
  const j = JSON.parse(text);
  const node = j && j.data && j.data[code] && j.data[code].data;
  const arr = (node && node.data) || [];
  const out = [];
  for (const line of arr) {
    const [t, p, v] = String(line).split(' ');
    if (!t || t.length < 4) continue;
    out.push({ t: `${t.slice(0, 2)}:${t.slice(2, 4)}`, price: num(p), vol: num(v) / 100 });
  }
  return out;
}

// 东财分钟线兜底（新浪分钟线在云端常被限流返回 HTTP 501）：按单日取指定粒度，结构同 fetchMinuteKline
async function fetchMinuteKlineEastmoney(code, scale, date) {
  const secid = `${code.startsWith('sh') ? 1 : 0}.${code.slice(2)}`;
  const day = String(date).replace(/-/g, '');
  const url = `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${secid}&klt=${scale}&fqt=1&beg=${day}&end=${day}&lmt=1000&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61`;
  const text = await fetchText(url, { referer: 'https://quote.eastmoney.com/' });
  const json = JSON.parse(text);
  const rows = (json && json.data && json.data.klines) || [];
  if (!rows.length) throw new Error('东财分钟线为空');
  return rows.map((line) => {
    const f = String(line).split(',');
    return {
      time: f[0],
      open: num(f[1]),
      close: num(f[2]),
      high: num(f[3]),
      low: num(f[4]),
      volume: num(f[5]) // 手
    };
  });
}

module.exports = { fetchQuotes, fetchKline, fetchKlineWithFallback, fetchKlineCached, fetchKlineSina, aggregateKline, fetchMinuteKline, fetchMinuteKlineEastmoney, fetchTodayMinute };
