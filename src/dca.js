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
  const items = {};
  for (const r of rows) items[r.id] = r.marketValue;
  const row = { date, at: nowIso(), total: summary.totalValue, cost: summary.totalCost, profit: summary.totalProfit, items };
  db.snapshots = (db.snapshots || []).filter((s) => s.date !== date);
  db.snapshots.push(row);
  db.snapshots.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  db.snapshots = db.snapshots.slice(-400);
}

const isoWeek = (dateStr) => {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const first = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((d - first) / 86400000 - 3 + ((first.getUTCDay() + 6) % 7)) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
};

// 历史市值序列：优先用每日快照；快照不足 5 天时按当前持仓量 + 日 K 回溯估算（明确标注）
let seriesCache = null;
async function dailySeries(db, force) {
  if (!force && seriesCache && Date.now() - seriesCache.at < 3 * 60 * 1000) return seriesCache.data;
  const { rows, summary } = derive(db.items, db.settings);
  const snaps = (db.snapshots || []).slice().sort((a, b) => (a.date < b.date ? -1 : 1));
  if (snaps.length >= 5) {
    const points = snaps.map((s) => ({ date: s.date, total: r2(s.total), cost: r2(s.cost), items: s.items || {} }));
    const data = { source: 'snapshot', label: '每日快照记录', points };
    seriesCache = { at: Date.now(), data };
    return data;
  }
  // 估算：可报价标的使用日 K 收盘价 × 当前股数；手动标的按当前市值恒定
  const quotable = rows.filter((r) => r.quotable && num(r.shares) > 0);
  const klMap = new Map();
  await Promise.all(quotable.map(async (r) => {
    try {
      const rows2 = await fetchKlineCached(r.quoteCode, 400, 30 * 60 * 1000);
      if (rows2 && rows2.length) klMap.set(r.id, rows2);
    } catch (err) {
      /* 单只失败不影响整条曲线 */
    }
  }));
  const dates = [...new Set([].concat(...[...klMap.values()].map((arr) => arr.map((x) => x.date))))].sort();
  if (!dates.length) {
    const data = { source: 'estimate', label: '当前快照（暂无历史行情）', points: [{ date: bjToday(), total: summary.totalValue, cost: summary.totalCost, items: Object.fromEntries(rows.map((r) => [r.id, r.marketValue])) }] };
    seriesCache = { at: Date.now(), data };
    return data;
  }
  const closeAt = new Map();
  for (const [id, arr] of klMap) {
    const m = new Map(arr.map((x) => [x.date, num(x.close)]));
    closeAt.set(id, m);
  }
  const lastClose = new Map();
  for (const r of quotable) {
    const m = closeAt.get(r.id);
    if (m) {
      const keys = [...m.keys()];
      lastClose.set(r.id, m.get(keys[keys.length - 1]));
    }
  }
  const manualRows = rows.filter((r) => !(quotable.some((q) => q.id === r.id)));
  const points = dates.map((date) => {
    const items = {};
    let total = 0;
    for (const r of quotable) {
      const m = closeAt.get(r.id);
      let price = m.get(date);
      if (price == null) price = lastClose.get(r.id) || num(r.price);
      if (price == null) price = num(r.price);
      const v = r2(price * num(r.shares));
      items[r.id] = v;
      total += v;
    }
    for (const r of manualRows) {
      items[r.id] = r.marketValue;
      total += r.marketValue;
    }
    return { date, total: r2(total), cost: summary.totalCost, items };
  });
  const data = { source: 'estimate', label: '按当前持仓量回溯估算', points };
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
  if (series && series.source === 'estimate') {
    lines.push(`说明：历史曲线按「当前持仓量 × 历史收盘价」回溯估算，未还原历史逐笔买入，仅用于观察趋势；账户每日快照累积 5 天后自动切换为真实快照口径。`);
  }
  return {
    period: p.key,
    periodLabel: p.label,
    unit: p.unit,
    source: series ? series.source : 'none',
    sourceLabel: srcLabel,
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
  const it = cleanItem(body || {}, '');
  db.items.push(it);
  save(db);
  return derive(db.items, db.settings).rows.find((r) => r.id === it.id);
}

const EDITABLE = ['category', 'name', 'code', 'plan', 'gridStep', 'refIndex', 'costPrice', 'shares', 'costManual', 'valueManual', 'dividend', 'basePosition', 'positionCap', 'targetPct'];
function updateItem(id, body) {
  const db = load();
  const it = db.items.find((x) => x.id === id);
  if (!it) throw new Error('标的记录不存在');
  for (const k of EDITABLE) {
    if (body && body[k] !== undefined) {
      if (k === 'category') it.category = CATEGORIES.includes(body[k]) ? body[k] : it.category;
      else if (['name', 'code', 'plan', 'gridStep', 'refIndex'].includes(k)) it[k] = String(body[k] == null ? '' : body[k]).slice(0, 60);
      else it[k] = num(body[k]);
    }
  }
  save(db);
  return derive(db.items, db.settings).rows.find((r) => r.id === id);
}

function removeItem(id) {
  const db = load();
  const before = db.items.length;
  db.items = db.items.filter((x) => x.id !== id);
  if (db.items.length === before) throw new Error('标的记录不存在');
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
