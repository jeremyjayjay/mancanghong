'use strict';

// 长期定投账本：存储项目/data/dca.json；口径：盈亏 = 最新市值 + 已收分红 - 成本金额；
// 距离底仓金额 = 底仓 - 最新市值；最新占比 = 该标的市值 / 全账户市值（含现金）；
// 市值/成本自动口径：股数>0 且有现价 → 市值=现价×股数；成本价>0 且有股数 → 成本=成本价×股数；
// 否则（现金、场外基金、债基）使用手填市值 / 手填成本金额。行情每小时刷新一次。
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { fetchQuotes, fetchKlineCached } = require('./sources/market');

function resolveDataDir() {
  if (process.env.DATA_DIR) return process.env.DATA_DIR;
  if (process.env.LIVE_DATA_DIR) return process.env.LIVE_DATA_DIR;
  const local = path.join(__dirname, '..', 'data');
  try {
    fs.mkdirSync(local, { recursive: true });
    fs.accessSync(local, fs.constants.W_OK);
    return local;
  } catch (err) {
    return path.join(process.env.TMPDIR || os.tmpdir(), 'quantum-ai-dca');
  }
}

const DATA_DIR = resolveDataDir();
const FILE = path.join(DATA_DIR, 'dca.json');
const REFRESH_MS = 60 * 60 * 1000; // 每小时刷新一次动态行情

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const r2 = (v) => Math.round(num(v) * 100) / 100;
const r3 = (v) => Math.round(num(v) * 1000) / 1000;
const bjToday = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
const nowIso = () => new Date().toISOString();
const CATEGORIES = ['债券', '黄金', '股票', '现金', '其他'];

// 趋势图真实数据起点：2026-12-25（上周五）
const SERIES_START = '2026-12-25';
// 可写公式的数值字段（其余为文本字段）
const NUM_FIELDS = ['costPrice', 'shares', 'costManual', 'valueManual', 'dividend', 'basePosition', 'positionCap', 'targetPct'];

// 四则运算求值（不使用 eval）：支持 + - * / ( ) 与小数，非法时抛出可读错误
function evalArith(src) {
  const s = String(src == null ? '' : src).replace(/\s+/g, '');
  if (!s) throw new Error('表达式为空');
  if (!/^[0-9+\-*/().]+$/.test(s)) throw new Error('仅支持数字与 + - * / ( )');
  let i = 0;
  const peek = () => s[i];
  function number() {
    if (peek() === '(') {
      i++;
      const v = expr();
      if (s[i] !== ')') throw new Error('括号不匹配');
      i++;
      return v;
    }
    if (peek() === '-' || peek() === '+') {
      const sign = s[i++] === '-' ? -1 : 1;
      return sign * number();
    }
    const st = i;
    while (i < s.length && /[0-9.]/.test(s[i])) i++;
    if (st === i) throw new Error(`第 ${i + 1} 位无法识别`);
    const v = Number(s.slice(st, i));
    if (!Number.isFinite(v)) throw new Error('数字格式有误');
    return v;
  }
  function term() {
    let v = number();
    while (peek() === '*' || peek() === '/') {
      const op = s[i++];
      const b = number();
      if (op === '/') {
        if (b === 0) throw new Error('除数不能为 0');
        v /= b;
      } else v *= b;
    }
    return v;
  }
  function expr() {
    let v = term();
    while (peek() === '+' || peek() === '-') {
      const op = s[i++];
      const b = term();
      v = op === '+' ? v + b : v - b;
    }
    return v;
  }
  const out = expr();
  if (i !== s.length) throw new Error(`第 ${i + 1} 位多出字符「${s[i]}」`);
  if (!Number.isFinite(out)) throw new Error('计算结果无效');
  return out;
}

// 单元格输入解析：+N 相对增量、-N 相对减量、=四则表达式、普通数字；base 为当前显示值
function resolveCellValue(raw, base) {
  const s = String(raw == null ? '' : raw)
    .trim()
    .replace(/[，,\s]/g, '')
    .replace(/＋/g, '+')
    .replace(/[－—]/g, '-')
    .replace(/[＊×]/g, '*')
    .replace(/[／÷]/g, '/');
  if (!s) return 0;
  if (s[0] === '=') return r2(evalArith(s.slice(1)));
  if (s[0] === '+' || s[0] === '-') {
    const v = evalArith(s.slice(1));
    return r2(num(base) + (s[0] === '-' ? -v : v));
  }
  return r2(evalArith(s));
}

// 首次启动按截图表格落一份种子数据（之后完全由用户编辑）
const SEED_ITEMS = [
  { id: 'dca_bond_511260', category: '债券', name: '十年国债ETF国泰', code: '511260', plan: '等134.5价位打满', gridStep: '无', refIndex: '无', price: 134.76, costPrice: 136.785, shares: 300, costManual: 0, valueManual: 0, dividend: 611.43, basePosition: 150000, positionCap: 150000, targetPct: 15 },
  { id: 'dca_bond_15736', category: '债券', name: '长盛盛裕纯债D', code: '15736', plan: '无', gridStep: '无', refIndex: '无', price: 1.0294, costPrice: 0, shares: 0, costManual: 84000, valueManual: 83425.4, dividend: 395.19, basePosition: 0, positionCap: 0, targetPct: 0 },
  { id: 'dca_gold_518880', category: '黄金', name: '黄金ETF华安', code: '518880', plan: '每周5定投1手', gridStep: '无', refIndex: '加息预期', price: 7.471, costPrice: 14.309, shares: 1000, costManual: 0, valueManual: 0, dividend: 0, basePosition: 50000, positionCap: 50000, targetPct: 5 },
  { id: 'dca_stock_515450', category: '股票', name: '红利低波50ETF南方', code: '515450', plan: '每周1定投1500', gridStep: '±0.25%', refIndex: '红利温度', price: 1.521, costPrice: 1.412, shares: 8800, costManual: 0, valueManual: 0, dividend: 0, basePosition: 150000, positionCap: 300000, targetPct: 30 },
  { id: 'dca_stock_561580', category: '股票', name: '央企红利ETF华泰柏瑞', code: '561580', plan: '每周1定投1500', gridStep: '±0.25%', refIndex: '红利温度', price: 1.299, costPrice: 1.245, shares: 9800, costManual: 0, valueManual: 0, dividend: 0, basePosition: 150000, positionCap: 300000, targetPct: 30 },
  { id: 'dca_stock_510300', category: '股票', name: '沪深300ETF华泰柏瑞', code: '510300', plan: '每周5定投500', gridStep: '无', refIndex: '股债利差', price: 4.006, costPrice: 4.105, shares: 300, costManual: 0, valueManual: 0, dividend: 0, basePosition: 50000, positionCap: 50000, targetPct: 5 },
  { id: 'dca_stock_513390', category: '股票', name: '纳指100ETF博时', code: '513390', plan: '每月1号定投1000', gridStep: '无', refIndex: '纳指100', price: 2.45, costPrice: 2.826, shares: 2000, costManual: 0, valueManual: 0, dividend: 0, basePosition: 70000, positionCap: 70000, targetPct: 7 },
  { id: 'dca_stock_513500', category: '股票', name: '标普500ETF博时', code: '513500', plan: '每月1号定投1200', gridStep: '无', refIndex: '标普500', price: 2.599, costPrice: 3.331, shares: 1000, costManual: 0, valueManual: 0, dividend: 0, basePosition: 80000, positionCap: 80000, targetPct: 8 },
  { id: 'dca_cash_tiantianbao', category: '现金', name: '天天宝', code: 'CASH', plan: '无', gridStep: '无', refIndex: '存款利率1%', price: 0, costPrice: 0, shares: 0, costManual: 784394.93, valueManual: 786982.99, dividend: 0, basePosition: 0, positionCap: 0, targetPct: 0 }
];

function seedDb() {
  return {
    version: 1,
    name: '天聪百万养老定投计划',
    note: '每周更新表格数据，统计最新情况',
    settings: { totalBase: 1000000, totalCap: 1000000 },
    updatedAt: nowIso(),
    seededAt: nowIso(),
    refreshedAt: null,
    refreshError: '',
    items: SEED_ITEMS.map((it) => ({ ...it, priceAt: null })),
    snapshots: []
  };
}

function cleanItem(raw, id) {
  const s = (v, max) => String(v == null ? '' : v).slice(0, max);
  return {
    id: id || raw.id || `dca_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`,
    category: CATEGORIES.includes(raw.category) ? raw.category : '其他',
    name: s(raw.name, 40),
    code: s(raw.code, 12).toUpperCase(),
    plan: s(raw.plan, 60),
    gridStep: s(raw.gridStep, 20),
    refIndex: s(raw.refIndex, 20),
    price: num(raw.price),
    priceAt: raw.priceAt || null,
    costPrice: num(raw.costPrice),
    shares: num(raw.shares),
    costManual: num(raw.costManual),
    valueManual: num(raw.valueManual),
    dividend: num(raw.dividend),
    basePosition: num(raw.basePosition),
    positionCap: num(raw.positionCap),
    targetPct: num(raw.targetPct)
  };
}

function load() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    const db = { ...seedDb(), ...raw };
    db.settings = { totalBase: 1000000, totalCap: 1000000, ...(raw.settings || {}) };
    db.items = (Array.isArray(raw.items) ? raw.items : []).map((it) => cleanItem(it, it.id));
    db.snapshots = Array.isArray(raw.snapshots) ? raw.snapshots : [];
    return db;
  } catch (err) {
    const db = seedDb();
    save(db);
    return db;
  }
}

function save(db) {
  db.updatedAt = nowIso();
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(db, null, 2));
  } catch (err) {
    console.warn('[dca] 保存失败：', err.message);
  }
  return db;
}

// 6 位数字自动补市场前缀：5/6 → sh，0/1/2/3 → sz，4/8/9 → bj
function toMarketCode(code) {
  const s = String(code || '').trim().toLowerCase();
  if (/^(sh|sz|bj)\d{6}$/.test(s)) return s;
  if (!/^\d{6}$/.test(s)) return '';
  const h = s[0];
  if (h === '5' || h === '6') return `sh${s}`;
  if (h === '0' || h === '1' || h === '2' || h === '3') return `sz${s}`;
  return `bj${s}`;
}

function isQuotable(it) {
  return !!toMarketCode(it.code) && it.code !== 'CASH';
}

// 派生计算：市值 / 成本 / 盈亏 / 距离底仓 / 最新占比
function derive(items, settings) {
  const rows = (items || []).map((it) => {
    const shares = num(it.shares);
    const price = num(it.price);
    const costPrice = num(it.costPrice);
    const quoteOk = isQuotable(it);
    const autoValue = quoteOk && shares > 0 && price > 0;
    const manualValue = num(it.valueManual) > 0; // 手动最新持仓量优先（现金类必须），清空即回到按现价×股数自动计算
    const marketValue = manualValue ? num(it.valueManual) : (autoValue ? price * shares : 0);
    const autoCost = shares > 0 && costPrice > 0;
    const manualCost = num(it.costManual) > 0; // 手动成本金额优先，清空即回到成本价×股数
    const costAmount = manualCost ? num(it.costManual) : (autoCost ? costPrice * shares : 0);
    const dividend = num(it.dividend);
    const profit = marketValue + dividend - costAmount;
    const profitPct = costAmount > 0 ? (profit / costAmount) * 100 : null;
    const gapToBase = num(it.basePosition) - marketValue;
    const gapToCap = num(it.positionCap) - marketValue;
    return {
      ...it,
      quoteCode: toMarketCode(it.code),
      quotable: quoteOk,
      valueMode: autoValue ? 'auto' : 'manual',
      costMode: autoCost ? 'auto' : 'manual',
      marketValue: r2(marketValue),
      costAmount: r2(costAmount),
      dividend: r2(dividend),
      profit: r2(profit),
      profitPct: profitPct == null ? null : r2(profitPct),
      gapToBase: r2(gapToBase),
      gapToCap: r2(gapToCap),
      latestPct: 0
    };
  });
  const totalValue = r2(rows.reduce((s, r) => s + r.marketValue, 0));
  const totalCost = r2(rows.reduce((s, r) => s + r.costAmount, 0));
  const totalDividend = r2(rows.reduce((s, r) => s + r.dividend, 0));
  const sumBase = r2(rows.reduce((s, r) => s + num(r.basePosition), 0));
  const sumCap = r2(rows.reduce((s, r) => s + num(r.positionCap), 0));
  const totalBase = settings && num(settings.totalBase) > 0 ? r2(settings.totalBase) : sumBase;
  const totalCap = settings && num(settings.totalCap) > 0 ? r2(settings.totalCap) : sumCap;
  const totalTargetPct = r2(rows.reduce((s, r) => s + num(r.targetPct), 0));
  const totalProfit = r2(totalValue + totalDividend - totalCost);
  const totalProfitPct = totalCost > 0 ? r2((totalProfit / totalCost) * 100) : null;
  rows.forEach((r) => {
    r.latestPct = totalValue > 0 ? r2((r.marketValue / totalValue) * 100) : 0;
    r.pctGap = r2(r.latestPct - num(r.targetPct));
  });
  const byCategory = CATEGORIES.map((c) => {
    const list = rows.filter((r) => r.category === c);
    const value = r2(list.reduce((s, r) => s + r.marketValue, 0));
    return { category: c, value, pct: totalValue > 0 ? r2((value / totalValue) * 100) : 0, count: list.length };
  }).filter((c) => c.count > 0);
  return {
    rows,
    summary: {
      totalValue,
      totalCost,
      totalDividend,
      totalProfit,
      totalProfitPct,
      totalBase,
      totalCap,
      totalTargetPct,
      gapToBase: r2(totalBase - totalValue),
      count: rows.length,
      byCategory
    }
  };
}

function snapshot() {
  const db = load();
  const { rows, summary } = derive(db.items, db.settings);
  return {
    name: db.name,
    note: db.note,
    settings: db.settings,
    updatedAt: db.updatedAt,
    refreshedAt: db.refreshedAt,
    refreshError: db.refreshError || '',
    refreshIntervalMs: REFRESH_MS,
    nextRefreshAt: db.refreshedAt ? new Date(Date.parse(db.refreshedAt) + REFRESH_MS).toISOString() : null,
    categories: CATEGORIES,
    items: rows,
    summary,
    snapshotDays: (db.snapshots || []).length
  };
}

// 拉一次实时行情（腾讯批量），成交价写回 price，并记录当日快照
async function refreshPrices(db, opts) {
  const list = (opts && opts.items) || (db ? db.items : load().items);
  const target = list.filter((it) => isQuotable(it));
  const codes = [...new Set(target.map((it) => toMarketCode(it.code)))];
  const result = { at: nowIso(), total: codes.length, updated: 0, failed: [] };
  if (codes.length) {
    try {
      const map = await fetchQuotes(codes, 40);
      const { rows } = derive(list);
      const byItem = new Map(rows.map((r) => [r.id, r]));
      for (const it of target) {
        const key = toMarketCode(it.code);
        const q = map.get(key) || map.get(key.toUpperCase());
        if (q && q.price > 0) {
          it.price = r3(q.price);
          it.priceAt = result.at;
          result.updated += 1;
        } else {
          result.failed.push(it.name || it.code);
        }
      }
      // 未匹配到行情的旧派生值不写回，保持原样
      void byItem;
    } catch (err) {
      result.error = err.message;
    }
  }
  if (db) {
    db.refreshedAt = result.at;
    db.refreshError = result.error ? `行情刷新失败：${result.error}` : result.failed.length ? `部分标的未取到行情：${result.failed.join('、')}` : '';
    recordSnapshot(db);
    save(db);
  }
  return result;
}

// 每个自然日一条快照，同日覆盖，保留 400 天
function recordSnapshot(db) {
  const { rows, summary } = derive(db.items, db.settings);
  const date = bjToday();
  // 只在交易日（周一至周五）累积真实快照，周末与节假日不写入
  const wday = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (wday === 0 || wday === 6) return;
  // items 存市值，costs/dividends 存各标的当日成本金额与已收分红，供趋势图按「收益金额（盈亏）」口径还原
  const items = {};
  const costs = {};
  const dividends = {};
  for (const r of rows) {
    items[r.id] = r.marketValue;
    costs[r.id] = r.costAmount;
    dividends[r.id] = r.dividend;
  }
  const row = { date, at: nowIso(), total: summary.totalValue, cost: summary.totalCost, dividend: summary.totalDividend, profit: summary.totalProfit, items, costs, dividends };
  db.snapshots = (db.snapshots || []).filter((s) => s.date !== date);
  db.snapshots.push(row);
  db.snapshots.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  db.snapshots = db.snapshots.slice(-400);
  seriesCache = null;
}

const isoWeek = (dateStr) => {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const first = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((d - first) / 86400000 - 3 + ((first.getUTCDay() + 6) % 7)) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
};

// 历史市值序列：按记录表逐日快照取值，某日未更新表格时沿用最近一次保存的前值（前值延续）
let seriesCache = null;
async function dailySeries(db, force) {
  if (!force && seriesCache && Date.now() - seriesCache.at < 3 * 60 * 1000) return seriesCache.data;
  const { rows, summary } = derive(db.items, db.settings);
  const today = bjToday();
  const isWorkday = (d) => {
    const w = new Date(`${d}T00:00:00Z`).getUTCDay();
    return w >= 1 && w <= 5;
  };
  const snaps = (db.snapshots || [])
    .filter((s) => s && s.date && s.date >= SERIES_START)
    .slice()
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  // 交易日历：优先用各标的日 K 的日期集合（可过滤节假日），取不到时退回工作日序列
  let cal = [];
  try {
    const codes = [...new Set(rows.filter((r) => r.quotable && r.quoteCode).map((r) => r.quoteCode))];
    const arrs = await Promise.all(codes.slice(0, 12).map((c) => fetchKlineCached(c, 120, 30 * 60 * 1000).catch(() => [])));
    cal = [...new Set([].concat(...arrs.map((arr) => (arr || []).map((x) => x.date))))].filter((d) => d >= SERIES_START);
  } catch (err) {
    cal = [];
  }
  const dates = [...new Set([...cal, ...snaps.map((s) => s.date), ...(isWorkday(today) ? [today] : [])])]
    .filter((d) => isWorkday(d))
    .sort();
  if (!dates.length) dates.push(today);
  const curItems = rows.reduce((acc, r) => {
    acc[r.id] = r2(num(r.marketValue));
    return acc;
  }, {});
  // 取某日数值：该日有快照用快照；否则沿用 <= 该日的最近一条快照；起点前无快照时按最早一条快照回填
  const pickAt = (date) => {
    let hit = null;
    for (let i = snaps.length - 1; i >= 0; i -= 1) {
      if (snaps[i].date <= date) {
        hit = snaps[i];
        break;
      }
    }
    if (!hit && snaps.length) hit = snaps[0];
    return hit;
  };
  const hasSnap = snaps.length > 0;
  const points = dates.map((date) => {
    const snap = pickAt(date);
    const items = {};
    for (const r of rows) {
      // 无任何快照时用表格当前值（水平线），有快照时缺失该标的记为 0（该标的当日尚未建仓）
      const v = !hasSnap
        ? num(r.marketValue)
        : snap && snap.items && snap.items[r.id] !== undefined ? num(snap.items[r.id]) : 0;
      items[r.id] = r2(v);
    }
    const total = rows.reduce((acc, r) => acc + items[r.id], 0);
    const cost = hasSnap && snap && num(snap.cost) > 0 ? r2(num(snap.cost)) : r2(summary.totalCost);
    // 各标的当日成本金额：
    // 1) 新快照已记录 costs，直接取真实值；
    // 2) 旧快照（本次改动之前写入的）没有分标的成本，按当日持仓还原：有行情的标的用「当日市值 ÷ 现价」还原当日股数，
    //    再乘成本价；现金/场外基金等手动维护市值的标的按当日市值乘当前成本率折算。最后按当日总成本统一校正，
    //    保证各标的成本之和 = 当日总成本，从而各标的盈亏之和 = 当日总盈亏，与总收益曲线口径一致。
    const hasCostMap = !!(snap && snap.costs);
    const estCost = {};
    if (!hasCostMap) {
      for (const r of rows) {
        const mv = num(items[r.id]);
        const price = num(r.price);
        const costPrice = num(r.costPrice);
        if (isQuotable(r) && price > 0 && costPrice > 0) {
          estCost[r.id] = costPrice * (mv > 0 ? Math.round(mv / price) : 0);
        } else {
          const mvNow = num(r.marketValue);
          const rate = mvNow > 0 ? num(r.costAmount) / mvNow : 1;
          estCost[r.id] = mv * rate;
        }
      }
    }
    const estSum = Object.keys(estCost).reduce((acc, k) => acc + estCost[k], 0);
    const fixScale = !hasCostMap && estSum > 0 && cost > 0 ? cost / estSum : 1;
    const hasDivMap = !!(snap && snap.dividends);
    const profitItems = {};
    let dividend = 0;
    let profit = 0;
    for (const r of rows) {
      const c = hasCostMap
        ? (snap.costs[r.id] !== undefined ? num(snap.costs[r.id]) : num(r.costAmount))
        : estCost[r.id] * fixScale;
      const dv = hasDivMap && snap.dividends[r.id] !== undefined ? num(snap.dividends[r.id]) : num(r.dividend);
      // 该标的当日收益金额（盈亏）= 市值 + 已收分红 - 成本金额
      profitItems[r.id] = r2(items[r.id] + dv - c);
      dividend += dv;
      profit += profitItems[r.id];
    }
    return {
      date,
      total: r2(total),
      cost,
      dividend: r2(dividend),
      // 当日快照已记录总盈亏时以记录为准（历史真实值），否则按 市值+分红-成本 现算
      profit: snap && Number.isFinite(Number(snap.profit)) ? r2(num(snap.profit)) : r2(profit),
      items,
      profitItems,
      snap: !!(snap && snap.date === date),
      carried: !!(snap && snap.date !== date)
    };
  });
  // 当日点始终以记录表当前合计为准，保证与表格一致
  const todayPoint = {
    date: today,
    total: r2(summary.totalValue),
    cost: r2(summary.totalCost),
    dividend: r2(summary.totalDividend),
    profit: r2(summary.totalProfit),
    items: curItems,
    profitItems: rows.reduce((acc, r) => {
      acc[r.id] = r2(num(r.profit));
      return acc;
    }, {}),
    snap: snaps.some((s) => s.date === today),
    carried: false
  };
  const tIdx = points.findIndex((pt) => pt.date === today);
  if (tIdx >= 0) points[tIdx] = todayPoint;
  else if (isWorkday(today)) points.push(todayPoint);
  const data = {
    source: 'snapshot',
    label: `按记录表逐日快照 · 未更新沿用前值（自 ${SERIES_START}）`,
    start: SERIES_START,
    hasSnap,
    carriedDays: points.filter((pt) => pt.carried).length,
    points
  };
  seriesCache = { at: Date.now(), data };
  return data;
}


const PERIODS = {
  daily: { key: 'daily', label: '每日', groups: 20, unit: '日' },
  weekly: { key: 'weekly', label: '每周', groups: 12, unit: '周' },
  monthly: { key: 'monthly', label: '每月', groups: 12, unit: '月' },
  yearly: { key: 'yearly', label: '每年', groups: 5, unit: '年' }
};

const bucketKey = (date, period) => {
  if (period === 'monthly') return date.slice(0, 7);
  if (period === 'yearly') return date.slice(0, 4);
  if (period === 'weekly') return isoWeek(date);
  return date;
};

const money = (v) => {
  const n = Math.abs(num(v));
  const s = n >= 10000 ? `${(n / 10000).toFixed(2)}万` : n.toFixed(2);
  return `${num(v) < 0 ? '-' : ''}${s}`;
};
const signedMoney = (v) => `${num(v) >= 0 ? '+' : ''}${money(v)}`;
const signedPct = (v) => (v == null ? '--' : `${num(v) >= 0 ? '+' : ''}${num(v).toFixed(2)}%`);

function buildReport(db, periodKey) {
  const p = PERIODS[periodKey] || PERIODS.weekly;
  const { rows, summary } = derive(db.items, db.settings);
  const series = seriesCache && Date.now() - seriesCache.at < 3 * 60 * 1000 && seriesCache.data ? seriesCache.data : null;
  const pts = series ? series.points : [];
  const groups = new Map();
  for (const pt of pts) {
    const k = bucketKey(pt.date, p.key);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(pt);
  }
  const keys = [...groups.keys()].slice(-p.groups);
  const buckets = keys.map((k, idx) => {
    const list = groups.get(k);
    const first = list[0];
    const last = list[list.length - 1];
    const change = r2(last.total - first.total);
    const changePct = first.total > 0 ? r2((change / first.total) * 100) : null;
    const itemChanges = rows.map((r) => {
      const a = num((first.items || {})[r.id]);
      const b = num((last.items || {})[r.id]);
      return { id: r.id, name: r.name || r.code, category: r.category, from: a, to: b, change: r2(b - a), manual: !r.quotable || !(num(r.shares) > 0) };
    }).filter((x) => Math.abs(x.change) > 0.005).sort((x, y) => y.change - x.change);
    return {
      key: k,
      label: p.key === 'weekly' ? k : p.key === 'monthly' ? k : p.key === 'yearly' ? `${k}年` : k,
      startDate: first.date,
      endDate: last.date,
      startTotal: first.total,
      endTotal: last.total,
      change,
      changePct,
      top: itemChanges.slice(0, 3),
      bottom: itemChanges.slice(-3).reverse(),
      isLatest: idx === keys.length - 1
    };
  });
  const latest = buckets[buckets.length - 1] || null;

  // 折线元信息：总收益曲线 + 各标的曲线（按当前市值降序，顺序稳定便于图例与配色）
  const curves = rows
    .slice()
    .sort((a, b) => num(b.marketValue) - num(a.marketValue))
    .map((r) => ({ id: r.id, name: r.name || r.code, category: r.category, manual: !r.quotable || !(num(r.shares) > 0) }));

  // 品类结构
  const pie = rows.filter((r) => r.marketValue > 0).map((r) => ({ id: r.id, name: r.name || r.code, category: r.category, value: r.marketValue, pct: r.latestPct })).sort((a, b) => b.value - a.value);

  // 文字投资报告（规则直出，不改写任何数据）
  const lines = [];
  const srcLabel = series ? series.label : '暂无历史数据';
  lines.push(`账户当前总市值 ${money(summary.totalValue)} 元，投入成本 ${money(summary.totalCost)} 元，累计盈亏 ${signedMoney(summary.totalProfit)} 元（${signedPct(summary.totalProfitPct)}），已收分红 ${money(summary.totalDividend)} 元；对照 ${money(summary.totalBase)} 元的底仓目标，${summary.gapToBase >= 0 ? `尚有 ${money(summary.gapToBase)} 元加仓空间` : `已超出 ${money(summary.gapToBase)} 元`}。`);
  if (latest) {
    const dir = latest.change >= 0 ? '回升' : '回落';
    const cnt = buckets.filter((b) => (b.change >= 0) === (latest.change >= 0)).length;
    lines.push(`最近一${p.unit}（${latest.startDate} 至 ${latest.endDate}）账户市值${dir} ${signedMoney(latest.change)} 元（${signedPct(latest.changePct)}），近 ${buckets.length} ${p.unit}中有 ${cnt} ${p.unit}同向变化。`);
    if (latest.top.length) {
      const t = latest.top[0];
      const b = latest.bottom[0];
      const tPct = t.from > 0 ? r2((t.change / t.from) * 100) : null;
      const bPct = b.from > 0 ? r2((b.change / b.from) * 100) : null;
      let s = `本期最大贡献来自 ${t.name}（${signedMoney(t.change)} 元，${signedPct(tPct)}）`;
      if (b && b.id !== t.id && b.change < 0) s += `，最大拖累为 ${b.name}（${signedMoney(b.change)} 元，${signedPct(bPct)}）`;
      lines.push(`${s}。`);
    }
  } else {
    lines.push('历史行情尚未取到，等首次行情刷新后即可生成周期对比。');
  }
  const catTxt = summary.byCategory.map((c) => `${c.category} ${c.pct.toFixed(2)}%`).join('、');
  lines.push(`当前市值结构：${catTxt}；现金类 ${(rows.filter((r) => r.category === '现金').reduce((s, r) => s + r.latestPct, 0)).toFixed(2)}%，属于${summary.totalValue > 0 && summary.totalProfit < 0 ? '浮亏状态下的等待加仓期' : '常态持仓期'}。`);
  const dev = rows.filter((r) => r.category !== '现金' && Math.abs(r.pctGap) >= 1 && r.marketValue > 0).sort((a, b) => Math.abs(b.pctGap) - Math.abs(a.pctGap));
  if (dev.length) {
    const d0 = dev[0];
    lines.push(`配置偏离最大的是 ${d0.name}：最新占比 ${d0.latestPct.toFixed(2)}%，目标 ${d0.targetPct.toFixed(2)}%，偏离 ${d0.pctGap > 0 ? '超配' : '低配'} ${Math.abs(d0.pctGap).toFixed(2)} 个百分点，距底仓金额 ${money(d0.gapToBase)} 元。`);
  }
  const worst = rows.filter((r) => r.profitPct != null && r.costAmount > 0).sort((a, b) => a.profitPct - b.profitPct)[0];
  const best = rows.filter((r) => r.profitPct != null && r.costAmount > 0).sort((a, b) => b.profitPct - a.profitPct)[0];
  if (worst && best && worst.id !== best.id) {
    lines.push(`标的表现：${best.name} 收益率 ${signedPct(best.profitPct)} 领跑，${worst.name} ${signedPct(worst.profitPct)} 最弱，需要重点复核其定投节奏与网格步长。`);
  }
  if (series && series.source === 'snapshot') {
    lines.push(`说明：趋势图横轴为交易日，起点 ${SERIES_START}，每日数值取自记录表当日快照；某日未修改表格则沿用最近一次保存的前值，曲线不中断、不跳变；每次保存表格编辑会立即写入当日快照，当日点与记录表合计一致。`);
  }
  return {
    period: p.key,
    periodLabel: p.label,
    unit: p.unit,
    source: series ? series.source : 'none',
    sourceLabel: srcLabel,
    start: (series && series.start) || SERIES_START,
    carriedDays: series ? series.carriedDays || 0 : 0,
    curves,
    points: pts,
    buckets: buckets.slice().reverse(),
    pie,
    summary,
    lines
  };
}

let refreshTimer = null;
function startAutoRefresh() {
  if (refreshTimer) return refreshTimer;
  const tick = async () => {
    try {
      const db = load();
      await refreshPrices(db, { items: db.items });
    } catch (err) {
      console.warn('[dca] 定时刷新失败：', err.message);
    }
  };
  setTimeout(tick, 8000);
  refreshTimer = setInterval(tick, REFRESH_MS);
  if (refreshTimer.unref) refreshTimer.unref();
  return refreshTimer;
}

async function manualRefresh() {
  const db = load();
  const r = await refreshPrices(db, { items: db.items });
  return { ...r, data: snapshot() };
}

function addItem(body) {
  const db = load();
  const src = { ...(body || {}) };
  // 新增时同样支持公式：+N / -N 以 0 为基准，=... 直接求值
  for (const k of NUM_FIELDS) {
    if (src[k] !== undefined && src[k] !== null && String(src[k]).trim() !== '') src[k] = resolveCellValue(src[k], 0);
  }
  const it = cleanItem(src, '');
  db.items.push(it);
  // 保存表格即写入当日快照，保证当日趋势点与表格一致
  recordSnapshot(db);
  save(db);
  return derive(db.items, db.settings).rows.find((r) => r.id === it.id);
}

const EDITABLE = ['category', 'name', 'code', 'plan', 'gridStep', 'refIndex', 'costPrice', 'shares', 'costManual', 'valueManual', 'dividend', 'basePosition', 'positionCap', 'targetPct'];
function updateItem(id, body) {
  const db = load();
  const it = db.items.find((x) => x.id === id);
  if (!it) throw new Error('标的记录不存在');
  const cur = derive(db.items, db.settings).rows.find((r) => r.id === id);
  for (const k of EDITABLE) {
    if (body && body[k] !== undefined) {
      if (k === 'category') it.category = CATEGORIES.includes(body[k]) ? body[k] : it.category;
      else if (['name', 'code', 'plan', 'gridStep', 'refIndex'].includes(k)) it[k] = String(body[k] == null ? '' : body[k]).slice(0, 60);
      else {
        // 公式输入：+N / -N 基于当前显示值做相对增减，=... 按四则运算求值
        const baseVal =
          k === 'costManual' ? (cur ? cur.costAmount : it.costManual)
            : k === 'valueManual' ? (cur ? cur.marketValue : it.valueManual)
              : it[k];
        it[k] = resolveCellValue(body[k], baseVal);
      }
    }
  }
  recordSnapshot(db);
  save(db);
  return derive(db.items, db.settings).rows.find((r) => r.id === id);
}

function removeItem(id) {
  const db = load();
  const before = db.items.length;
  db.items = db.items.filter((x) => x.id !== id);
  if (db.items.length === before) throw new Error('标的记录不存在');
  recordSnapshot(db);
  save(db);
  return { removed: id };
}

// 账户级设置：总底仓目标 / 总持仓上限 / 计划名称与说明
function updateSettings(body) {
  const db = load();
  if (body) {
    if (body.name !== undefined) db.name = String(body.name || '').slice(0, 60);
    if (body.note !== undefined) db.note = String(body.note || '').slice(0, 120);
    if (body.totalBase !== undefined) db.settings.totalBase = num(body.totalBase);
    if (body.totalCap !== undefined) db.settings.totalCap = num(body.totalCap);
  }
  save(db);
  return db.settings;
}

module.exports = {
  load,
  save,
  snapshot,
  refreshPrices,
  manualRefresh,
  addItem,
  updateItem,
  removeItem,
  updateSettings,
  dailySeries,
  report: async (period, force) => {
    const db = load();
    await dailySeries(db, force);
    return buildReport(db, period);
  },
  startAutoRefresh,
  derive,
  CATEGORIES,
  REFRESH_MS
};
