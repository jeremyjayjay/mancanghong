'use strict';

const { REFRESH_INTERVAL_MS, INDICES, WATCHLIST, STRATEGY_DEFS, isMainBoard, isST } = require('./config');
const { pool } = require('./http');
const { fetchQuotes, fetchKlineWithFallback, fetchKlineCached, fetchKlineSina } = require('./sources/market');
const { fetchRecentLimitUp, fetchRecentLimitDown, fetchSentimentHistoryRaw, fetchSentimentPools, fetchDragonRaw, fetchLatestLimitUpPool } = require('./sources/limitup');
const { computeSentiment } = require('./analysis/sentiment');
const { computeDragonPool, maxStreakInWindow, WINDOW_TRADING_DAYS, DOUBLE_GAIN } = require('./analysis/dragon');
const { computeTheme, themeFromItems } = require('./analysis/theme');
const { fetchSectors } = require('./sources/sectors');
const { fetchPolicy, fetchEastmoneyNews, fetchEastmoneyHotNews, fetchSinaNews } = require('./sources/news');
const { analyzeNews } = require('./analysis/news');
const { runStrategies, buildStrategyState, nshape, limitdown } = require('./analysis/strategies');
const { sanpo, recentBigBar, backtestWinrate } = require('./analysis/sanyin');
const { TRADE_RULES, EXIT_TEXT, simulateTrades, simulateByEngine, simulateAccount, summarize, applyDailyLimit, exitNextDay, signalGrade, trailPctFor } = require('./analysis/trade');
const { dragonWeak, peakBoards } = require('./analysis/dragonweak');
const { scanYaogu, simulateYaogu, YAOGU_DEFAULTS } = require('./analysis/yaogu');
const { mainBoardCodes, ensureKlines, breadthSeries } = require('./sources/board');
const { state, loadSeed, loadSnapshot, saveSnapshot } = require('./store');

const stage = (key, name, status, extra = {}) => ({ key, name, status, ...extra });

// ===== 战法独立调度 =====
// 全量扫描（候选池 + K线校准 + 行情合并 + 公式重算）每 30 分钟一次（盘中/盘后一致）；
// 盘中增量扫描（批量行情合并当日K线 + 公式重算）每 1 分钟一次，用于出手池；
// 观察池在盘中每 5 分钟随增量扫描发布一次，盘后随全量扫描每 30 分钟刷新。
const SCAN_FULL_MS = 30 * 60 * 1000;
const SCAN_WATCH_MS = 5 * 60 * 1000;
const SCAN_ACTION_MS = 60 * 1000;
const SCAN_TICK_MS = 60 * 1000;

const scan = {
  running: false,
  lastFullAt: 0,
  lastDeltaAt: 0,
  lastWatchAt: 0,
  universe: [],        // 全部扫描标的（观察池股票 + 涨停池候选）
  watchStocks: [],     // 观察池股票（其他战法只扫这组）
  extraStocks: [],     // 涨停池候选（N 字战法专用）
  klineRows: {},
  watchSignals: [],
  watchStats: {},
  universeAt: null,
  universeError: null,
  lastError: null
};

// 各战法每日名额映射：date|code → { rank, total, limit }（由模拟回放 applyDailyLimit 写入，用于出手池统一口径）
let dayLimitInfo = {};

function bjDateStr(now = new Date()) {
  const d = new Date(now.getTime() + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

function marketPhase(now = new Date()) {
  const bj = new Date(now.getTime() + (8 * 60 + now.getTimezoneOffset()) * 60000);
  const day = bj.getDay();
  if (day === 0 || day === 6) return { phase: '休市', open: false };
  const mins = bj.getHours() * 60 + bj.getMinutes();
  if (mins >= 570 && mins <= 690) return { phase: '交易中', open: true };
  if (mins >= 780 && mins <= 900) return { phase: '交易中', open: true };
  if (mins < 570) return { phase: '盘前', open: false };
  return { phase: '已收盘', open: false };
}

function sourceEntry(key, name, ok, detail) {
  return { key, name, ok, latencyMs: detail && detail.ms ? detail.ms : null, error: ok ? null : (detail && detail.error) || '异常', lastOkAt: ok ? new Date().toISOString() : (detail && detail.lastOkAt) || null };
}

async function refresh(reason = 'schedule') {
  if (state.refreshing) return { skipped: true, reason: 'refreshing' };
  state.refreshing = true;
  const startedAt = Date.now();
  const stages = [];
  const previousSources = new Map((state.sources || []).map((s) => [s.key, s]));
  const sources = [];
  let hardError = null;

  // ---------- 1. 行情采集 ----------
  let t = Date.now();
  let quotes = new Map();
  let indexKline = [];
  try {
    const allCodes = [...INDICES.map((i) => i.code), ...WATCHLIST.map((s) => s.code)];
    quotes = await fetchQuotes(allCodes);
    if (!quotes.size) throw new Error('行情源返回空数据');
    try {
      indexKline = await fetchKlineWithFallback('sh000300', 90);
    } catch (err) {
      indexKline = [];
    }
    stages.push(stage('collect-market', '行情采集', quotes.size ? 'ok' : 'fail', { count: quotes.size, ms: Date.now() - t }));
    sources.push(sourceEntry('quotes', '腾讯行情', true, { ms: Date.now() - t }));
  } catch (err) {
    stages.push(stage('collect-market', '行情采集', 'fail', { error: err.message, ms: Date.now() - t }));
    sources.push(sourceEntry('quotes', '腾讯行情', false, { error: err.message, lastOkAt: previousSources.get('quotes')?.lastOkAt }));
    hardError = err;
  }

  // ---------- 2. 板块采集 ----------
  t = Date.now();
  let sectors = [];
  try {
    sectors = await fetchSectors();
    stages.push(stage('collect-sectors', '板块采集', 'ok', { count: sectors.length, ms: Date.now() - t }));
    sources.push(sourceEntry('sectors', '新浪行业板块', true, { ms: Date.now() - t }));
  } catch (err) {
    sectors = state.sectors || [];
    stages.push(stage('collect-sectors', '板块采集', 'fail', { error: err.message, ms: Date.now() - t }));
    sources.push(sourceEntry('sectors', '新浪行业板块', false, { error: err.message, lastOkAt: previousSources.get('sectors')?.lastOkAt }));
  }

  // ---------- 3. 新闻采集 ----------
  t = Date.now();
  const newsResults = await Promise.allSettled([fetchPolicy(), fetchEastmoneyNews(), fetchEastmoneyHotNews(), fetchSinaNews()]);
  const names = ['policy', 'emNews', 'emHot', 'sinaNews'];
  const sourceNames = ['中国政府网', '东方财富快讯', '东方财富热点', '新浪财经'];
  const collected = [];
  newsResults.forEach((r, idx) => {
    if (r.status === 'fulfilled') {
      collected.push(...r.value);
      sources.push(sourceEntry(names[idx], sourceNames[idx], true));
    } else {
      sources.push(sourceEntry(names[idx], sourceNames[idx], false, { error: r.reason?.message, lastOkAt: previousSources.get(names[idx])?.lastOkAt }));
    }
  });
  stages.push(stage('collect-news', '资讯采集', collected.length ? 'ok' : 'fail', { count: collected.length, ms: Date.now() - t }));

  // ---------- 4. 清洗分析 ----------
  t = Date.now();
  const news = collected.length ? analyzeNews(collected) : state.news;
  stages.push(stage('analyze-news', '清洗与情绪推演', collected.length ? 'ok' : 'skip', {
    count: news.items.length,
    ms: Date.now() - t
  }));

  // ---------- 5. 行情标准化 ----------
  t = Date.now();
  const stocks = WATCHLIST.map((s) => {
    const q = quotes.get(s.code);
    if (!q) return null;
    return {
      ...s,
      price: q.price,
      changePct: q.changePct,
      change: q.change,
      volume: q.volume,
      amount: q.amount,
      turnover: q.turnover,
      volRatio: q.volRatio,
      pe: q.pe,
      totalCap: q.totalCap
    };
  }).filter(Boolean);

  const indices = INDICES.map((i) => {
    const q = quotes.get(i.code);
    return q ? { ...i, price: q.price, changePct: q.changePct, change: q.change, amount: q.amount } : null;
  }).filter(Boolean);

  if (!state.market || stocks.length) {
    const amount = indices.filter((i) => ['sh000001', 'sz399001'].includes(i.code)).reduce((s, i) => s + (i.amount || 0), 0);
    state.market = {
      indices,
      stocks: stocks.sort((a, b) => b.changePct - a.changePct),
      amount,
      breadth: {
        risers: sectors.filter((s) => s.changePct > 0).length,
        fallers: sectors.filter((s) => s.changePct < 0).length
      },
      phase: marketPhase(),
      history: (state.market && state.market.history) || []
    };
  }
  if (indexKline.length) {
    state.market.history = indexKline.slice(-60).map((r) => ({ date: r.date, close: r.close }));
  }
  stages.push(stage('normalize', '清洗标准化', 'ok', { count: stocks.length + indices.length, ms: Date.now() - t }));

  // ---------- 6. 情绪周期 ----------
  t = Date.now();
  try {
    const pools = await fetchSentimentPools();
    const missing = pools.prev.items.map((x) => x.code).filter((c) => !quotes.has(c));
    let prevQuotes = quotes;
    if (missing.length) {
      try {
        const extra = await fetchQuotes(missing.slice(0, 120));
        prevQuotes = new Map([...quotes, ...extra]);
      } catch (err) {
        prevQuotes = quotes;
      }
    }
    const breadthRows = await updateBreadthSeries().catch(() => state.breadthSeries || []);
    const dayBreadth = breadthRows.find((x) => x.date === pools.date) || null;
    const prevSeries = (state.sentimentSeries || []).filter((x) => x.date < pools.date).slice(-1)[0] || null;
    state.sentiment = computeSentiment({
      pools,
      quoteMap: prevQuotes,
      sectors,
      indices,
      stocks,
      previous: state.sentiment,
      breadth: dayBreadth,
      previousStage: prevSeries ? prevSeries.stage : null
    });
    stages.push(stage('sentiment', '情绪周期', 'ok', { count: pools.today.total, ms: Date.now() - t }));
  } catch (err) {
    stages.push(stage('sentiment', '情绪周期', 'fail', { error: err.message, ms: Date.now() - t }));
  }

  // ---------- 6.5 龙头池 ----------
  t = Date.now();
  try {
    const dragonRaw = await fetchDragonRaw();
    // 涨停池成分 + 全市场近 2 个月翻倍补充（复用三阴已加载的主板日K）
    state.dragonPool = supplementDragonDoublers(computeDragonPool(dragonRaw), sanyin.klines, sanyinName);
    stages.push(stage('dragon-pool', '龙头池', 'ok', { count: state.dragonPool.items.length, ms: Date.now() - t }));
  } catch (err) {
    stages.push(stage('dragon-pool', '龙头池', 'fail', { error: err.message, ms: Date.now() - t }));
  }

  // ---------- 6.6 情绪周期历史序列（近一个月，异步不阻塞） ----------
  updateSentimentSeries().catch(() => {});

  // ---------- 7. 战法扫描（独立调度，见下方 strategy scheduler） ----------
  t = Date.now();
  if (scan.universeError) {
    sources.push(sourceEntry('limitUp', '东财涨停池', false, { error: scan.universeError, lastOkAt: previousSources.get('limitUp')?.lastOkAt }));
  } else if (scan.universeAt) {
    sources.push(sourceEntry('limitUp', '东财涨停池', true));
  }
  stages.push(stage('strategy-scan', '战法扫描（独立调度）', state.signals.length ? 'ok' : 'skip', {
    count: state.signals.length,
    scan: state.strategyScan || null,
    ms: Date.now() - t
  }));

  // ---------- 收尾 ----------
  state.sectors = sectors;
  state.news = news;
  state.sources = sources;
  state.pipeline = {
    cycles: state.pipeline.cycles + 1,
    failures: state.pipeline.failures + (hardError ? 1 : 0),
    stages,
    durationMs: Date.now() - startedAt,
    reason
  };
  if (!hardError) {
    state.lastError = null;
    state.updatedAt = new Date().toISOString();
    state.meta.offline = false;
  } else {
    state.lastError = hardError.message;
    if (!state.updatedAt) state.meta.offline = true;
  }
  state.nextRefreshAt = new Date(Date.now() + REFRESH_INTERVAL_MS).toISOString();
  state.refreshing = false;
  saveSnapshot();
  return { ok: !hardError, updatedAt: state.updatedAt, signals: state.signals.length };
}

let timer = null;
let lastManual = 0;

// 全市场涨跌家数（近一个月）：30 分钟节流，与三阴全市场扫描共用新浪日K缓存
async function updateBreadthSeries() {
  if (state.breadthSeriesAt
    && Date.now() - new Date(state.breadthSeriesAt).getTime() < 30 * 60 * 1000
    && (state.breadthSeries || []).length) {
    return state.breadthSeries;
  }
  const rows = await breadthSeries(22);
  if (rows.length) {
    state.breadthSeries = rows;
    state.breadthSeriesAt = new Date().toISOString();
    saveSnapshot();
  }
  return state.breadthSeries || [];
}

// 情绪周期历史序列：用同一套六维模型逐日回溯重算（近一个月交易日）
async function updateSentimentSeries() {
  if (state.sentimentSeriesAt && Date.now() - new Date(state.sentimentSeriesAt).getTime() < 30 * 60 * 1000) return;
  const raw = await fetchSentimentHistoryRaw(22);
  const breadthRows = await updateBreadthSeries().catch(() => state.breadthSeries || []);
  const breadthMap = new Map(breadthRows.map((b) => [b.date, b]));
  const series = [];
  let prevStage = null;
  // raw.days 为倒序（最新在前），改为按时间正序，previousStage 才是上一交易日
  for (const d of [...raw.days].reverse()) {
    if (!d.prev) continue;
    const quoteMap = new Map();
    for (const it of d.prev.items) {
      const rows = raw.klines.get(it.code);
      if (!rows || !rows.length) continue;
      let idx = -1;
      for (let k = rows.length - 1; k >= 0; k--) {
        if (rows[k].date === d.date) { idx = k; break; }
      }
      if (idx > 0 && rows[idx - 1].close > 0) {
        quoteMap.set(it.code, { changePct: ((rows[idx].close - rows[idx - 1].close) / rows[idx - 1].close) * 100 });
      }
    }
    try {
      const b = breadthMap.get(d.date) || null;
      const s = computeSentiment({
        pools: { date: d.date, prevDate: d.prevDate, today: d.today, prev: d.prev, zb: d.zb, dt: d.dt },
        quoteMap,
        sectors: [],
        indices: [],
        stocks: [],
        previous: null,
        breadth: b,
        previousStage: prevStage
      });
      prevStage = s.stage;
      series.push({
        date: d.date,
        stage: s.stage,
        macroStage: s.macroStage,
        score: s.score,
        index: s.index,
        zt: d.today.total,
        maxBoard: (s.panel && s.panel.maxBoard) || 0,
        dt: s.panel && s.panel.dt,
        lbRate: s.panel && s.panel.lbRate,
        fbRate: s.panel && s.panel.fbRate,
        premium: s.panel && s.panel.premium,
        zbRate: s.panel && s.panel.zbRate,
        bigLossRate: s.panel && s.panel.bigLossRate,
        up: b ? b.up : null,
        down: b ? b.down : null,
        downRatio: b ? Math.round(b.downRatio * 1000) / 10 : null,
        volumeRatio: b && b.volumeRatio != null ? Math.round(b.volumeRatio * 100) / 100 : null
      });
    } catch { /* 单日失败跳过 */ }
  }
  series.sort((a, b) => (a.date < b.date ? -1 : 1));
  state.sentimentSeries = series.slice(-22);
  state.sentimentSeriesAt = new Date().toISOString();
  saveSnapshot();
}

// ---------- 战法独立调度 ----------

async function refreshUniverse() {
  const lu = await fetchRecentLimitUp(12);
  const watch = WATCHLIST.map((s) => ({ code: s.code, name: s.name, sector: s.sector }));
  const seen = new Set(watch.map((s) => s.code));
  scan.watchStocks = watch;
  scan.extraStocks = lu.stocks
    .filter((x) => isMainBoard(x.code) && !isST(x.name))
    .filter((x) => !seen.has(x.code))
    .slice(0, 600)
    .map((x) => ({ code: x.code, name: x.name, sector: '涨停池' }));
  scan.universe = [...watch, ...scan.extraStocks];
  scan.universeAt = new Date().toISOString();
  scan.universeError = null;
}

// 批量行情 → 更新标的现价/涨跌幅；交易时段（9:30 起，含收盘后落库）再合并当日K线
// 周末/盘前不产生当日K线，但价格字段仍同步
async function mergeQuotes() {
  const quotes = await fetchQuotes(scan.universe.map((s) => s.code));
  let merged = 0;
  for (const stock of scan.universe) {
    const q = quotes.get(stock.code);
    if (!q) continue;
    stock.price = q.price;
    stock.changePct = q.changePct;
  }
  const bj = new Date(Date.now() + 8 * 3600 * 1000);
  const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes();
  if (bj.getUTCDay() === 0 || bj.getUTCDay() === 6 || mins < 570) return merged;
  const today = bjDateStr();
  for (const stock of scan.universe) {
    const q = quotes.get(stock.code);
    const rows = stock.code && scan.klineRows[stock.code];
    if (!q || !rows || !rows.length) continue;
    if (!(q.open > 0 && q.price > 0 && q.volume > 0)) continue; // 停牌/无成交，不合并
    const bar = {
      date: today,
      open: q.open,
      close: q.price,
      high: Math.max(q.high || q.price, q.open, q.price),
      low: Math.min(q.low || q.price, q.open, q.price),
      volume: q.volume
    };
    const last = rows[rows.length - 1];
    if (last && last.date === today) rows[rows.length - 1] = bar;
    else rows.push(bar);
    merged++;
  }
  return merged;
}

// 全量保留各战法信号（不做数量截断）；强烈推荐置顶，其次出手池优先，再按分数降序
function sortSignals(list) {
  return list.sort((a, b) =>
    (b.isStrongRec === true) - (a.isStrongRec === true) ||
    (b.stage === 'action') - (a.stage === 'action') ||
    b.score - a.score
  );
}

// 独立调度的战法：涨停回调战法、连续跌停（各自维护全市场扫描与发布）
const INDEPENDENT_IDS = new Set(['sanyin', 'limitdown', 'dragonweak', 'yaogu']);

// ===== 出手池胜率跟踪 =====
// 涨停回调战法：出手后跟踪（收盘涨过出手日收盘=胜，跌破出手阳线最低=负），历史全量回放见 backtestWinrate
// 其余战法：进入出手池当日建档，次日收盘较出手日收盘上涨=胜、否则=负（综合胜率按战法统计）
const pctOf = (a, b) => (b ? ((a - b) / b) * 100 : 0);

function statsSummary(s) {
  const total = s.win + s.loss;
  return {
    win: s.win,
    loss: s.loss,
    pending: s.pending,
    total,
    rate: total > 0 ? Math.round((s.win / total) * 1000) / 10 : null
  };
}

// 次日结算型胜率跟踪（N 字 / 连续跌停）：actionSignals = 当前出手池信号；rowsOf(code) = 日K
function settleNextDayStats(sid, actionSignals, rowsOf) {
  const st = state.strategyStats[sid] || (state.strategyStats[sid] = { win: 0, loss: 0, pending: 0, records: [] });
  const active = new Map(actionSignals.filter((s) => s.stage === 'action').map((s) => [s.code, s]));
  const nowIso = new Date().toISOString();
  // 在池信号：无待结档案 → 建档（出手日 = 信号日）
  for (const [code, sig] of active) {
    const mine = st.records.filter((r) => r.code === code);
    if (mine.some((r) => r.inPool)) continue;              // 已在跟踪（含已结算但持续在池）
    const rows = rowsOf(code);
    const entry = rows ? rows.find((r) => r.date === sig.date) : null;
    if (!entry) continue;
    st.records.push({ code, name: sig.name, entryDate: sig.date, entryClose: entry.close, status: 'pending', inPool: true, createdAt: nowIso });
    st.pending++;
  }
  // 结算：entryDate 的下一根日K 收盘较出手日收盘
  for (const r of st.records) {
    r.inPool = active.has(r.code);
    if (r.status !== 'pending') continue;
    const rows = rowsOf(r.code);
    const next = rows ? rows.find((x) => x.date > r.entryDate) : null;
    if (!next) continue;
    r.status = next.close > r.entryClose ? 'win' : 'loss';
    r.exitDate = next.date;
    r.exitPct = Number(pctOf(next.close, r.entryClose).toFixed(2));
    st.pending--;
    st[r.status]++;
  }
  if (st.records.length > 200) st.records = st.records.slice(-200);
  return statsSummary(st);
}

// 以信号为准回填各战法两池数量，保证徽标与列表一致
function syncStrategyCounts() {
  const by = new Map();
  for (const s of state.signals) {
    if (!by.has(s.strategyId)) by.set(s.strategyId, { watch: 0, action: 0 });
    const g = by.get(s.strategyId);
    if (s.stage === 'action') g.action += 1;
    else g.watch += 1;
  }
  for (const st of state.strategies || []) {
    const g = by.get(st.id);
    if (!g) continue;
    st.watch = g.watch;
    st.action = g.action;
  }
}

function publishScan(publishWatch) {
  const saved = Object.fromEntries((state.strategies || []).map((s) => [s.id, { enabled: s.enabled, params: s.params }]));
  const allState = buildStrategyState(saved);
  const strategyState = allState.filter((s) => !INDEPENDENT_IDS.has(s.id));
  const { signals, stats } = runStrategies(strategyState, scan.klineRows, scan.watchStocks, scan.extraStocks);
  const actions = signals.filter((x) => x.stage === 'action');
  const watches = publishWatch ? signals.filter((x) => x.stage === 'watch') : scan.watchSignals;
  if (publishWatch) {
    scan.watchSignals = watches;
    scan.watchStats = {};
    for (const st of strategyState) scan.watchStats[st.id] = stats[st.id] ? stats[st.id].watch : 0;
    scan.lastWatchAt = Date.now();
  }
  // 保留独立调度战法产出（涨停回调战法 / 连续跌停）
  const indepSignals = state.signals.filter((x) => INDEPENDENT_IDS.has(x.strategyId));
  state.signals = [...actions, ...watches, ...indepSignals];
  applyThemeTags();
  state.signals = sortSignals(state.signals);
  const nowIso = new Date().toISOString();
  const prevById = new Map((state.strategies || []).map((s) => [s.id, s]));
  const indep = allState.filter((s) => INDEPENDENT_IDS.has(s.id)).map((s) => {
    const prev = prevById.get(s.id) || {};
    return {
      ...s,
      scanned: prev.scanned || 0,
      matched: prev.matched || 0,
      watch: prev.watch || 0,
      action: prev.action || 0,
      stats: prev.stats || null,
      updatedAt: prev.updatedAt || null
    };
  });
  state.strategies = [...strategyState.map((s) => ({
    ...s,
    scanned: stats[s.id] ? stats[s.id].scanned : 0,
    matched: stats[s.id] ? stats[s.id].matched : 0,
    watch: publishWatch ? (stats[s.id] ? stats[s.id].watch : 0) : (scan.watchStats[s.id] || 0),
    action: stats[s.id] ? stats[s.id].action : 0,
    stats: s.id === 'nshape' ? settleNextDayStats('nshape', state.signals, (code) => scan.klineRows[code]) : (state.strategyStats[s.id] ? statsSummary(state.strategyStats[s.id]) : null),
    updatedAt: nowIso
  })), ...indep];
  state.kline = Object.fromEntries(Object.entries(scan.klineRows).map(([k, v]) => [k, v.slice(-20).map((r) => r.close)]));
  state.strategyScan = {
    fullAt: scan.lastFullAt ? new Date(scan.lastFullAt).toISOString() : null,
    deltaAt: scan.lastDeltaAt ? new Date(scan.lastDeltaAt).toISOString() : null,
    watchAt: scan.lastWatchAt ? new Date(scan.lastWatchAt).toISOString() : null,
    trading: marketPhase().open,
    universe: scan.universe.length,
    error: scan.lastError
  };
  annotateExecStatus();
  syncStrategyCounts();
}

// 给所有战法信号补行业归属 + 「是否主流题材」标签
// 「强烈推荐」= 涨停大阳线 + 属于当前热门主流题材（涨停回调战法，观察池同样打标并置顶）
function applyThemeTags() {
  const th = state.theme;
  const mains = (th && th.mainSectors) || [];
  const ind = (th && th.industryMap) || {};
  for (const s of state.signals) {
    if (ind[s.code]) s.sector = ind[s.code];
    s.isMainTheme = !!(s.sector && mains.includes(s.sector));
    if (s.strategyId === 'sanyin') {
      s.isStrongRec = !!(s.isLimitUp && s.isMainTheme);
    }
  }
}

// 全量扫描：刷新候选池 + 重拉全部K线 + 行情合并 + 公式重算（盘中/盘后每 30 分钟）
async function fullScan() {
  if (scan.running) return;
  scan.running = true;
  try {
    try {
      await refreshUniverse();
    } catch (err) {
      scan.universeError = err.message;
    }
    if (scan.universe.length) {
      try {
        const results = await pool(scan.universe, 8, (s) => fetchKlineCached(s.code, 120, 0));
        results.forEach((r, idx) => {
          if (r.ok && r.value.length) scan.klineRows[scan.universe[idx].code] = r.value;
        });
      } catch (err) {
        scan.lastError = err.message;
      }
      try {
        await mergeQuotes();
      } catch (err) {
        scan.lastError = err.message;
      }
      scan.lastFullAt = Date.now();
      scan.lastDeltaAt = Date.now();
      publishScan(true);
    }
    saveSnapshot();
  } finally {
    scan.running = false;
  }
}

// 盘中增量扫描：仅合并当日行情K线并重算公式，出手池每 1 分钟、观察池每 5 分钟发布
async function deltaScan() {
  if (scan.running) return;
  if (!scan.universe.length) return;
  scan.running = true;
  try {
    await mergeQuotes();
    scan.lastDeltaAt = Date.now();
    publishScan(Date.now() - scan.lastWatchAt >= SCAN_WATCH_MS);
  } catch (err) {
    scan.lastError = err.message;
  } finally {
    scan.running = false;
  }
}

function startStrategyScheduler() {
  fullScan().catch(() => {});
  const tick = setInterval(() => {
    const now = Date.now();
    if (now - scan.lastFullAt >= SCAN_FULL_MS) {
      fullScan().catch(() => {});
      return;
    }
    if (marketPhase().open && now - scan.lastDeltaAt >= SCAN_ACTION_MS) {
      deltaScan().catch(() => {});
    }
  }, SCAN_TICK_MS);
  tick.unref();
}

// ===== 涨停回调战法（全市场主板独立调度，击球区买入） =====
// 全量：启动 + 每 3 小时重载全市场日 K（新浪 320 根，约 3100 只，后台分批）并全量扫描
// 盘中：观察/出手池每分钟刷新（跟踪集合 + 池内股票行情合并重算）——击球区是分时价格事件，必须按分钟盯
//       每 30 分钟全市场行情轮，发现当日新大阳线并纳入跟踪集合
// 盘后：观察/出手池统一每 2 小时强制重拉日 K 复核
const SANYIN_FULL_MS = 3 * 60 * 60 * 1000;
const SANYIN_SCHED_MS = 20 * 1000; // 调度器检查周期：每 20 秒检查，盘中按自然分钟触发一次刷新（1 分钟级别，避免原 60 秒定时漏拍成 2 分钟）
const SANYIN_MARKET_MS = 30 * 60 * 1000;
const SANYIN_DAY_LIMIT = 10;     // 每日最多出手笔数（方案3：与 maxPos 上限对齐，一天最多买满 10 笔）
const SANYIN_SIGNAL_LIMIT = 15;  // 信号数阈值（方案3）：当日全市场涨停回调信号数 > 15 视为情绪过热，当日不开新仓
const SANYIN_TRAIL_MIN_PCT = 2;  // 移动止盈启用门槛（方案3）：涨停回调战法理论浮盈达 2% 即启动止盈线（其余战法沿用 TRADE_RULES.trailMinPct）
const SANYIN_CONFIRM_MINS = 14 * 60 + 45; // 尾盘决策时点 14:45（留 15 分钟挂单准备）
const GREEN_OPEN_DROP_PCT = 0.2; // 沪深300 开盘跌幅 ≥ 0.2% 才视为绿盘、当日不开仓
const isGreenOpen = (open, prevClose) => open > 0 && prevClose > 0 && ((open - prevClose) / prevClose) * 100 <= -GREEN_OPEN_DROP_PCT;

const sanyin = {
  loading: false,
  loaded: false,
  loadedAt: 0,
  codes: [],            // 全市场主板 {code, name}
  klines: new Map(),    // code -> 日K rows（新浪 + 盘中行情合并）
  tracked: new Map(),   // code -> 近 5 日大阳线日期（盘中行情合并集合）
  pool: new Map(),      // code -> 信号对象
  quotes: new Map(),    // code -> 腾讯行情（价格/涨幅权威来源，避免K线口径偏差）
  hotDates: new Set(),  // 情绪高潮期（不买）日期集合
  greenDates: new Set(),// 大盘开盘绿盘（不买）日期集合：沪深300 开盘跌幅 ≥ 0.2%
  todayOpenPct: null,   // 今日沪深300 开盘涨跌幅（%）
  todayOpenDate: '',    // todayOpenPct 对应的日期
  hs300Chg: new Map(),  // 沪深300 每日涨跌幅（date → %），用于「前日跌停」准入校验
  greenAt: 0,           // greenDates / hs300Chg 最近刷新时间
  greenToday: '',       // 今日绿盘判定已用实时行情确认的日期（避免开盘后仍按缺失今日K线的旧集合判定）
  actionAt: new Map(),  // `${code}|${actionDate}` -> 首次进入出手池的触发时刻（提醒时间用，避免盘后重启/轮询时间漂移）
  hotToday: false,      // 今日是否高潮期
  luCount: null,        // 今日全市场涨停家数
  luThreshold: null,    // 高潮阈值（前 60 日涨停家数 80 分位）
  stats: { scanned: 0, matched: 0, watch: 0, action: 0 },
  lastFullAt: 0,
  lastWatchAt: 0,
  lastWatchMinute: -1, // 最近一次盘中观察池刷新所属的自然分钟（保证盘中 1 分钟刷新一次）
  lastMarketAt: 0,
  watching: false,
  lastError: null
};

const sanyinName = (code) => {
  const hit = sanyin.codes.find((c) => c.code === code);
  return hit ? hit.name : code;
};

// 龙头池补充：近 2 个月翻倍的主板非 ST 股（即使近期未出现在涨停池也纳入龙头池）
// klines / nameOf 由调用方注入（生产环境用三阴已加载的全市场主板日 K）；未加载完成时跳过
function supplementDragonDoublers(poolObj, klines, nameOf) {
  if (!poolObj || !klines || klines.size < 100) return poolObj;
  const items = poolObj.items || [];
  const have = new Set(items.map((x) => x.code));
  const extra = [];
  for (const [code, rows] of klines) {
    if (have.has(code) || !rows || rows.length < WINDOW_TRADING_DAYS + 2) continue;
    const name = nameOf(code);
    if (isST(name)) continue; // 仅主板非 ST（klines 本身即主板全集）
    const i = rows.length - 1;
    const startRow = rows[Math.max(0, i - WINDOW_TRADING_DAYS)];
    if (!startRow || !(startRow.close > 0) || !(rows[i].close > 0)) continue;
    const gain = rows[i].close / startRow.close - 1;
    if (gain < DOUBLE_GAIN) continue;
    const { best, endDate } = maxStreakInWindow(rows);
    extra.push({
      code,
      name,
      sector: '主板',
      maxBoards: best,
      peakDate: endDate || null,
      lastBoardDate: null,
      lastBoards: 0,
      daysSince: null,
      doubled: true,
      gain: Number(gain.toFixed(2))
    });
  }
  const gap = (v) => (v == null ? 9999 : v);
  const merged = [...items, ...extra].sort((a, b) =>
    (b.doubled - a.doubled) || b.maxBoards - a.maxBoards || gap(a.daysSince) - gap(b.daysSince));
  return { ...poolObj, items: merged, meta: { ...poolObj.meta, supplemented: extra.length } };
}

const sanyinParams = () => {
  const def = (state.strategies || []).find((s) => s.id === 'sanyin');
  const p = (def && def.params) || { bigPct: 5, windowDays: 5, shadeDays: 2, maxGap: 2 };
  return { ...p, zonePct: p.zonePct != null ? p.zonePct : 2, noBuyDates: new Set(sanyin.greenDates), hs300Chg: sanyin.hs300Chg };
};

// 短线抓妖参数：以 STRATEGY_DEFS 默认值为底，用户在页面上调整过的参数优先
const yaoguParams = () => {
  const def = (state.strategies || []).find((s) => s.id === 'yaogu');
  return { ...YAOGU_DEFAULTS, ...((def && def.params) || {}) };
};

// 情绪高潮期（不买）日期集合：全市场每日涨停家数（涨幅 ≥9.5%）的 80 分位为阈值，
// 用「前一交易日」的家数判定当日是否高潮（避免未来函数：今天的家数收盘才知道）
function computeHotDates(klines) {
  const cnt = new Map();
  for (const rows of klines.values()) {
    for (let i = 1; i < rows.length; i++) {
      const prev = rows[i - 1];
      if (!(prev.close > 0 && rows[i].close > 0)) continue;
      if (((rows[i].close - prev.close) / prev.close) * 100 >= 9.5) cnt.set(rows[i].date, (cnt.get(rows[i].date) || 0) + 1);
    }
  }
  const dates = [...cnt.keys()].sort();
  const arr = dates.map((d) => cnt.get(d));
  const out = new Set();
  let threshold = null;
  for (let i = 1; i < dates.length; i++) {
    const win = [...arr.slice(Math.max(0, i - 60), i)].sort((a, b) => a - b);
    if (!win.length) continue;
    const th = win[Math.floor((win.length - 1) * 0.8)];
    if (arr[i - 1] >= th) out.add(dates[i]);
    if (dates[i] === bjDateStr()) threshold = th;
  }
  return { dates: out, threshold, count: cnt, tradeDates: dates };
}

// 大盘开盘绿盘（沪深300 开盘跌幅 ≥ 0.2%）→ 当日不开仓
// 同时计算沪深300 每日涨跌幅（前日跌停票准入校验用：前一日大盘跌幅须 ≤ -1%）
// 9:30 集合竞价结束即可判定，属事前信号，无未来函数
async function computeGreenDates() {
  const set = new Set();
  const chg = new Map();
  const today = bjDateStr();
  let todayOpenPct = null;
  try {
    const bars = await fetchKlineWithFallback('sh000300', 320);
    for (let i = 1; i < bars.length; i++) {
      const prevClose = bars[i - 1].close;
      if (!(prevClose > 0)) continue;
      if (isGreenOpen(bars[i].open, prevClose)) set.add(bars[i].date);
      if (bars[i].close > 0) chg.set(bars[i].date, ((bars[i].close - prevClose) / prevClose) * 100);
      if (bars[i].date === today && bars[i].open > 0) todayOpenPct = +(((bars[i].open - prevClose) / prevClose) * 100).toFixed(2);
    }
  } catch (e) { /* 历史K线失败时仍用实时行情补今日 */ }
  // 交易时段日K可能尚未包含今日 bar：用沪深300实时行情（开盘价 vs 昨收）直接判定今日是否绿盘/涨跌幅
  try {
    const q = (await fetchQuotes(['sh000300'])).get('sh000300');
    if (q && q.open > 0 && q.prevClose > 0) {
      if (isGreenOpen(q.open, q.prevClose)) set.add(today);
      else set.delete(today);
      if (q.price > 0) chg.set(today, ((q.price - q.prevClose) / q.prevClose) * 100);
      todayOpenPct = +(((q.open - q.prevClose) / q.prevClose) * 100).toFixed(2);
    }
  } catch (e) { /* 行情失败保留K线口径 */ }
  return { green: set, chg, todayOpenPct };
}

// 盘中（9:25 竞价后）用实时行情确认「今日大盘开盘绿盘」：每天成功判定一次；
// 之前仅靠历史日K，盘中常拿不到今日 bar，导致绿盘日先误买、收盘后才纠正为未成交
async function refreshTodayGreen() {
  const today = bjDateStr();
  if (sanyin.greenToday === today) return;
  const bj = new Date(Date.now() + 8 * 3600 * 1000);
  const d = bj.getUTCDay();
  const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes();
  if (d === 0 || d === 6 || mins < 9 * 60 + 25) return;
  try {
    const q = (await fetchQuotes(['sh000300'])).get('sh000300');
    if (!(q && q.open > 0 && q.prevClose > 0)) return; // 竞价开盘价尚未落地，下一轮再试
    if (isGreenOpen(q.open, q.prevClose)) sanyin.greenDates.add(today);
    else sanyin.greenDates.delete(today);
    sanyin.todayOpenPct = +(((q.open - q.prevClose) / q.prevClose) * 100).toFixed(2);
    sanyin.todayOpenDate = today;
    sanyin.greenToday = today;
  } catch (e) { /* 行情失败下一轮重试 */ }
}

// 刷新「大盘绿盘日集合 + 沪深300 每日涨跌幅」（前日跌停票准入校验依赖它，失败保留旧值）
async function refreshIndexDates() {
  try {
    const { green, chg, todayOpenPct } = await computeGreenDates();
    if (green.size) sanyin.greenDates = green;
    if (chg.size) sanyin.hs300Chg = chg;
    if (todayOpenPct != null) {
      sanyin.todayOpenPct = todayOpenPct;
      sanyin.todayOpenDate = bjDateStr();
    }
    sanyin.greenAt = Date.now();
  } catch (e) { /* 行情失败保留旧值 */ }
}

function refreshHotDates() {
  if (!sanyin.klines.size) return;
  const { dates, threshold, count, tradeDates } = computeHotDates(sanyin.klines);
  const today = bjDateStr();
  const i = tradeDates.indexOf(today);
  const prevDate = i > 0 ? tradeDates[i - 1] : null;
  sanyin.hotDates = dates;
  sanyin.hotToday = dates.has(today);
  sanyin.luCount = prevDate != null ? (count.get(prevDate) || 0) : null; // 昨日涨停家数（高潮判定依据）
  sanyin.luThreshold = threshold;
  // 大盘开盘绿盘集合 + 沪深300 涨跌幅（30 分钟刷新一次，异步不阻塞）
  if (Date.now() - (sanyin.greenAt || 0) > 30 * 60 * 1000) {
    sanyin.greenAt = Date.now();
    refreshIndexDates().catch(() => {});
  }
}

function buildSanyinSignal(code, name, r, rows) {
  const last = rows[rows.length - 1];
  const prev = rows[rows.length - 2];
  const q = sanyin.quotes.get(code); // 优先用行情源的价格/涨幅（与券商一致；K线仅作兜底）
  const sg = signalGrade(rows, rows.length - 1); // 最新一根K线的当日实体强度（14:45 后即尾盘决策口径）
  const px = q && q.price > 0 ? q.price : (last ? last.close : 0);
  const zonePx = r.zonePx != null ? r.zonePx : null;
  // 首次进入出手池的实际触发时刻（仅在交易时段记录；盘后重算/重启不写入，避免把提醒时间写成盘后）
  let actionAt = null;
  if (r.stage === 'action') {
    const aKey = `${code}|${r.actionDate || (last ? last.date : '')}`;
    if (!sanyin.actionAt.has(aKey)) {
      const bj = new Date(Date.now() + 8 * 3600 * 1000);
      const d = bj.getUTCDay();
      const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes();
      const inSession = d !== 0 && d !== 6 && mins >= 9 * 60 + 25 && mins <= 15 * 60 + 5;
      sanyin.actionAt.set(aKey, inSession ? new Date().toISOString() : '');
    }
    actionAt = sanyin.actionAt.get(aKey) || null;
  }
  return {
    grade: sg.grade, // strong=强信号（满仓）/ weak=弱信号（半仓）
    sigBody: sg.sigBody,
    sigVolX: sg.sigVolX,
    id: `sanyin-${code}`,
    strategyId: 'sanyin',
    strategyName: '涨停回调战法',
    stage: r.stage,
    baseStage: r.stage,
    stageLabel: r.stage === 'action' ? '出手' : '观察',
    code,
    name,
    sector: '主板',
    price: px,
    open: q && q.open > 0 ? q.open : (last ? last.open : null),
    changePct: q ? q.changePct : (prev && prev.close ? ((last.close - prev.close) / prev.close) * 100 : 0),
    score: r.score,
    reason: r.reason,
    tags: r.tags,
    isLimitUp: !!r.isLimitUp,
    isStrongRec: false, // 由 applyThemeTags 按「涨停大阳 + 热门主流题材」计算
    pendingConfirm: !!r.pendingConfirm,
    shadeCount: r.shadeCount || null,
    bigOpen: r.bigOpen,
    bigDate: r.bigDate,
    zonePx,                                          // 击球区上沿（买入触发价）
    zoneDistPct: r.zoneDistPct != null ? r.zoneDistPct : (zonePx && px > 0 ? +(((px - zonePx) / zonePx) * 100).toFixed(2) : null),
    zoneHit: !!r.zoneHit,
    dayRank: null,                                   // 今日击球区信号的实体强度排名（尾盘 14:45 定）
    dayTotal: null,
    dayPick: null,                                   // 是否在前 3 笔之内（可出手）
    actionDate: r.actionDate || null,
    actionAt,
    actionClose: r.actionClose != null ? r.actionClose : null,
    actionLow: r.actionLow != null ? r.actionLow : null,
    defense: r.defense,
    deepLine: r.deepLine != null ? r.deepLine : null,
    midpoint: r.midpoint,
    date: last ? last.date : null,
    scannedAt: new Date().toISOString()
  };
}

// 对 codes 拉腾讯批量行情，合并当日K线并更新池内信号价格（仅交易时段合并K线，价格随时更新）
async function sanyinMerge(codes) {
  if (!codes.length) return;
  const quotes = await fetchQuotes(codes, 60);
  const bj = new Date(Date.now() + 8 * 3600 * 1000);
  const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes();
  const canMerge = bj.getUTCDay() !== 0 && bj.getUTCDay() !== 6 && mins >= 570;
  const today = bjDateStr();
  for (const code of codes) {
    const q = quotes.get(code);
    if (!q) continue;
    sanyin.quotes.set(code, q); // 记录权威行情，供信号重建时取价
    const sig = sanyin.pool.get(code);
    if (sig) {
      sig.price = q.price;
      sig.changePct = q.changePct;
      // 破位出局（与假破位容忍口径对齐）：观察池=昨日收盘已破大阳线最低价且当前价仍破位（连续破位）；
      // 出手池=尾盘 14:45 后当前价仍在大阳线最低价下方（击球区失守，不再出手）；盘中瞬间跌破后收复则继续保留
      const krows = sanyin.klines.get(code);
      const lastRow = krows && krows.length ? krows[krows.length - 1] : null;
      const prevClose = !lastRow ? null
        : lastRow.date !== today ? lastRow.close
          : (krows.length >= 2 ? krows[krows.length - 2].close : null); // 末根为当日时取前一日收盘
      const brokenNow = sig.stage === 'action'
        ? (mins >= SANYIN_CONFIRM_MINS && q.price > 0 && q.price < sig.defense) // 击球区出手日：尾盘 14:45 仍在大阳线最低价下方 → 击球区失守
        : (q.price > 0 && sig.defense != null && prevClose != null && q.price < sig.defense && prevClose < sig.defense);
      if (sig.defense != null && brokenNow) {
        sanyin.pool.delete(code);
        sanyin.tracked.delete(code);
        continue;
      }
    }
    const rows = sanyin.klines.get(code);
    if (!rows || !rows.length) continue;
    if (!canMerge || !(q.open > 0 && q.price > 0 && q.volume > 0)) continue;
    const bar = {
      date: today,
      open: q.open,
      close: q.price,
      high: Math.max(q.high || q.price, q.open, q.price),
      low: Math.min(q.low || q.price, q.open, q.price),
      volume: q.volume
    };
    const last = rows[rows.length - 1];
    if (last && last.date === today) rows[rows.length - 1] = bar;
    else rows.push(bar);
  }
}

// 全市场当日K线合并：日K源（新浪）当日收盘后仍不返回「今天」这根柱，导致模拟交易回放永远缺当日，
// 这里用腾讯行情（今开/最高/最低/现价/成交量）把当日柱合并进全市场K线，使历史回放包含「今天」这笔。
// 仅在交易日 9:30 之后执行；盘中合并出的当日柱只用于展示，回放本身由 skipBuyDate/skipSellDate 跳过当日。
async function sanyinMergeAll() {
  if (!sanyin.codes.length) return 0;
  const bj = new Date(Date.now() + 8 * 3600 * 1000);
  const dow = bj.getUTCDay();
  const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes();
  if (dow === 0 || dow === 6 || mins < 9 * 60 + 30) return 0;
  const codes = sanyin.codes.map((c) => c.code).filter((c) => sanyin.klines.has(c));
  if (!codes.length) return 0;
  await sanyinMerge(codes);
  return codes.length;
}

// 集合竞价窗口（交易日 9:25–9:30）：竞价已结束、开盘价可读，用最新行情刷新观察/出手池
function inSanyinAuction(now = new Date()) {
  const bj = new Date(now.getTime() + 8 * 3600 * 1000);
  const day = bj.getUTCDay();
  if (day === 0 || day === 6) return false;
  const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes();
  return mins >= 9 * 60 + 25 && mins < 9 * 60 + 30;
}

// 9:25 集合竞价结果快照：把「昨晚买入挂单」（三阴观察池距击球区 ≤3%）按今日开盘价重新判定
//   cancel 开盘 < 防守价（大阳线最低价）→ 击球区失守，撤单不接
//   hit    防守价 ≤ 开盘 ≤ 击球区 → 开盘已击穿挂单买入价，条件单按开盘价成交
//   wait   开盘 > 击球区 → 挂单继续有效，等盘中回落
// 每日只记录一次；只在 9:25:45 之后、行情时间戳已更新到今日竞价后时采集（避免抓到盘前 0.00 开盘价）
const SANYIN_AUCTION_PAD = 3; // 与前端「挂单提醒」同一口径：距击球区 ≤3%
function captureSanyinAuction(now = new Date()) {
  const today = bjDateStr(now);
  if (state.sanyinAuction && state.sanyinAuction.date === today) return false;
  if (!inSanyinAuction(now)) return false;
  const bj = new Date(now.getTime() + 8 * 3600 * 1000);
  const secOfDay = bj.getUTCHours() * 3600 + bj.getUTCMinutes() * 60 + bj.getUTCSeconds();
  if (secOfDay < 9 * 3600 + 25 * 60 + 45) return false; // 竞价行情落地需要几秒，9:25:45 后再采集
  const compact = today.replace(/-/g, '');
  const items = [];
  for (const sig of sanyin.pool.values()) {
    if (sig.stage !== 'watch') continue;
    if (!(Number(sig.zonePx) > 0) || sig.zoneDistPct == null || sig.zoneDistPct < 0 || sig.zoneDistPct > SANYIN_AUCTION_PAD) continue;
    const q = sanyin.quotes.get(sig.code);
    if (!q) continue; // 无行情（停牌）
    const qt = String(q.ts || '');
    if (qt.slice(0, 8) !== compact || Number(qt.slice(8, 12)) < 925) continue; // 行情未刷新到今日竞价后 → 先跳过（下一轮再试）
    if (!(q.open > 0)) continue; // 无开盘价（停牌）
    const open = +Number(q.open).toFixed(2);
    const zonePx = +Number(sig.zonePx).toFixed(2);
    const defense = sig.defense != null ? +Number(sig.defense).toFixed(2) : 0;
    if (!(defense > 0)) continue;
    items.push({
      code: sig.code, name: sig.name, strategyId: sig.strategyId, strategyName: sig.strategyName,
      open, zonePx, defense, zoneDistPct: sig.zoneDistPct, bigDate: sig.bigDate || null,
      status: open < defense ? 'cancel' : open <= zonePx ? 'hit' : 'wait'
    });
  }
  if (!items.length) return false;
  items.sort((a, b) => a.zoneDistPct - b.zoneDistPct);
  const count = { cancel: 0, hit: 0, wait: 0 };
  for (const it of items) count[it.status]++;
  state.sanyinAuction = { date: today, at: new Date().toISOString(), items, count };
  saveSnapshot();
  return true;
}

// 全量扫描：对全部 K 线跑 sanpo，重建跟踪集合与池子
function scanSanyinAll() {
  const p = sanyinParams();
  const pool = new Map();
  const tracked = new Map();
  const stats = { scanned: 0, matched: 0, watch: 0, action: 0 };
  for (const [code, rows] of sanyin.klines) {
    if (!rows || rows.length < 6) continue;
    stats.scanned++;
    const bigDate = recentBigBar(rows, p);
    if (bigDate) tracked.set(code, bigDate);
    let r = null;
    try {
      r = sanpo(rows, p);
    } catch {
      r = null;
    }
    if (!r) continue;
    stats.matched++;
    stats[r.stage]++;
    pool.set(code, buildSanyinSignal(code, sanyinName(code), r, rows));
  }
  sanyin.pool = pool;
  sanyin.tracked = tracked;
  sanyin.stats = stats;
}

// 增量重算：仅重算 codes（池内/跟踪集合）并更新 pool/tracked
function scanSanyinCodes(codes) {
  const p = sanyinParams();
  const stats = { scanned: 0, matched: 0, watch: 0, action: 0 };
  for (const code of codes) {
    const rows = sanyin.klines.get(code);
    if (!rows || rows.length < 6) {
      sanyin.pool.delete(code);
      sanyin.tracked.delete(code);
      continue;
    }
    stats.scanned++;
    const bigDate = recentBigBar(rows, p);
    if (bigDate) sanyin.tracked.set(code, bigDate);
    else sanyin.tracked.delete(code);
    let r = null;
    try {
      r = sanpo(rows, p);
    } catch {
      r = null;
    }
    if (!r) {
      sanyin.pool.delete(code);
      continue;
    }
    stats.matched++;
    stats[r.stage]++;
    sanyin.pool.set(code, buildSanyinSignal(code, sanyinName(code), r, rows));
  }
  // 合并统计：scanned 保持全市场口径，watch/action 用当前池子
  sanyin.stats = {
    scanned: sanyin.klines.size,
    matched: sanyin.pool.size,
    watch: [...sanyin.pool.values()].filter((x) => x.stage === 'watch').length,
    action: [...sanyin.pool.values()].filter((x) => x.stage === 'action').length
  };
  void stats;
}

// 当前持仓代码（各时间档账户的 holdings 并集），盘中增量计算/行情合并时一并纳入
function holdingCodes() {
  const codes = new Set();
  const accs = (state.trades && state.trades.accountsByRange) || {};
  for (const list of Object.values(accs)) {
    for (const a of list || []) {
      for (const h of a.holdings || []) if (h && h.code) codes.add(h.code);
    }
  }
  return [...codes];
}

// 持仓动态止盈线增量计算：与 trade.js checkExitDay 同口径（理论浮盈只取买入后已收盘K线、不含最新一根），
// 用最新 K 线刷新各账户当前持仓的 peakPct / trailLine / 现价 / 浮动盈亏，不重放全量历史交易
function refreshHoldingsTrail() {
  const t = state.trades;
  if (!t || !t.accountsByRange) return;
  const today = bjDateStr();
  let changed = false;
  for (const list of Object.values(t.accountsByRange)) {
    for (const a of list || []) {
      const hs = a.holdings || [];
      if (!hs.length) continue;
      for (const h of hs) {
        const rows = sanyin.klines.get(h.code);
        if (!rows || !rows.length) continue;
        let histHigh = null;
        for (let u = 0; u < rows.length - 1; u++) {
          const r = rows[u];
          if (!r || r.date <= h.buyDate) continue;
          if (r.close > h.buyPrice && (histHigh == null || r.high > histHigh)) histHigh = r.high;
        }
        const hiChg = histHigh != null ? ((histHigh - h.buyPrice) / h.buyPrice) * 100 : 0;
        const peakPct = +Math.max(Number(h.peakPct) || 0, hiChg).toFixed(2);
        let trailLine = h.trailLine != null && h.trailLine > 0 ? Number(h.trailLine) : null;
        if (peakPct > 0 && peakPct >= (TRADE_RULES.trailMinPct || 0)) {
          trailLine = +(h.buyPrice * (1 + (peakPct / 100) * trailPctFor(peakPct, TRADE_RULES))).toFixed(2);
        }
        const last = rows[rows.length - 1];
        const marketPrice = +Number(last ? last.close : h.marketPrice).toFixed(2);
        const pnl = +(h.shares * (marketPrice - h.buyPrice)).toFixed(2);
        const pnlPct = +(((marketPrice - h.buyPrice) / h.buyPrice) * 100).toFixed(2);
        if (h.peakPct !== peakPct || h.trailLine !== trailLine || h.marketPrice !== marketPrice || h.pnl !== pnl || h.pnlPct !== pnlPct) {
          h.peakPct = peakPct;
          h.trailLine = trailLine;
          h.marketPrice = marketPrice;
          h.marketValue = +(h.shares * marketPrice).toFixed(2);
          h.pnl = pnl;
          h.pnlPct = pnlPct;
          changed = true;
        }
      }
      const marketValue = +hs.reduce((s, x) => s + (Number(x.marketValue) || 0), 0).toFixed(2);
      const unrealizedPnl = +hs.reduce((s, x) => s + (Number(x.pnl) || 0), 0).toFixed(2);
      const equity = +(Number(a.cash || 0) + marketValue).toFixed(2);
      const pnl = +(equity - Number(a.initial || 0)).toFixed(2);
      const returnPct = a.initial > 0 ? +(((equity - a.initial) / a.initial) * 100).toFixed(2) : 0;
      if (a.marketValue !== marketValue || a.unrealizedPnl !== unrealizedPnl || a.equity !== equity || a.pnl !== pnl || a.returnPct !== returnPct) {
        a.marketValue = marketValue;
        a.unrealizedPnl = unrealizedPnl;
        a.equity = equity;
        a.pnl = pnl;
        a.returnPct = returnPct;
        a.invested = +(equity > 0 ? (marketValue / equity) * 100 : 0).toFixed(1);
        a.lastDate = today;
        changed = true;
      }
    }
  }
  if (changed) {
    t.generatedAt = new Date().toISOString();
    saveSnapshot();
  }
}

// 出手池成交状态标注（与模拟交易联动）：
//   成交事实源 = 模拟账户 accountsByRange.all 的真实持仓/成交（holdings + trades），
//   未成交原因 = 账户 skipLog（仓位已满/资金不足/同股已持仓）→ 大盘绿盘 → 每日名额（与 applyDailyLimit 同源）
function annotateExecStatus() {
  const t = state.trades;
  const sigs = state.signals || [];
  if (!t) return;
  const accounts = t.accounts || ((t.accountsByRange && t.accountsByRange.all) || []);
  // 判定日＝最新交易日（盘中=今天；盘后/周末最新K线日期可能早于自然日，避免周末把周五信号误判为未成交）
  let day = bjDateStr();
  let latest = '';
  for (const a of accounts) {
    if (a.lastDate && a.lastDate <= day && a.lastDate > latest) latest = a.lastDate;
  }
  if (latest) day = latest;
  const norm = (c) => String(c || '').toLowerCase().replace(/[^0-9]/g, '');
  const bought = new Map();
  const held = new Map();
  const skipped = new Map();
  for (const a of accounts) {
    const sid = a.id || 'sanyin';
    for (const h of a.holdings || []) {
      held.set(`${sid}|${norm(h.code)}`, h);
      if (h.buyDate === day) bought.set(`${sid}|${norm(h.code)}`, h);
    }
    for (const tr of a.trades || []) {
      if (tr.buyDate === day) bought.set(`${sid}|${norm(tr.code)}`, tr);
    }
    for (const s of a.skipLog || []) {
      if (s.date === day) skipped.set(`${sid}|${norm(s.code)}`, s.reason || '仓位/资金约束');
    }
  }
  for (const x of sigs) {
    if (x.stage !== 'action') {
      x.execState = null;
      x.execReason = null;
      continue;
    }
    const sid = x.strategyId || 'sanyin';
    const key = `${sid}|${norm(x.code)}`;
    const hit = bought.get(key);
    if (hit) {
      x.execState = 'bought';
      x.execReason = null;
      x.execPrice = hit.buyPrice != null ? Number(hit.buyPrice) : null;
      x.execMode = hit.buyMode || null;
      x.execShares = hit.shares != null ? Number(hit.shares) : null;
      x.execCost = hit.cost != null ? Number(hit.cost) : null;
      x.execDate = hit.buyDate || day;
      x.poolState = 'action';
      continue;
    }
    x.execState = 'unfilled';
    x.execPrice = null;
    x.execShares = null;
    x.execCost = null;
    x.execDate = null;
    let reason = '';
    if (skipped.has(key)) {
      reason = skipped.get(key);
    } else if (held.has(key)) {
      const h = held.get(key);
      reason = `同一股票已持仓中（${h.buyDate || '--'} 已买入）`;
    } else {
      const lm = dayLimitInfo[sid];
      const info = lm ? lm.get(`${x.date}|${x.code}`) : null;
      const rank = x.dayRank != null ? x.dayRank : (info ? info.rank : null);
      const total = x.dayTotal != null ? x.dayTotal : (info ? info.total : null);
      const limit = info ? info.limit : (sid === 'sanyin' ? SANYIN_DAY_LIMIT : sid === 'dragonweak' ? 3 : null);
      const blocked = !!(info && info.blocked) || x.dayBlocked === true;
      if (sid === 'sanyin' && sanyin.greenDates && sanyin.greenDates.has(day)) {
        reason = '大盘开盘绿盘 · 今日不开仓';
      } else if (sid === 'sanyin' && blocked) {
        reason = `信号数超阈（当日 ${total || (x.dayTotal || '>')} 只 > ${SANYIN_SIGNAL_LIMIT}）· 情绪过热今日不开仓`;
      } else if (rank != null && limit != null && rank > limit) {
        reason = `名额已满（每日 ${limit} 笔，第 ${rank}/${total || rank}）`;
      } else if (sid === 'sanyin' && x.dayPick === false) {
        reason = x.dayTotal ? `名额已满（每日 ${SANYIN_DAY_LIMIT} 笔，第 ${x.dayRank}/${x.dayTotal}）` : `名额已满（每日 ${SANYIN_DAY_LIMIT} 笔）`;
      } else if (sid === 'dragonweak') {
        reason = '名额已满（每日 3 笔）或仓位约束';
      } else {
        reason = '未成交（仓位/资金约束）';
      }
    }
    x.execReason = reason;
    x.poolState = /名额|信号数超阈/.test(reason) ? 'wait' : 'posFull';
  }
}

// 输出到 state 的交易记录：去掉内部索引与K线引用（保留 trailLine 供前端画动态止盈线）
function stripTradeInternal(t) {
  const { buyIdx, sellIdx, _rows, ...rest } = t;
  void buyIdx; void sellIdx; void _rows;
  return rest;
}

// 模拟账户：10 万本金 / 最多同时持 10 只 / 强信号单只 ≤ 权益 10%、弱信号减半（见 trade.js signalGrade），复利滚动
// 起始时间不固定，随页面时间档回推（近一月 = 上月同日，依次类推；全部 = 不限）
const ACCOUNT_CFG = { initial: 100000, maxPos: 10, posPct: 0.1, startDate: '2026-01-01' };
const ACCOUNT_RANGES = [
  { key: '1w', days: 7 },
  { key: '1m', months: 1 },
  { key: '1y', months: 12 },
  { key: 'all', months: 0 }
];

// 回推 N 个自然日
function minusDays(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

// 回推 N 个自然月（保留日，月末不足取月末）
function minusMonths(dateStr, months) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const total = y * 12 + (m - 1) - months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12 + 12) % 12;
  const dim = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(Math.min(d, dim)).padStart(2, '0')}`;
}

function publishSanyin() {
  // 短线抓妖：当日出现「启动涨停」→ 今日出手（尾盘 14:45 确认封板后按收盘价买入，仅当日有效）
  // 盘中回放口径：日K的卖出条件以「收盘价」确认（冲高回落/线下收阴/时间止损），
  // 唯一例外是破位止损的深跌分支（C1，默认跌破防守线超 7%）按盘中触发成交；
  // 若用未收盘的当日K线提前判定，价格来回波动会让同一标的「已平仓↔持仓」反复翻转，
  // 故盘中一律跳过「当天」的卖出判定，收盘后K线定型再确认（skipSellDate 由 checkExitDay 识别）
  const REPLAY_RULES = { ...TRADE_RULES, skipSellDate: marketPhase().open ? bjDateStr() : null, skipBuyDate: marketPhase().open ? bjDateStr() : null };
  const yp = yaoguParams();
  const yaoguSignals = [];
  for (const [code, rows] of sanyin.klines.entries()) {
    const sig = scanYaogu(rows, yp);
    if (!sig) continue;
    yaoguSignals.push({
      id: `yaogu-${code}`,
      strategyId: 'yaogu',
      strategyName: '短线抓妖',
      stage: 'action',
      baseStage: 'action',
      stageLabel: '出手',
      code,
      name: sanyinName(code),
      sector: '主板',
      price: sig.buyPrice,
      changePct: sig.dayPct,
      score: sig.score,
      reason: sig.reason,
      tags: sig.tags,
      isLimitUp: true,
      isStrongRec: false,
      pendingConfirm: false,
      defense: sig.defense,
      bigDate: sig.bigDate,
      date: rows[rows.length - 1].date,
      scannedAt: new Date().toISOString()
    });
  }
  const poolList = [...sanyin.pool.values()];
  // 出手池 = 当日达标信号（全部展示）；名额排序稍后与模拟交易层 applyDailyLimit 统一回填
  const actions = poolList.filter((x) => x.stage === 'action');
  const sorted = [
    ...actions,
    ...poolList.filter((x) => x.stage !== 'action').sort((a, b) => b.score - a.score)
  ];
  state.signals = [
    ...state.signals.filter((x) => x.strategyId !== 'sanyin' && x.strategyId !== 'yaogu'),
    ...sorted,
    ...yaoguSignals
  ];
  applyThemeTags();
  state.signals = sortSignals(state.signals);
  const st = (state.strategies || []).find((s) => s.id === 'sanyin');
  let posCount = null;
  if (st) {
    // 综合胜率：全市场历史出手事件回放（胜=收盘涨过出手日收盘；负=跌破出手阳线最低；pending=跟踪中）
    const p = sanyinParams();
    const wr = { events: 0, win: 0, loss: 0, pending: 0 };
    const sanyinTrades = [];
    let skippedHigh = 0;
    for (const [code, rows] of sanyin.klines.entries()) {
      const r = backtestWinrate(rows, p);
      wr.events += r.events; wr.win += r.win; wr.loss += r.loss; wr.pending += r.pending;
      // 模拟交易：每个击球区出手事件按条件止盈止损规则回放（每笔固定 1 万元）
      // 方案3：涨停回调战法单独用 trailMinPct=2 启动移动止盈（其他战法沿用 TRADE_RULES 默认值）
      const sanyinRules = { ...REPLAY_RULES, trailMinPct: SANYIN_TRAIL_MIN_PCT };
      const sim = simulateTrades(rows, p, sanyinRules, { code, name: sanyinName(code), strategyId: 'sanyin', strategyName: '涨停回调战法' });
      for (const x of sim.trades) x._rows = rows;
      sanyinTrades.push(...sim.trades);
      skippedHigh += sim.skippedHigh;
    }
    // 每日名额 SANYIN_DAY_LIMIT 笔 + 信号数阈值 SANYIN_SIGNAL_LIMIT：与模拟交易层共用同一名额排序
    const dayLimit = applyDailyLimit(sanyinTrades, SANYIN_DAY_LIMIT, SANYIN_SIGNAL_LIMIT);
    const allTrades = [...dayLimit.kept];
    dayLimitInfo = { sanyin: new Map() };
    const sanyinRankMap = new Map();
    for (const tr of [...dayLimit.kept, ...dayLimit.dropped]) {
      const k = `${tr.buyDate}|${tr.code}`;
      sanyinRankMap.set(k, { rank: tr.dayRank, total: tr.daySignalCount, blocked: !!tr.dayBlocked, pick: !tr.dayBlocked && tr.dayRank <= SANYIN_DAY_LIMIT });
      dayLimitInfo.sanyin.set(k, { rank: tr.dayRank, total: tr.daySignalCount, blocked: !!tr.dayBlocked, limit: SANYIN_DAY_LIMIT });
    }
    for (const x of actions) {
      const hit = sanyinRankMap.get(`${x.date}|${x.code}`);
      x.dayRank = hit ? hit.rank : null;
      x.dayTotal = hit ? hit.total : actions.length;
      x.dayPick = hit ? hit.pick : null;
      if (hit && hit.blocked) x.dayBlocked = true;
      x.poolState = hit && hit.pick ? 'action' : hit ? 'wait' : 'action';
    }
    actions.sort((a, b) => (a.dayRank || 999) - (b.dayRank || 999) || b.score - a.score);

    // ===== 其他战法：同一套条件止盈止损回放（每笔同样固定 1 万元）=====
    const paramsOf = (id) => ((state.strategies || []).find((s) => s.id === id) || {}).params || {};
    const engineDefs = [
      { id: 'nshape', name: 'N 字形战法', run: (rows) => nshape(rows, paramsOf('nshape')) },
      { id: 'limitdown', name: '连续跌停战法', run: (rows) => limitdown(rows, paramsOf('limitdown')), exitFn: exitNextDay }
    ];
    const nameMap = new Map();
    for (const x of (state.dragonPool && state.dragonPool.items) || []) nameMap.set(x.code, x.name);
    for (const [code, rows] of sanyin.klines.entries()) {
      const name = nameMap.get(code) || sanyinName(code);
      for (const def of engineDefs) {
        const s2 = simulateByEngine(rows, REPLAY_RULES, { code, name, strategyId: def.id, strategyName: def.name }, (rr, i) => {
          const sig = def.run(rr.slice(0, i + 1));
          if (!sig || sig.stage !== 'action') return null;
          return {
            reason: `${def.name}：${(sig.reason || []).join('；')} → 当日收盘价买入`,
            defend: sig.defense != null ? sig.defense : rr[i].low,
            buyMode: 'close'
          };
        }, null, def.exitFn);
        for (const x of s2.trades) x._rows = rows;
        allTrades.push(...s2.trades);
        skippedHigh += s2.skippedHigh;
      }
    }
    // 龙头弱转强：近 20 日最高连板 ≥ boardMin，且当时接近全市场最高标（差 ≤1 板）
    //   → 连续 downDays 日收盘下跌 → 当日收阳 + 站上 5 日线 + 高于昨收（收盘价买入，防守＝走弱段最低价）
    // 回测（3053 只主板 / 1.6 年）：≥3 板胜率 62.5%、平均 +3.2%；早盘高开口径为负收益，已废弃
    const dwp = ((state.strategies || []).find((s) => s.id === 'dragonweak') || {}).params || {};
    const boardMin = Number(dwp.boardMin) || 3;
    const gapMin = dwp.gapMin != null ? Number(dwp.gapMin) : 0.5;
    const dipTol = dwp.dipTol != null ? Number(dwp.dipTol) : 3;
    const maxBreakDays = Number(dwp.maxBreakDays) || 6;
    const DW_B = 20;
    const dwPct = (a, b) => (b ? ((a - b) / b) * 100 : 0);
    const dwIsLU = (rr, k) => k > 0 && dwPct(rr[k].close, rr[k - 1].close) >= 9.5 && rr[k].close >= rr[k].high * 0.995;
    // 全市场每日最高连板（判断「曾经是最高标」）+ 每股连板序列
    const gMaxBoard = new Map();
    const boardsByCode = new Map();
    for (const [code, rows] of sanyin.klines.entries()) {
      const arr = new Array(rows.length);
      let b = 0;
      for (let i = 0; i < rows.length; i++) {
        const isL = dwIsLU(rows, i);
        b = isL ? b + 1 : 0;
        arr[i] = b;
        if (b > (gMaxBoard.get(rows[i].date) || 0)) gMaxBoard.set(rows[i].date, b);
      }
      boardsByCode.set(code, arr);
    }
    const dwMa5 = (rr, i) => {
      if (i < 4) return null;
      let s = 0;
      for (let k = i - 4; k <= i; k++) s += rr[k].close;
      return s / 5;
    };
    // 每日全市场统计（冰点判定：普跌日/跌停潮不出手）
    const dayStats = new Map();
    for (const [, rows] of sanyin.klines.entries()) {
      for (let i = 1; i < rows.length; i++) {
        const prev = rows[i - 1];
        if (!prev || !(prev.close > 0)) continue;
        const d = rows[i].date;
        let st = dayStats.get(d);
        if (!st) { st = { up: 0, down: 0, flat: 0, dt: 0, zt: 0 }; dayStats.set(d, st); }
        const chg = dwPct(rows[i].close, prev.close);
        if (chg > 0) st.up++; else if (chg < 0) st.down++; else st.flat++;
        if (chg <= -9.5) st.dt++;
        if (dwIsLU(rows, i)) st.zt++;
      }
    }
    const dwIsIce = (date) => {
      const s = dayStats.get(date);
      if (!s) return false;
      const total = s.up + s.down + s.flat;
      if (total && s.down / total >= 0.7) return true;
      return s.dt >= 50 && s.zt < 55;
    };
    const dwA = [];
    const dwB = [];
    for (const [code, rows] of sanyin.klines.entries()) {
      const boards = boardsByCode.get(code);
      if (!boards || rows.length < 8) continue;
      const name = nameMap.get(code) || sanyinName(code);
      // ===== A 轨：断板 → 首阴（非跌停）→ 次日高开 ≥0.5% 且不破开盘价 -3% → 开盘价买入 =====
      const s3 = simulateByEngine(rows, REPLAY_RULES, { code, name, strategyId: 'dragonweak', strategyName: '龙头弱转强' }, (rr, i) => {
        if (i < 6) return null;
        let lastLU = -1;
        for (let k = i - 1; k > 0; k--) { if (dwIsLU(rr, k)) { lastLU = k; break; } }
        if (lastLU < 0) return null;
        let bb = 0;
        for (let k = lastLU; k > 0; k--) { if (dwIsLU(rr, k)) bb += 1; else break; }
        if (bb < boardMin) return null;
        if (i - 1 - lastLU > maxBreakDays) return null;
        const gBoard = gMaxBoard.get(rr[lastLU].date) || bb;
        if (bb < gBoard - 1) return null;
        let yin = -1;
        for (let k = lastLU + 1; k < i; k++) {
          if (dwPct(rr[k].close, rr[k - 1].close) <= -9.5) return null;
          if (rr[k].close < rr[k].open) { yin = k; break; }
        }
        if (yin < 0 || yin !== i - 1) return null;
        const gap = dwPct(rr[i].open, rr[i - 1].close);
        if (gap < gapMin) return null;
        if (rr[i].low < rr[i].open * (1 - dipTol / 100)) return null;
        const yinLow = +rr[yin].low.toFixed(2);
        return {
          reason: `龙头弱转强·A轨（断板首阴）：${bb} 连板高标（${rr[lastLU].date} 断板，当时全市场最高 ${gBoard} 板），${rr[yin].date} 首阴（非跌停），${rr[i].date} 高开 +${gap.toFixed(2)}%（开 ${rr[i].open.toFixed(2)} / 昨收 ${rr[i - 1].close.toFixed(2)}）且未破开盘价 -${dipTol}% → 开盘价买入，防守首阴最低 ${yinLow}`,
          defend: yinLow,
          actionLow: yinLow,
          buyMode: 'open'
        };
      }, (rr, i) => rr[i].open);
      for (const x of s3.trades) { x._rows = rows; x.dwSrc = 'A'; }
      dwA.push(...s3.trades);
      skippedHigh += s3.skippedHigh;
      // ===== B 轨：连跌 3 天 → 收阳站上 5 日线 + 回调 ≥5% → 收盘价买入 =====
      const s4 = simulateByEngine(rows, REPLAY_RULES, { code, name, strategyId: 'dragonweak', strategyName: '龙头弱转强' }, (rr, i) => {
        if (i < 22) return null;
        let peakB = 0;
        let peakDate = null;
        for (let k = i - 20; k < i; k++) { if (boards[k] > peakB) { peakB = boards[k]; peakDate = rr[k].date; } }
        if (peakB < boardMin) return null;
        if ((gMaxBoard.get(peakDate) || 0) > peakB + 1) return null;
        let ds = 0;
        for (let k = i - 1; k > 0; k--) { if (rr[k].close < rr[k - 1].close) ds++; else break; }
        if (ds < 3) return null;
        const r = rr[i];
        const pv = rr[i - 1].close;
        const m5 = dwMa5(rr, i);
        if (!(r.close > r.open && r.close > pv && m5 != null && r.close >= m5)) return null;
        if (dwPct(r.close, pv) >= 9.5 && r.close >= r.high * 0.995) return null;
        const wHigh = rr[i - ds - 1] ? rr[i - ds - 1].close : null;
        if (!wHigh || (1 - r.close / wHigh) * 100 < 5) return null;
        let low = r.low;
        for (let k = Math.max(0, i - ds); k <= i; k++) low = Math.min(low, rr[k].low);
        return {
          reason: `龙头弱转强·B轨（连跌后转强）：近 20 日最高 ${peakB} 连板，连续 ${ds} 日下跌后 ${r.date} 收阳 ${r.close.toFixed(2)} 站上 5 日线 ${m5.toFixed(2)}（昨收 ${pv.toFixed(2)}）→ 收盘价买入，防守走弱段最低 ${low.toFixed(2)}`,
          defend: low,
          actionLow: low,
          buyMode: 'close'
        };
      }, (rr, i) => rr[i].close);
      for (const x of s4.trades) { x._rows = rows; x.dwSrc = 'B'; }
      dwB.push(...s4.trades);
      skippedHigh += s4.skippedHigh;
    }
    // 双轨合并：同一只票持仓期间只保留先触发的那笔；剔除冰点日（普跌/跌停潮）信号
    const dwMerged = [];
    {
      const until = new Map();
      const sorted = [...dwA, ...dwB]
        .filter((t) => !dwIsIce(t.buyDate))
        .sort((a, b) => (a.buyDate < b.buyDate ? -1 : a.buyDate > b.buyDate ? 1 : 0));
      for (const t of sorted) {
        const s = until.get(t.code);
        if (s && t.buyDate <= s) continue;
        dwMerged.push(t);
        until.set(t.code, t.sellDate || '9999-12-31');
      }
    }
    // 每日最多 3 笔（回测口径；超出部分按生成顺序放弃）
    const dwLimitRes = applyDailyLimit(dwMerged, 3);
    dayLimitInfo.dragonweak = new Map();
    for (const tr of dwMerged) {
      dayLimitInfo.dragonweak.set(`${tr.buyDate}|${tr.code}`, { rank: tr.dayRank, total: tr.daySignalCount, limit: 3 });
    }
    for (const x of dwLimitRes.kept) allTrades.push(x);
    // ===== 短线抓妖：底部倍量首板 → 浅回调不破首板最低价 → 启动涨停（收盘突破回调高点）买入 =====
    // 卖出＝破首板兜底 + 越涨越紧移动止盈（与三阴同一档位口径）；本战法独立成户，最多同时持 3 只
    const yaoguTrades = [];
    for (const [code, rows] of sanyin.klines.entries()) {
      const name = nameMap.get(code) || sanyinName(code);
      const sim = simulateYaogu(rows, yp, { code, name, strategyId: 'yaogu', strategyName: '短线抓妖' }, REPLAY_RULES);
      for (const x of sim.trades) x._rows = rows;
      yaoguTrades.push(...sim.trades);
      skippedHigh += sim.skippedHigh;
    }
    allTrades.push(...yaoguTrades);
    const total = wr.win + wr.loss;
    st.stats = {
      events: wr.events,
      win: wr.win,
      loss: wr.loss,
      pending: wr.pending,
      total,
      rate: total > 0 ? Math.round((wr.win / total) * 1000) / 10 : null
    };
    st.scanned = sanyin.stats.scanned;
    st.matched = sanyin.stats.matched;
    st.watch = sanyin.stats.watch;
    st.action = sanyin.stats.action;
    st.updatedAt = new Date().toISOString();
    // 短线抓妖战法状态：扫描/出手数量 + 已平仓口径的综合胜率（与账户明细同源）
    const ygst = (state.strategies || []).find((s) => s.id === 'yaogu');
    if (ygst) {
      const ys = summarize(yaoguTrades);
      ygst.scanned = sanyin.klines.size;
      ygst.matched = yaoguSignals.length;
      ygst.watch = 0;
      ygst.action = yaoguSignals.length;
      ygst.stats = { events: ys.count, win: ys.win, loss: ys.loss, pending: ys.open, total: ys.closed, rate: ys.winRate };
      ygst.updatedAt = new Date().toISOString();
    }
    // ===== 各战法独立模拟账户（复利）：每个时间档各回放一套，起始日随档位回推 =====
    const accountDefs = [
      { id: 'sanyin', name: '涨停回调战法' },
      { id: 'nshape', name: 'N 字形战法' },
      { id: 'limitdown', name: '连续跌停战法' },
      { id: 'dragonweak', name: '龙头弱转强', cfg: { maxPos: 2, posPct: 0.5 } }, // 回测最优：最多持 2 只、单只 50%
      { id: 'yaogu', name: '短线抓妖', cfg: { maxPos: 3, posPct: 1 / 3 } } // 最多同时持 3 只、单只 ≤ 权益 1/3
    ];
    const today = bjDateStr();
    const accountsByRange = {};
    for (const rg of ACCOUNT_RANGES) {
      const startDate = rg.days ? minusDays(today, rg.days) : (rg.months ? minusMonths(today, rg.months) : '2000-01-01');
      accountsByRange[rg.key] = accountDefs.map((d) => {
        const acc = simulateAccount(allTrades.filter((x) => (x.strategyId || 'sanyin') === d.id), { ...ACCOUNT_CFG, ...(d.cfg || {}), startDate });
        // 明细返回该账户全部平仓记录（不再截断，前端「已平仓交易明细」展示全量）
        return { id: d.id, name: d.name, ...acc };
      });
    }
    // 账户当前持仓数（仅供展示；出手池成交/未成交状态统一由 annotateExecStatus 按真实持仓与 skipLog 判定）
    const sanyinAcc = (accountsByRange.all || []).find((a) => a.id === 'sanyin') || {};
    posCount = Number(sanyinAcc.open) || 0;
    state.trades = {
      capital: ACCOUNT_CFG.initial,
      account: { initial: ACCOUNT_CFG.initial, maxPos: ACCOUNT_CFG.maxPos, posPct: +(ACCOUNT_CFG.posPct * 100).toFixed(1), ranges: ACCOUNT_RANGES.map((r) => r.key), today },
      accountsByRange,
      accounts: accountsByRange.all,
      rules: TRADE_RULES,
      exitText: EXIT_TEXT,
      strategies: STRATEGY_DEFS
        .filter((d) => ['sanyin', 'nshape', 'limitdown', 'dragonweak', 'yaogu'].includes(d.id))
        .map((d) => ({ id: d.id, name: d.name })),
      skippedHigh,
      dayLimit: {
        perDay: SANYIN_DAY_LIMIT,
        signalLimit: SANYIN_SIGNAL_LIMIT,
        trailMinPct: SANYIN_TRAIL_MIN_PCT,
        signals: sanyinTrades.length,
        picked: dayLimit.kept.length,
        dropped: dayLimit.dropped.length,
        blockedDays: dayLimit.blockedDays.length
      },
      closed: allTrades.filter((t) => t.status === 'closed')
        .sort((a, b) => (a.sellDate < b.sellDate ? 1 : -1))
        .map(stripTradeInternal),
      open: allTrades.filter((t) => t.status === 'open').map(stripTradeInternal),
      stats: summarize(allTrades),
      generatedAt: new Date().toISOString()
    };
    annotateExecStatus();
  }
  state.sanyinScan = {
    loadedAt: sanyin.loadedAt ? new Date(sanyin.loadedAt).toISOString() : null,
    universe: sanyin.codes.length,
    klines: sanyin.klines.size,
    tracked: sanyin.tracked.size,
    lastWatchAt: sanyin.lastWatchAt ? new Date(sanyin.lastWatchAt).toISOString() : null,
    error: sanyin.lastError
  };
  // 今日达标清单：全部达标信号（含已买入 / 未成交原因），名额与模拟交易同源
  const bjNow = new Date(Date.now() + 8 * 3600 * 1000);
  const boughtActions = actions.filter((x) => x.execState === 'bought');
  const unfilledActions = actions.filter((x) => x.execState === 'unfilled');
  state.sanyinDayLimit = {
    date: bjDateStr(),
    confirmAt: '14:45',
    confirmed: bjNow.getUTCHours() * 60 + bjNow.getUTCMinutes() >= SANYIN_CONFIRM_MINS,
    perDay: SANYIN_DAY_LIMIT,
    signalLimit: SANYIN_SIGNAL_LIMIT,
    signalBlocked: actions.length > SANYIN_SIGNAL_LIMIT,
    total: actions.length,
    actionCount: boughtActions.length,
    boughtCount: boughtActions.length,
    unfilledCount: unfilledActions.length,
    waitingCount: unfilledActions.filter((x) => /名额|信号数超阈/.test(x.execReason || '')).length,
    posFullCount: unfilledActions.filter((x) => !/名额|信号数超阈/.test(x.execReason || '')).length,
    posCount: typeof posCount === 'number' ? posCount : null,
    posLimit: ACCOUNT_CFG.maxPos,
    greenDay: sanyin.greenDates.has(bjDateStr()), // 大盘开盘绿盘 → 今日不开仓
    greenOpenPct: sanyin.todayOpenDate === bjDateStr() ? sanyin.todayOpenPct : null, // 今日沪深300 开盘涨跌幅（%）
    greenThresholdPct: GREEN_OPEN_DROP_PCT,
    picks: actions.map((x) => ({
      code: x.code, name: x.name, price: x.price, sigBody: x.sigBody, zonePx: x.zonePx, defense: x.defense, grade: x.grade,
      dayRank: x.dayRank, execState: x.execState, execReason: x.execReason, execPrice: x.execPrice, execMode: x.execMode || null, poolState: x.poolState
    }))
  };
  syncStrategyCounts();
  saveSnapshot();
}

// 全量重载：代码列表 + 全市场 K 线（后台，首次约数分钟）
async function sanyinLoad() {
  if (sanyin.loading) return;
  sanyin.loading = true;
  try {
    const codes = await mainBoardCodes();
    if (!codes.length) throw new Error('主板代码列表为空');
    sanyin.codes = codes;
    sanyin.klines = await ensureKlines(codes.map((c) => c.code));
    if (!sanyin.klines.size) throw new Error('全市场K线加载为空');
    await sanyinMergeAll().catch(() => {}); // 合并「今天」这根柱（日K源不含当日），回放才能纳入当日
    await refreshIndexDates(); // 沪深300 绿盘日 + 每日涨跌幅（前日跌停票准入校验，须在扫描前就绪）
    refreshHotDates(); // 情绪高潮期（不买）日期集合，依赖全市场日K
    scanSanyinAll();
    // 用权威行情校准池内/跟踪集合的价格与涨幅（避免新浪不复权K线在除权日产生偏差）
    const quoted = [...new Set([...sanyin.tracked.keys(), ...sanyin.pool.keys()])];
    if (quoted.length) {
      try {
        await sanyinMerge(quoted);
        scanSanyinCodes(quoted);
      } catch { /* 行情失败时保留K线兜底口径 */ }
    }
    sanyin.loaded = true;
    sanyin.loadedAt = Date.now();
    sanyin.lastFullAt = Date.now();
    sanyin.lastWatchAt = Date.now();
    sanyin.lastError = null;
    // 全市场主板日 K 就绪后立即补充龙头池中的翻倍股（不必等下一轮全量刷新）
    if (state.dragonPool) state.dragonPool = supplementDragonDoublers(state.dragonPool, sanyin.klines, sanyinName);
    publishSanyin();
  } catch (err) {
    sanyin.lastError = err.message;
  } finally {
    sanyin.loading = false;
  }
}

// 观察/出手池：盘中每 5 分钟，跟踪集合 + 池内股票行情合并重算
async function sanyinWatchTick() {
  if (sanyin.watching) return; // 9:25 竞价窗口 15 秒加密刷新与常规 1 分钟调度可能重叠，避免并发
  sanyin.lastWatchMinute = Math.floor(Date.now() / 60000);
  // 持仓代码一并纳入盘中行情合并与增量计算（此前只合并跟踪/池内股票，其他战法持仓的止盈线与浮盈盘中不更新）
  const codes = [...new Set([...sanyin.tracked.keys(), ...sanyin.pool.keys(), ...holdingCodes()])];
  if (!codes.length) return;
  sanyin.watching = true;
  try {
    await sanyinMerge(codes);
    await refreshTodayGreen(); // 9:25 竞价出开盘价后立即确认今日是否大盘绿盘，全天口径与盘后一致
    scanSanyinCodes(codes);
    captureSanyinAuction(); // 9:25 竞价结束后记录买入挂单的竞价结果（每日一次）
    sanyin.lastWatchAt = Date.now();
    publishSanyin();
    refreshHoldingsTrail(); // 持仓动态止盈线 / 浮动盈亏增量刷新
  } finally {
    sanyin.watching = false;
  }
}

// 盘后每 2 小时：强制重拉最新日 K（绕过 3 小时缓存），重扫检查「最新日最低价严格跌破大阳线最低价（相等不算）→ 移出全部池子」
async function sanyinAfterCloseTick() {
  const codes = [...new Set([...sanyin.tracked.keys(), ...sanyin.pool.keys(), ...holdingCodes()])];
  if (!codes.length) { sanyin.lastWatchAt = Date.now(); return; }
  await pool(codes, 6, async (code) => {
    try {
      const rows = await fetchKlineSina(code, 320);
      if (rows.length) sanyin.klines.set(code, rows);
    } catch { /* 拉取失败保留旧数据 */ }
  });
  // 盘后重拉的日K不含「今天」，先按全市场行情把今日柱补回，再重算回放（否则当日该卖/该买的记录会消失）
  await sanyinMergeAll().catch(() => {});
  // 盘后同样用权威行情刷新价格/涨幅，保证与券商显示一致
  await sanyinMerge(codes).catch(() => {});
  scanSanyinCodes(codes);
  sanyin.lastWatchAt = Date.now();
  publishSanyin();
  refreshHoldingsTrail();
}

// 全市场行情轮（每 30 分钟）：发现当日新大阳线并纳入跟踪集合；同时刷新池内价格/涨幅
async function sanyinMarketTick() {
  const quotes = await fetchQuotes(sanyin.codes.map((c) => c.code), 60);
  refreshHotDates(); // 全市场行情轮顺带刷新当日涨停家数（情绪高潮期判定）
  const newBig = [];
  const refreshed = [];
  for (const [code, q] of quotes) {
    if (sanyin.pool.has(code) || sanyin.tracked.has(code)) {
      sanyin.quotes.set(code, q);
      refreshed.push(code);
    }
    if (q.changePct >= 5 && q.price > q.open && !sanyin.tracked.has(code)) newBig.push(code);
  }
  if (newBig.length) {
    const extra = await ensureKlines(newBig);
    for (const [code, rows] of extra) {
      sanyin.klines.set(code, rows);
      const bigDate = recentBigBar(rows, sanyinParams());
      if (bigDate) sanyin.tracked.set(code, bigDate);
    }
    scanSanyinCodes([...new Set([...newBig, ...refreshed])]);
    publishSanyin();
  } else if (refreshed.length) {
    scanSanyinCodes(refreshed);
    publishSanyin();
  }
  sanyin.lastMarketAt = Date.now();
}

function startSanyinScheduler() {
  sanyinLoad().catch(() => {});
  const tick = setInterval(() => {
    const now = Date.now();
    if (!sanyin.loaded) {
      if (!sanyin.loading) sanyinLoad().catch(() => {});
      return;
    }
    if (now - sanyin.lastFullAt >= SANYIN_FULL_MS) {
      sanyinLoad().catch(() => {});
      return;
    }
    if (marketPhase().open || inSanyinAuction()) {
      const minuteKey = Math.floor(now / 60000);
      if (!sanyin.watching && sanyin.lastWatchMinute !== minuteKey) sanyinWatchTick().catch(() => {});
    } else if (now - sanyin.lastWatchAt >= 2 * 60 * 60 * 1000) {
      sanyinAfterCloseTick().catch(() => {}); // 盘后每 2 小时
    }
    if (now - sanyin.lastMarketAt >= SANYIN_MARKET_MS) sanyinMarketTick().catch(() => {});
  }, SANYIN_SCHED_MS);
  tick.unref();
  // 9:25 竞价窗口：加密到每 15 秒刷新一次，竞价开盘价落地后尽快生成买入挂单快照（生成后即恢复常规 1 分钟节奏）
  const fast = setInterval(() => {
    if (!sanyin.loaded || !inSanyinAuction()) return;
    if (state.sanyinAuction && state.sanyinAuction.date === bjDateStr()) return;
    if (Date.now() - sanyin.lastWatchAt < 15 * 1000) return;
    sanyinWatchTick().catch(() => {});
  }, 15 * 1000);
  fast.unref();
}

// ===== 连续跌停战法（主板全市场，独立调度） =====
// 候选来自东财跌停池（今日 + 上一交易日），用新浪日 K 校验连续跌停天数；
// 盘中每 2.5 分钟刷新两池，盘后每 2 小时复核
const LD_TICK_MS = 2.5 * 60 * 1000;
const LD_AFTER_CLOSE_MS = 2 * 60 * 60 * 1000;

const ld = {
  klines: new Map(),   // code -> 日K rows（仅候选股）
  quotes: new Map(),   // code -> 腾讯行情（价格/涨幅权威来源）
  names: new Map(),    // code -> 名称
  pool: new Map(),     // code -> 信号对象
  stats: { scanned: 0, matched: 0, watch: 0, action: 0 },
  lastAt: 0,
  lastError: null,
  loading: false
};

const ldParams = () => {
  const def = (state.strategies || []).find((s) => s.id === 'limitdown');
  return (def && def.params) || { minStreak: 3, ldPct: 9.5, maxBouncePct: 5 };
};

function buildLdSignal(code, name, r, rows) {
  const last = rows[rows.length - 1];
  const prev = rows[rows.length - 2];
  const q = ld.quotes.get(code);
  return {
    id: `limitdown-${code}`,
    strategyId: 'limitdown',
    strategyName: '连续跌停战法',
    stage: r.stage,
    baseStage: r.stage,
    stageLabel: r.stage === 'action' ? '出手' : '观察',
    code,
    name,
    sector: '主板',
    price: q && q.price > 0 ? q.price : (last ? last.close : 0),
    changePct: q ? q.changePct : (prev && prev.close ? ((last.close - prev.close) / prev.close) * 100 : 0),
    score: r.score,
    reason: r.reason,
    tags: r.tags,
    defense: r.defense,
    date: last ? last.date : null,
    scannedAt: new Date().toISOString()
  };
}

async function ldTick() {
  if (ld.loading) return;
  ld.loading = true;
  try {
    const def = (state.strategies || []).find((s) => s.id === 'limitdown');
    if (!def) return; // 战法定义尚未初始化（等首次全量扫描重建），下一分钟重试
    if (!def.enabled) {
      ld.pool = new Map();
      ld.stats = { scanned: 0, matched: 0, watch: 0, action: 0 };
      ld.lastAt = Date.now();
      ldPublish();
      return;
    }
    const p = ldParams();
    const pools = await fetchRecentLimitDown(2);
    const candidates = new Set(ld.pool.keys());
    for (const d of pools.byDate) {
      for (const it of d.items) {
        if (!isMainBoard(it.code) || isST(it.name)) continue;
        candidates.add(it.code);
        ld.names.set(it.code, it.name);
      }
    }
    if (!candidates.size) {
      ld.pool = new Map();
      ld.stats = { scanned: 0, matched: 0, watch: 0, action: 0 };
      ld.lastAt = Date.now();
      ld.lastError = null;
      ldPublish();
      return;
    }
    // 仅补拉缺失股票的日 K
    const missing = [...candidates].filter((c) => !ld.klines.has(c));
    if (missing.length) {
      await pool(missing, 6, async (code) => {
        const rows = await fetchKlineSina(code, 70);
        if (rows.length) ld.klines.set(code, rows);
      });
    }
    // 行情：更新价格/涨幅，交易时段合并当日K线
    let quotes = new Map();
    try {
      quotes = await fetchQuotes([...candidates], 60);
    } catch {
      quotes = new Map();
    }
    const bj = new Date(Date.now() + 8 * 3600 * 1000);
    const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes();
    const canMerge = bj.getUTCDay() !== 0 && bj.getUTCDay() !== 6 && mins >= 570;
    const today = bjDateStr();
    for (const [code, q] of quotes) {
      ld.quotes.set(code, q);
      if (q.name) ld.names.set(code, q.name);
      const rows = ld.klines.get(code);
      if (!rows || !rows.length) continue;
      if (!canMerge || !(q.open > 0 && q.price > 0 && q.volume > 0)) continue;
      const bar = {
        date: today,
        open: q.open,
        close: q.price,
        high: Math.max(q.high || q.price, q.open, q.price),
        low: Math.min(q.low || q.price, q.open, q.price),
        volume: q.volume
      };
      const last = rows[rows.length - 1];
      if (last && last.date === today) rows[rows.length - 1] = bar;
      else rows.push(bar);
    }
    // 重算两池
    const poolMap = new Map();
    for (const code of candidates) {
      const rows = ld.klines.get(code);
      if (!rows || rows.length < 6) continue;
      let r = null;
      try {
        r = limitdown(rows, p);
      } catch {
        r = null;
      }
      if (!r) continue;
      poolMap.set(code, buildLdSignal(code, ld.names.get(code) || code, r, rows));
    }
    ld.pool = poolMap;
    ld.stats = {
      scanned: candidates.size,
      matched: poolMap.size,
      watch: [...poolMap.values()].filter((x) => x.stage === 'watch').length,
      action: [...poolMap.values()].filter((x) => x.stage === 'action').length
    };
    ld.lastAt = Date.now();
    ld.lastError = null;
    // 清理不再需要的 K 线，控制内存
    for (const code of [...ld.klines.keys()]) if (!candidates.has(code)) ld.klines.delete(code);
    ldPublish();
  } catch (err) {
    ld.lastError = err.message;
  } finally {
    ld.loading = false;
  }
}

function ldPublish() {
  const sorted = [...ld.pool.values()].sort((a, b) =>
    a.stage === b.stage ? b.score - a.score : a.stage === 'action' ? -1 : 1
  );
  state.signals = [...state.signals.filter((x) => x.strategyId !== 'limitdown'), ...sorted];
  applyThemeTags();
  state.signals = sortSignals(state.signals);
  const st = (state.strategies || []).find((s) => s.id === 'limitdown');
  if (st) {
    st.stats = settleNextDayStats('limitdown', sorted, (code) => ld.klines.get(code));
    st.scanned = ld.stats.scanned;
    st.matched = ld.stats.matched;
    st.watch = ld.stats.watch;
    st.action = ld.stats.action;
    st.updatedAt = new Date().toISOString();
  }
  state.limitdownScan = {
    lastAt: ld.lastAt ? new Date(ld.lastAt).toISOString() : null,
    candidates: ld.stats.scanned,
    error: ld.lastError
  };
  annotateExecStatus();
  syncStrategyCounts();
  saveSnapshot();
}

function startLdScheduler() {
  ldTick().catch(() => {});
  const tick = setInterval(() => {
    const now = Date.now();
    if (marketPhase().open) {
      if (now - ld.lastAt >= LD_TICK_MS) ldTick().catch(() => {});
    } else if (now - ld.lastAt >= LD_AFTER_CLOSE_MS) {
      ldTick().catch(() => {});
    }
  }, 60 * 1000);
  tick.unref();
}

// ===== 龙头弱转强战法（龙头池成分独立调度） =====
// 成分来自 state.dragonPool（近 1 月 ≥5 连板或翻倍、近 11 日有涨停的主板非 ST 龙头）；
// 连续下跌 → 观察池；当日早盘高开 ≥2%（9:25 竞价出开盘价即判定）→ 立即放入出手池；
// 盘中每 3 分钟刷新两池，盘后每 2 小时复核；高开信号当日有效、次日重判自动移出
const DW_TICK_MS = 3 * 60 * 1000;
const DW_AFTER_CLOSE_MS = 2 * 60 * 60 * 1000;

const dw = {
  klines: new Map(),   // code -> 日K rows（仅龙头池成分）
  quotes: new Map(),   // code -> 腾讯行情（开盘价/价格权威来源）
  pool: new Map(),     // code -> 信号对象
  stats: { scanned: 0, matched: 0, watch: 0, action: 0 },
  lastAt: 0,
  lastError: null,
  loading: false
};

const dwParams = () => {
  const def = (state.strategies || []).find((s) => s.id === 'dragonweak');
  return (def && def.params) || { downDays: 3, gapPct: 2 };
};

function buildDwSignal(code, name, r, rows, q) {
  const last = rows[rows.length - 1];
  const prev = rows[rows.length - 2];
  return {
    id: `dragonweak-${code}`,
    strategyId: 'dragonweak',
    strategyName: '龙头弱转强',
    stage: r.stage,
    baseStage: r.stage,
    stageLabel: r.stage === 'action' ? '出手' : '观察',
    code,
    name,
    sector: '主板',
    price: q && q.price > 0 ? q.price : (last ? last.close : 0),
    changePct: q ? q.changePct : (prev && prev.close ? ((last.close - prev.close) / prev.close) * 100 : 0),
    score: r.score,
    reason: r.reason,
    tags: r.tags,
    defense: r.defense,
    midpoint: null,
    date: last ? last.date : null,
    scannedAt: new Date().toISOString()
  };
}

async function dwTick() {
  if (dw.loading) return;
  dw.loading = true;
  try {
    const def = (state.strategies || []).find((s) => s.id === 'dragonweak');
    if (!def) return; // 战法定义尚未初始化（等 start 补齐 / 首轮全量扫描重建），下轮重试
    if (!def.enabled) {
      dw.pool = new Map();
      dw.stats = { scanned: 0, matched: 0, watch: 0, action: 0 };
      dw.lastAt = Date.now();
      dwPublish();
      return;
    }
    const p = dwParams();
    const boardMin = Number(p.boardMin) || 3;
    // 候选池：龙头池成分 ∪ 全市场近 20 日曾 ≥boardMin 连板的主板股（回测口径：高标 ≥3 板）
    const candMap = new Map();
    for (const it of (state.dragonPool && state.dragonPool.items) || []) candMap.set(it.code, it);
    for (const [code, rows] of sanyin.klines.entries()) {
      if (candMap.has(code) || !rows || rows.length < 24) continue;
      const pb = peakBoards(rows, Math.max(0, rows.length - 1 - 20), rows.length - 2);
      if (pb >= boardMin) candMap.set(code, { code, name: sanyinName(code), maxBoards: pb });
    }
    const items = [...candMap.values()];
    // 当日全市场最高连板（用于「曾为最高标」判定）
    let todayMaxBoard = 0;
    for (const [, r] of sanyin.klines.entries()) {
      if (!r || r.length < 4) continue;
      const pb = peakBoards(r, Math.max(0, r.length - 3), r.length - 1);
      if (pb > todayMaxBoard) todayMaxBoard = pb;
    }
    if (!items.length) {
      dw.pool = new Map();
      dw.stats = { scanned: 0, matched: 0, watch: 0, action: 0 };
      dw.lastAt = Date.now();
      dw.lastError = null;
      dwPublish();
      return;
    }
    const codes = items.map((it) => it.code);
    // K 线：龙头池成分（70 根，3 小时缓存）
    const klines = await ensureKlines(codes);
    for (const [code, rows] of klines) dw.klines.set(code, rows);
    // 行情：开盘价（高开判定）/ 价格 / 涨幅
    let quotes = new Map();
    try {
      quotes = await fetchQuotes(codes, 60);
    } catch {
      quotes = new Map();
    }
    const bj = new Date(Date.now() + 8 * 3600 * 1000);
    const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes();
    const canMerge = bj.getUTCDay() !== 0 && bj.getUTCDay() !== 6 && mins >= 570;
    const today = bjDateStr();
    for (const [code, q] of quotes) {
      dw.quotes.set(code, q);
      const rows = dw.klines.get(code);
      if (!rows || !rows.length) continue;
      if (!canMerge || !(q.open > 0 && q.price > 0 && q.volume > 0)) continue;
      const bar = {
        date: today,
        open: q.open,
        close: q.price,
        high: Math.max(q.high || q.price, q.open, q.price),
        low: Math.min(q.low || q.price, q.open, q.price),
        volume: q.volume
      };
      const last = rows[rows.length - 1];
      if (last && last.date === today) rows[rows.length - 1] = bar;
      else rows.push(bar);
    }
    // 重算两池（dragon meta 用于 reason 文案与龙头属性）
    const poolMap = new Map();
    for (const it of items) {
      const rows = dw.klines.get(it.code);
      if (!rows || rows.length < 6) continue;
      let r = null;
      try {
        r = dragonWeak(rows, p, { today, quote: quotes.get(it.code), dragon: it, topBoard: todayMaxBoard });
      } catch {
        r = null;
      }
      if (!r) continue;
      poolMap.set(it.code, buildDwSignal(it.code, it.name, r, rows, quotes.get(it.code)));
    }
    dw.pool = poolMap;
    dw.stats = {
      scanned: items.length,
      matched: poolMap.size,
      watch: [...poolMap.values()].filter((x) => x.stage === 'watch').length,
      action: [...poolMap.values()].filter((x) => x.stage === 'action').length
    };
    dw.lastAt = Date.now();
    dw.lastError = null;
    // 清理已移出龙头池的 K 线，控制内存
    const inPool = new Set(codes);
    for (const code of [...dw.klines.keys()]) if (!inPool.has(code)) dw.klines.delete(code);
    dwPublish();
  } catch (err) {
    dw.lastError = err.message;
  } finally {
    dw.loading = false;
  }
}

function dwPublish() {
  const sorted = [...dw.pool.values()].sort((a, b) =>
    a.stage === b.stage ? b.score - a.score : a.stage === 'action' ? -1 : 1
  );
  state.signals = [...state.signals.filter((x) => x.strategyId !== 'dragonweak'), ...sorted];
  applyThemeTags();
  state.signals = sortSignals(state.signals);
  const st = (state.strategies || []).find((s) => s.id === 'dragonweak');
  if (st) {
    st.scanned = dw.stats.scanned;
    st.matched = dw.stats.matched;
    st.watch = dw.stats.watch;
    st.action = dw.stats.action;
    st.updatedAt = new Date().toISOString();
  }
  state.dragonweakScan = {
    lastAt: dw.lastAt ? new Date(dw.lastAt).toISOString() : null,
    universe: dw.stats.scanned,
    error: dw.lastError
  };
  annotateExecStatus();
  syncStrategyCounts();
  saveSnapshot();
}

function startDwScheduler() {
  dwTick().catch(() => {});
  const tick = setInterval(() => {
    const now = Date.now();
    if (marketPhase().open) {
      if (now - dw.lastAt >= DW_TICK_MS) dwTick().catch(() => {});
    } else if (now - dw.lastAt >= DW_AFTER_CLOSE_MS) {
      dwTick().catch(() => {});
    }
  }, 60 * 1000);
  tick.unref();
}

// 主流题材：启动全量；盘中每 15 分钟（09:25 首刷）/ 盘后每 2 小时，轻量刷新最新涨停池
async function themeUpdate(forceFull = false) {
  const today = bjDateStr().replace(/-/g, '');
  const needFull = forceFull || !state.theme || !state.theme.industryMap || state.themeFullDate !== today;
  try {
    if (needFull) {
      const raw = await fetchDragonRaw();
      state.theme = computeTheme(raw.byDate);
      state.themeFullDate = today;
    } else {
      const latest = await fetchLatestLimitUpPool();
      if (!latest) return;
      state.theme = themeFromItems(latest, state.theme.industryMap || {});
    }
    state.mainThemeAt = new Date().toISOString();
    applyThemeTags();
    saveSnapshot();
  } catch {
    // 静默失败，下个 tick 重试
  }
}

function startThemeScheduler() {
  themeUpdate(true).catch(() => {});
  const tick = setInterval(() => {
    const bj = new Date(Date.now() + 8 * 3600 * 1000);
    const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes();
    const day = bj.getUTCDay();
    const auction = day >= 1 && day <= 5 && mins >= 9 * 60 + 25 && mins < 9 * 60 + 30;
    const active = marketPhase().open || auction;
    const last = state.mainThemeAt ? new Date(state.mainThemeAt).getTime() : 0;
    const gap = active ? 15 * 60 * 1000 : 2 * 60 * 60 * 1000;
    if (Date.now() - last >= gap) themeUpdate().catch(() => {});
  }, 60 * 1000);
  tick.unref();
}

function start() {
  if (!loadSnapshot()) loadSeed();
  state.meta.refreshIntervalMs = REFRESH_INTERVAL_MS;
  // 恢复快照/种子：启停状态沿用；参数一律以当前 config 为准（旧种子参数不得覆盖新规则，如 lookbackDays 5→10），新增战法自动补齐并默认启用
  const savedOn = Object.fromEntries((state.strategies || []).filter((s) => typeof s.enabled === 'boolean').map((s) => [s.id, { enabled: s.enabled }]));
  state.strategies = buildStrategyState(savedOn);
  if (!state.pipeline) state.pipeline = { cycles: 0, failures: 0, stages: [] };
  refresh('startup').catch(() => {});
  startStrategyScheduler();
  startSanyinScheduler();
  startLdScheduler();
  startDwScheduler();
  startThemeScheduler();
  timer = setInterval(() => {
    refresh('schedule').catch(() => {});
  }, REFRESH_INTERVAL_MS);
  timer.unref();
}

async function manualRefresh() {
  const now = Date.now();
  if (now - lastManual < 30000) return { skipped: true, reason: 'cooldown', retryInMs: 30000 - (now - lastManual) };
  lastManual = now;
  return refresh('manual');
}

module.exports = { start, refresh, manualRefresh, marketPhase, STRATEGY_DEFS, _scan: scan, _fullScan: fullScan, _deltaScan: deltaScan, _ldTick: ldTick, _dwTick: dwTick, _supplementDragon: supplementDragonDoublers };
