'use strict';

// 实盘记录账本（用户手工录入）+ 自动计算 + 周期复盘（规则引擎，不依赖大模型）
// 存储：<项目>/data/live.json（用户数据，不入 git；可用 LIVE_DATA_DIR 覆盖）
// 口径：
//   一行 = 一个持仓；填了卖出价即视为已清仓，转入历史
//   总资产 = 初始本金 + 已实现盈亏 + 净浮动盈亏
//   可用现金 = 总资产 - 持仓市值
//   费用：买卖佣金万 1（双边，每笔最低 5 元）+ 卖出印花税千 0.5
//   浮动盈亏按「现在卖出能净落袋」计算，已扣双边费用，与实盘对账口径一致
//   持有天数按自然日（含买入日）计算

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { fetchQuotes } = require('./sources/market');
const llm = require('./llm');

// 本机运行时落在项目 data/ 便于长期保存；部署后包内只读，自动退到 TMPDIR
// DATA_DIR 为统一数据根目录（行情快照与账本同目录），LIVE_DATA_DIR 仍可单独覆盖账本
function resolveDataDir() {
  if (process.env.DATA_DIR) return process.env.DATA_DIR;
  if (process.env.LIVE_DATA_DIR) return process.env.LIVE_DATA_DIR;
  const local = path.join(__dirname, '..', 'data');
  try {
    fs.mkdirSync(local, { recursive: true });
    fs.accessSync(local, fs.constants.W_OK);
    return local;
  } catch (err) {
    return path.join(process.env.TMPDIR || os.tmpdir(), 'quantum-ai-live');
  }
}

const DATA_DIR = resolveDataDir();
const FILE = path.join(DATA_DIR, 'live.json');

const FEE_RATE = 0.0001;   // 佣金万 1（买卖双边）
const FEE_MIN = 5;         // 单笔最低 5 元
const STAMP_RATE = 0.0005;  // 印花税千 0.5（仅卖出，2023-08-28 起减半执行）
const PRICE_TTL_MS = 5 * 60 * 1000;

const DEFAULT_DB = () => ({
  updatedAt: null,
  account: { initialCapital: 100000, openedAt: null, note: '' },
  positions: []
});

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const r2 = (v) => +num(v).toFixed(2);
const bjToday = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);

function load() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    const db = { ...DEFAULT_DB(), ...raw };
    db.account = { ...DEFAULT_DB().account, ...(raw.account || {}) };
    db.positions = Array.isArray(raw.positions) ? raw.positions : [];
    return db;
  } catch (err) {
    return DEFAULT_DB();
  }
}

function save(db) {
  db.updatedAt = new Date().toISOString();
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(db, null, 2));
  } catch (err) {
    throw new Error(`实盘账本写入失败：${err.message}`);
  }
  return db;
}

// 6 位代码自动补市场前缀（6/9→sh，4/8→bj，其余→sz），与系统内其它行情代码格式一致
function normCode(input) {
  const raw = String(input || '').trim().toLowerCase();
  if (/^(sh|sz|bj)\d{6}$/.test(raw)) return raw;
  const d = raw.replace(/\D/g, '');
  if (d.length !== 6) return null;
  if (/^[69]/.test(d)) return `sh${d}`;
  if (/^[48]/.test(d)) return `bj${d}`;
  return `sz${d}`;
}

const buyFee = (amount) => (amount > 0 ? Math.max(FEE_MIN, r2(amount * FEE_RATE)) : 0);
const sellFee = (amount) => (amount > 0 ? r2(Math.max(FEE_MIN, amount * FEE_RATE) + amount * STAMP_RATE) : 0);

function daysBetween(from, to) {
  if (!from || !to) return 0;
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, Math.round((b - a) / 86400000));
}

// 单条记录的全部派生字段
function computePosition(p, today = bjToday()) {
  const shares = num(p.shares);
  const buyPrice = num(p.buyPrice);
  const costAmount = r2(buyPrice * shares);
  const feeIn = buyFee(costAmount);
  const closed = p.sellPrice != null && p.sellPrice !== '';
  const sellPrice = closed ? num(p.sellPrice) : null;
  const lastPrice = num(p.lastPrice) || buyPrice;
  const markPrice = closed ? sellPrice : lastPrice;
  const grossValue = r2(markPrice * shares);
  const feeOut = sellFee(grossValue);
  const holdDays = daysBetween(p.buyDate, closed ? p.sellDate || today : today);
  const pnl = closed
    ? r2(grossValue - feeOut - costAmount - feeIn)
    : r2(grossValue - feeOut - costAmount - feeIn);
  const pnlPct = costAmount > 0 ? r2((pnl / costAmount) * 100) : 0;
  const planStop = num(p.planStop) || null;
  const riskAmount = planStop ? r2((buyPrice - planStop) * shares) : null;
  const stopDistPct = planStop && lastPrice > 0 ? r2(((lastPrice - planStop) / lastPrice) * 100) : null;
  return {
    ...p,
    shares,
    buyPrice,
    costAmount,
    feeIn,
    feeOut,
    closed,
    markPrice: r2(markPrice),
    marketValue: grossValue,
    holdDays,
    pnl,
    pnlPct,
    planStop,
    riskAmount,
    stopDistPct,
    sellPrice: closed ? sellPrice : null
  };
}

// 账户汇总：总资产、现金、仓位占比、当日盈亏（依赖刷新时保存的昨收）
function summarize(positions, account) {
  const rows = positions.map((p) => computePosition(p));
  const open = rows.filter((p) => !p.closed);
  const closed = rows.filter((p) => p.closed);
  const marketValue = r2(open.reduce((s, p) => s + p.marketValue, 0));
  const costAmount = r2(open.reduce((s, p) => s + p.costAmount, 0));
  const unrealized = r2(open.reduce((s, p) => s + p.pnl, 0));
  const realized = r2(closed.reduce((s, p) => s + p.pnl, 0));
  const initialCapital = num(account.initialCapital);
  const equity = r2(initialCapital + realized + unrealized);
  const cash = r2(equity - marketValue);
  const todayPnl = r2(open.reduce((s, p) => {
    const prev = num(p.prevClose) || num(p.buyPrice);
    return s + (num(p.lastPrice) - prev) * num(p.shares);
  }, 0));
  const win = closed.filter((p) => p.pnl > 0).length;
  const loss = closed.filter((p) => p.pnl <= 0).length;
  return {
    updatedAt: new Date().toISOString(),
    account: { initialCapital, openedAt: account.openedAt || null, note: account.note || '' },
    summary: {
      equity,
      cash,
      marketValue,
      costAmount,
      unrealized,
      realized,
      todayPnl,
      positionPct: equity > 0 ? r2((marketValue / equity) * 100) : 0,
      totalPnl: r2(realized + unrealized),
      returnPct: initialCapital > 0 ? r2(((equity - initialCapital) / initialCapital) * 100) : 0,
      openCount: open.length,
      closedCount: closed.length,
      win,
      loss,
      winRate: win + loss > 0 ? r2((win / (win + loss)) * 100) : null
    },
    open: open.sort((a, b) => (a.buyDate < b.buyDate ? 1 : -1)),
    closed: closed.sort((a, b) => (String(a.sellDate) < String(b.sellDate) ? 1 : -1))
  };
}

// 拉最新价（腾讯行情），失败不影响账本读取
async function refreshPrices(db) {
  const codes = [...new Set(db.positions.filter((p) => p.sellPrice == null).map((p) => normCode(p.code)).filter(Boolean))];
  if (!codes.length) return { updated: 0 };
  const quotes = await fetchQuotes(codes);
  let updated = 0;
  for (const p of db.positions) {
    if (p.sellPrice != null) continue;
    const q = quotes.get(normCode(p.code));
    if (!q || !(q.price > 0)) continue;
    p.lastPrice = q.price;
    p.prevClose = q.prevClose;
    p.lastPriceAt = new Date().toISOString();
    if (!p.name && q.name) p.name = q.name;
    updated++;
  }
  if (updated) save(db);
  return { updated, at: new Date().toISOString() };
}

// 读取快照：持仓价格过期（默认 5 分钟）时顺手刷新，行情异常不影响返回
async function snapshot() {
  const db = load();
  const stale = db.positions.some((p) => p.sellPrice == null
    && (!p.lastPriceAt || Date.now() - Date.parse(p.lastPriceAt) > PRICE_TTL_MS));
  if (stale && db.positions.length) {
    try { await refreshPrices(db); } catch (err) { /* 行情源不可用：沿用上次价格 */ }
  }
  const out = summarize(db.positions, db.account);
  out.priceStale = db.positions.some((p) => p.sellPrice == null
    && (!p.lastPriceAt || Date.now() - Date.parse(p.lastPriceAt) > PRICE_TTL_MS));
  return out;
}

function cleanPayload(body) {
  const out = {};
  const text = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
  if (body.code != null) {
    const code = normCode(body.code);
    if (!code) throw new Error('代码需为 6 位数字，如 600000 或 sh600000');
    out.code = code;
  }
  if (body.name != null) out.name = text(body.name, 20);
  if (body.buyDate != null) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.buyDate))) throw new Error('买入日期格式应为 YYYY-MM-DD');
    out.buyDate = String(body.buyDate);
  }
  if (body.sellDate != null) {
    const v = String(body.sellDate).trim();
    if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error('卖出日期格式应为 YYYY-MM-DD');
    out.sellDate = v || null;
  }
  for (const k of ['buyPrice', 'shares', 'sellPrice', 'planStop', 'planTarget']) {
    if (body[k] == null) continue;
    const v = String(body[k]).trim();
    if (v === '') { out[k] = k === 'sellPrice' || k === 'planStop' || k === 'planTarget' ? null : undefined; continue; }
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new Error(`${k} 需为非负数字`);
    out[k] = n;
  }
  if (body.strategy != null) out.strategy = text(body.strategy, 20);
  if (body.reason != null) out.reason = text(body.reason, 200);
  if (body.note != null) out.note = text(body.note, 200);
  return out;
}

function addPosition(body) {
  const db = load();
  const data = cleanPayload(body);
  if (!data.code) throw new Error('缺少股票代码');
  if (!data.buyDate) data.buyDate = bjToday();
  if (!(data.buyPrice > 0)) throw new Error('买入价必须大于 0');
  if (!(data.shares > 0)) throw new Error('股数必须大于 0');
  if (data.shares % 100 !== 0) throw new Error('A 股股数需为 100 的整数倍');
  if (data.sellPrice != null && !data.sellDate) data.sellDate = bjToday();
  const item = {
    id: `lt_${crypto.randomBytes(6).toString('hex')}`,
    code: data.code,
    name: data.name || '',
    buyDate: data.buyDate,
    buyPrice: data.buyPrice,
    shares: data.shares,
    sellPrice: data.sellPrice != null ? data.sellPrice : null,
    sellDate: data.sellDate || null,
    planStop: data.planStop != null ? data.planStop : null,
    planTarget: data.planTarget != null ? data.planTarget : null,
    strategy: data.strategy || '',
    reason: data.reason || '',
    note: data.note || '',
    lastPrice: data.buyPrice,
    lastPriceAt: null,
    createdAt: new Date().toISOString()
  };
  db.positions.push(item);
  save(db);
  return item;
}

function updatePosition(id, body) {
  const db = load();
  const target = db.positions.find((p) => p.id === id);
  if (!target) throw new Error('记录不存在');
  const data = cleanPayload(body);
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined) continue;
    target[k] = v;
  }
  // 填了卖出价但没给卖出日 → 默认今天；清空卖出价 → 视为重新持仓
  if (target.sellPrice != null && target.sellPrice !== '' && !target.sellDate) target.sellDate = bjToday();
  if (target.sellPrice == null || target.sellPrice === '') {
    target.sellPrice = null;
    target.sellDate = null;
  }
  target.updatedAt = new Date().toISOString();
  save(db);
  return computePosition(target);
}

function removePosition(id) {
  const db = load();
  const i = db.positions.findIndex((p) => p.id === id);
  if (i < 0) throw new Error('记录不存在');
  const [gone] = db.positions.splice(i, 1);
  save(db);
  return gone;
}

// 整账本导入（用于浏览器本地备份恢复：部署重启后服务端临时目录可能被清空）
function importDb(payload) {
  const db = DEFAULT_DB();
  const acc = payload && payload.account;
  if (acc) {
    if (acc.initialCapital != null && Number.isFinite(Number(acc.initialCapital))) db.account.initialCapital = Number(acc.initialCapital);
    if (acc.note != null) db.account.note = String(acc.note).slice(0, 200);
    if (acc.openedAt && /^\d{4}-\d{2}-\d{2}$/.test(String(acc.openedAt))) db.account.openedAt = String(acc.openedAt);
  }
  const list = Array.isArray(payload && payload.positions) ? payload.positions : [];
  db.positions = list.map((p) => {
    const data = cleanPayload(p || {});
    if (!data.code || !data.buyDate || !(data.buyPrice > 0) || !(data.shares > 0)) return null;
    const item = {
      id: p.id && /^lt_[a-z0-9]+$/.test(String(p.id)) ? String(p.id) : `lt_${crypto.randomBytes(6).toString('hex')}`,
      code: data.code,
      name: data.name || '',
      buyDate: data.buyDate,
      buyPrice: data.buyPrice,
      shares: data.shares,
      sellPrice: data.sellPrice != null ? data.sellPrice : null,
      sellDate: data.sellPrice != null ? (data.sellDate || bjToday()) : null,
      planStop: data.planStop != null ? data.planStop : null,
      planTarget: data.planTarget != null ? data.planTarget : null,
      strategy: data.strategy || '',
      reason: data.reason || '',
      note: data.note || '',
      lastPrice: num(p.lastPrice) || data.buyPrice,
      lastPriceAt: p.lastPriceAt || null,
      createdAt: p.createdAt || new Date().toISOString()
    };
    return item;
  }).filter(Boolean);
  save(db);
  return { account: db.account, positions: db.positions };
}

function updateAccount(body) {
  const db = load();
  if (body.initialCapital != null) {
    const v = Number(body.initialCapital);
    if (!Number.isFinite(v) || v < 0) throw new Error('初始本金需为非负数字');
    db.account.initialCapital = v;
  }
  if (body.note != null) db.account.note = String(body.note).slice(0, 200);
  if (body.openedAt != null && /^\d{4}-\d{2}-\d{2}$/.test(String(body.openedAt))) db.account.openedAt = String(body.openedAt);
  save(db);
  return db.account;
}

// ===== 复盘（规则引擎）=====
function periodRange(period, date) {
  const d = new Date(`${date}T00:00:00Z`);
  const p2 = (n) => String(n).padStart(2, '0');
  const fmt = (x) => `${x.getUTCFullYear()}-${p2(x.getUTCMonth() + 1)}-${p2(x.getUTCDate())}`;
  if (period === 'day') return { from: date, to: date, label: `${date} 当日` };
  if (period === 'week') {
    const dow = (d.getUTCDay() + 6) % 7;                       // 周一 = 0
    const from = new Date(d.getTime() - dow * 86400000);
    const to = new Date(from.getTime() + 6 * 86400000);
    return { from: fmt(from), to: fmt(to), label: `${fmt(from)} ~ ${fmt(to)} 当周` };
  }
  const from = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  const to = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
  return { from: fmt(from), to: fmt(to), label: `${fmt(from).slice(0, 7)} 当月` };
}

const avg = (arr, f) => (arr.length ? arr.reduce((s, x) => s + f(x), 0) / arr.length : 0);

// 战法名 → 稳定 ASCII 键（djb2）：账本里战法是自由文本，中文直接放进 URL 查询串会被部分网关/代理判 400
function strategyKey(name) {
  let h = 5381;
  const s = String(name || '');
  for (let i = 0; i < s.length; i++) h = (((h << 5) + h) + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

function review(period = 'week', date = bjToday(), strategy = 'all') {
  const p = ['day', 'week', 'month'].includes(period) ? period : 'week';
  const { from, to, label } = periodRange(p, date);
  const db = load();
  // 战法筛选：参数可以是稳定键（前端用）或战法原名（接口直调）；all = 不筛选
  const strategyNames = [...new Set(db.positions.map((x) => String(x.strategy || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh'));
  const raw = typeof strategy === 'string' ? strategy.trim() : '';
  const picked = raw && raw !== 'all' ? (strategyNames.find((n) => strategyKey(n) === raw) || raw) : 'all';
  const stratName = picked === 'all' ? '全部战法' : picked;
  const posList = picked === 'all' ? db.positions : db.positions.filter((x) => String(x.strategy || '').trim() === picked);
  const rows = posList.map((x) => computePosition(x, to));
  const closed = rows.filter((x) => x.closed && x.sellDate >= from && x.sellDate <= to);
  const opened = rows.filter((x) => x.buyDate >= from && x.buyDate <= to);
  const openNow = rows.filter((x) => !x.closed);
  const account = summarize(posList, db.account);

  const win = closed.filter((x) => x.pnl > 0);
  const loss = closed.filter((x) => x.pnl <= 0);
  const grossWin = win.reduce((s, x) => s + x.pnl, 0);
  const grossLoss = Math.abs(loss.reduce((s, x) => s + x.pnl, 0));
  const realized = closed.reduce((s, x) => s + x.pnl, 0);
  const stats = {
    from,
    to,
    label,
    closedCount: closed.length,
    openedCount: opened.length,
    win: win.length,
    loss: loss.length,
    winRate: closed.length ? r2((win.length / closed.length) * 100) : null,
    realized: r2(realized),
    returnPct: account.account.initialCapital > 0 ? r2((realized / account.account.initialCapital) * 100) : 0,
    avgWinPct: r2(avg(win, (x) => x.pnlPct)),
    avgLossPct: r2(avg(loss, (x) => x.pnlPct)),
    profitFactor: grossLoss > 0 ? r2(grossWin / grossLoss) : (grossWin > 0 ? null : 0),
    expectancy: closed.length ? r2(realized / closed.length) : 0,
    avgHoldWin: r2(avg(win, (x) => x.holdDays)),
    avgHoldLoss: r2(avg(loss, (x) => x.holdDays)),
    maxWin: win.length ? r2(Math.max(...win.map((x) => x.pnlPct))) : 0,
    maxLoss: loss.length ? r2(Math.min(...loss.map((x) => x.pnlPct))) : 0,
    maxPositionPct: rows.length ? r2(Math.max(...rows.map((x) => (account.summary.equity > 0 ? (x.marketValue / account.summary.equity) * 100 : 0)))) : 0,
    noStopCount: rows.filter((x) => !x.planStop).length,
    totalCount: rows.length
  };

  const right = [];
  const wrong = [];
  const advice = [];

  if (!closed.length && !opened.length) {
    wrong.push({ key: 'no-trade', title: '周期内没有任何交易', detail: `${label}没有新增买入，也没有平仓记录。` });
    advice.push({ key: 'no-trade', title: '先保证记录完整', detail: '如果确实有操作，把买卖补录进来；持续空仓则无需交易，等信号即可。' });
  }

  // —— 做对了什么 ——
  if (closed.length >= 3 && stats.winRate >= 60) {
    right.push({ key: 'winrate', title: `胜率 ${stats.winRate}%`, detail: `${closed.length} 笔平仓中盈利 ${win.length} 笔，判断方向的能力达标。` });
  }
  if (stats.profitFactor != null && stats.profitFactor >= 1.5) {
    right.push({ key: 'pf', title: `盈亏比 ${stats.profitFactor}`, detail: '平均赚的远多于平均亏的，属于可持续的盈利结构。' });
  }
  if (loss.length && stats.avgLossPct >= -6) {
    right.push({ key: 'stoploss', title: `亏损单平均 ${stats.avgLossPct}%`, detail: '亏损被控制在 6% 以内，止损执行到位，没有把小亏拖成大亏。' });
  }
  if (win.length && loss.length && stats.avgHoldWin > stats.avgHoldLoss) {
    right.push({ key: 'letrun', title: '让利润奔跑', detail: `盈利单平均持有 ${stats.avgHoldWin} 天，亏损单 ${stats.avgHoldLoss} 天，赢的拿得住、亏的砍得快。` });
  }
  if (stats.maxWin >= 10) {
    right.push({ key: 'bigwin', title: `单笔最大 +${stats.maxWin}%`, detail: '抓到了主升段，超额收益主要来自这类交易。' });
  }
  if (rows.length && stats.noStopCount === 0) {
    right.push({ key: 'planstop', title: '每笔都预设了止损价', detail: '建仓前就想清楚亏多少走，符合条件单思维。' });
  }
  if (account.summary.positionPct > 0 && account.summary.positionPct < 80) {
    right.push({ key: 'cash', title: `仓位 ${account.summary.positionPct}%`, detail: '没有满仓，留有应对突发的现金和加仓空间。' });
  }

  // —— 做错了什么 ——
  if (loss.length && stats.avgLossPct < -10) {
    wrong.push({ key: 'bigloss', title: `亏损单平均 ${stats.avgLossPct}%`, detail: '亏损幅度明显超过 10%，说明止损没有执行或者根本没设。' });
    advice.push({ key: 'bigloss', title: '把单笔亏损硬性锁在 -5% ~ -7%', detail: '建仓时同时挂条件止损单，跌破就走，不给自己"再看一天"的机会。' });
  }
  if (stats.maxLoss < -15) {
    wrong.push({ key: 'maxloss', title: `最大单笔亏损 ${stats.maxLoss}%`, detail: '出现了深度亏损单，这类交易会吃掉多笔盈利。' });
  }
  if (win.length && loss.length && stats.avgHoldLoss > stats.avgHoldWin) {
    wrong.push({ key: 'holdloss', title: '拿亏的、跑赢的', detail: `亏损单平均持有 ${stats.avgHoldLoss} 天，反而比盈利单的 ${stats.avgHoldWin} 天长。` });
    advice.push({ key: 'holdloss', title: '反向处理：赢的给时间，亏的当天了结', detail: '规定持仓 3 天不涨就减半，跌破成本线当日离场。' });
  }
  if (closed.length >= 5 && stats.winRate < 40) {
    wrong.push({ key: 'lowwin', title: `胜率仅 ${stats.winRate}%`, detail: `${closed.length} 笔里只赢了 ${win.length} 笔，进场时点或标的选择有问题。` });
    advice.push({ key: 'lowwin', title: '减少出手次数，只做最强信号', detail: '把当日出手控制在 1~2 笔，优先做主流题材、强势板块中的标的。' });
  }
  if (closed.length && stats.profitFactor != null && stats.profitFactor < 1) {
    wrong.push({ key: 'pf', title: `盈亏比 ${stats.profitFactor}`, detail: '总盈利不足以覆盖总亏损，长期必亏。' });
    advice.push({ key: 'pf', title: '降低试错成本', detail: '把单笔仓位降到账户的 10% 以内，先修正盈亏比再考虑放大。' });
  }
  if (stats.totalCount && stats.noStopCount / stats.totalCount > 0.5) {
    wrong.push({ key: 'nostop', title: `${stats.noStopCount}/${stats.totalCount} 笔没有止损价`, detail: '没有预设离场条件，等于把决策权交给情绪。' });
    advice.push({ key: 'nostop', title: '录入时补上止损价', detail: '每笔买入同时填写计划止损价，页面会自动算出距止损距离和最大亏损金额。' });
  }
  if (stats.maxPositionPct > 40) {
    wrong.push({ key: 'concentration', title: `单票仓位 ${stats.maxPositionPct}%`, detail: '持仓过度集中在单一标的，一次黑天鹅就伤及本金。' });
    advice.push({ key: 'concentration', title: '单票上限设 30%', detail: '分散到 3~5 只，避免单票波动主导账户曲线。' });
  }
  if (p === 'month' && closed.length > 20) {
    wrong.push({ key: 'overtrade', title: `本月平仓 ${closed.length} 笔`, detail: '交易频率偏高，手续费和决策疲劳都在侵蚀收益。' });
    advice.push({ key: 'overtrade', title: '给交易次数设上限', detail: '每周不超过 5 笔，宁可错过也不做低质量的单子。' });
  }

  // 纪律评分：100 分起，按问题严重度扣分
  let score = 100;
  const hit = (k) => wrong.some((w) => w.key === k);
  if (hit('bigloss')) score -= 20;
  if (hit('maxloss')) score -= 10;
  if (hit('holdloss')) score -= 15;
  if (hit('lowwin')) score -= 12;
  if (hit('pf')) score -= 12;
  if (hit('nostop')) score -= 15;
  if (hit('concentration')) score -= 10;
  if (hit('overtrade')) score -= 8;
  if (hit('no-trade')) score -= 5;
  if (right.some((r) => r.key === 'stoploss')) score += 5;
  if (right.some((r) => r.key === 'letrun')) score += 5;
  if (right.some((r) => r.key === 'planstop')) score += 5;
  score = Math.max(0, Math.min(100, score));

  if (!wrong.length && closed.length) {
    right.unshift({ key: 'clean', title: '本期没有发现明显问题', detail: '各项纪律指标都在合理区间，继续保持。' });
  }
  if (!advice.length) {
    advice.push({ key: 'keep', title: '保持当前节奏', detail: '按现有规则执行，下一期重点观察盈亏比和最大回撤是否稳定。' });
  }

  const grade = score >= 85 ? '优秀' : score >= 70 ? '良好' : score >= 55 ? '合格' : '需改进';
  return {
    period: p,
    date,
    strategy: picked === 'all' ? 'all' : strategyKey(picked),
    strategyName: stratName,
    strategies: strategyNames.map((n) => ({ key: strategyKey(n), name: n })),
    range: { from, to, label },
    stats,
    score,
    grade,
    right,
    wrong,
    advice,
    closed: closed.sort((a, b) => (a.sellDate < b.sellDate ? 1 : -1)),
    opened: opened.sort((a, b) => (a.buyDate < b.buyDate ? 1 : -1)),
    holdings: openNow.map((x) => ({ code: x.code, name: x.name, shares: x.shares, pnl: x.pnl, pnlPct: x.pnlPct, holdDays: x.holdDays })),
    account: { equity: account.summary.equity, positionPct: account.summary.positionPct, returnPct: account.summary.returnPct }
  };
}

// —— 大模型复盘解读 ——
// 规则引擎只负责算事实，模型只负责把事实讲成人话，禁止模型自行推断或编造
const AI_SYSTEM = [
  '你是一名严谨的 A 股实盘交易教练，负责复盘用户真实发生过的交易。',
  '硬性要求：',
  '1. 只能使用给定数据，禁止编造未提供的交易、价格、盈亏或行情；',
  '2. 数据不足时直接指出缺什么，不要猜测；',
  '3. 每条结论都要带具体数字依据（笔数、百分比、天数）；',
  '4. 不预测后市、不推荐个股、不给具体买卖点位，只复盘已发生的行为；',
  '5. 语气直接，只说问题，不写空泛鼓励。',
  '输出格式：Markdown，严格四段，标题依次为',
  '## 一句话结论',
  '## 做对了什么',
  '## 做错了什么',
  '## 下个周期怎么改',
  '每段 2-4 条，每条以「- 」开头独占一行；全文 600 字以内。'
].join('\n');

function aiEnabled() {
  return llm.enabled();
}

async function aiReview(period = 'week', date, strategy = 'all') {
  const report = review(period, date, strategy);
  const s = report.stats;
  const payload = {
    周期: report.range.label,
    区间: `${report.range.from} 至 ${report.range.to}`,
    战法筛选: report.strategyName,
    规则引擎初判: { 纪律评分: report.score, 等级: report.grade },
    统计: {
      平仓笔数: s.closedCount,
      本期新开: s.openedCount,
      胜率: s.winRate,
      盈亏比_按金额: s.profitFactor,
      每笔期望: s.expectancy,
      已实现盈亏: s.realized,
      平均盈利: s.avgWinPct,
      平均亏损: s.avgLossPct,
      盈利单平均持有天数: s.avgHoldWin,
      亏损单平均持有天数: s.avgHoldLoss,
      最大单笔盈利: s.maxWin,
      最大单笔亏损: s.maxLoss,
      单票最大仓位占比: s.maxPositionPct,
      未设止损笔数: s.noStopCount,
      账本总笔数: s.totalCount
    },
    账户: report.account,
    平仓明细: report.closed.slice(0, 30).map((x) => ({
      标的: x.name || x.code,
      买入日: x.buyDate,
      买入价: x.buyPrice,
      卖出日: x.sellDate,
      卖出价: x.sellPrice,
      股数: x.shares,
      盈亏: x.pnl,
      收益率: x.pnlPct,
      持有天数: x.holdDays,
      止损价: x.planStop || null,
      战法: x.strategy || '',
      买入理由: x.reason || ''
    })),
    当前持仓: report.holdings,
    规则引擎提示: {
      识别到的正向动作: report.right.map((x) => x.title),
      识别到的问题: report.wrong.map((x) => x.title)
    }
  };

  const res = await llm.chat(
    [
      { role: 'system', content: AI_SYSTEM },
      { role: 'user', content: `以下是我这一期的实盘账本数据，请复盘：\n${JSON.stringify(payload, null, 2)}` }
    ],
    { maxTokens: 4000 }
  );

  return { ...res, period: report.period, range: report.range, generatedAt: new Date().toISOString() };
}

module.exports = {
  load,
  save,
  snapshot,
  refreshPrices,
  addPosition,
  updatePosition,
  removePosition,
  importDb,
  updateAccount,
  review,
  aiReview,
  aiEnabled,
  computePosition,
  summarize,
  normCode
};
