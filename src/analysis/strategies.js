'use strict';

const { STRATEGY_DEFS, isMainBoard, isST } = require('../config');

const pct = (a, b) => (b ? ((a - b) / b) * 100 : 0);

function bjDateStr(now = new Date()) {
  const d = new Date(now.getTime() + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

// 当日（最新一根K线）信号是否已过尾盘确认时点：
//   最新 K 线非当日（历史）→ 天然已确认；最新 K 线为当日 → 交易日 14:45 后 / 盘后确认
function rowConfirm(rows) {
  const last = rows[rows.length - 1];
  if (!last || last.date !== bjDateStr()) return true;
  const bj = new Date(Date.now() + 8 * 3600 * 1000);
  const day = bj.getUTCDay();
  if (day === 0 || day === 6) return true;
  const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes();
  return mins >= 14 * 60 + 45;
}

// N 字形战法（凤凰 N 字口径，结合二进三断板结构）：
//   结构：低位强势首板 → 2 连板 → 断板（当日未涨停）
//   ① 低位强势首板：首板前 20 日累计涨幅 < lowPosPct（低位启动），排除一字板（全天振幅 < 0.5%）
//   ② 回调洗盘：调整期收盘价不破首板最低价（盘中破尾盘拉回不算，只看收盘）
//   ③ 调整时间周期：断板后 N ∈ [minN, windowDays]（默认 3~9 日）；N>9 出局
//   ④ 量价：洗盘期均量 < 断板日量能 × shrinkRatio；洗盘期放量大跌（单日跌幅 < -maxDropPct 且量 > 断板日量）→ 出局
//   ⑤ 均线状态：MA5 > MA10 且 MA10 向上，收盘价站上 10 日线
//   ⑥ 进场信号：洗盘完毕再次涨停，收盘突破断板日收盘价（前面平台）→ 出手池（盘中 14:45 后确认）
function nshape(rows, p, opts = {}) {
  const i = rows.length - 1;
  const maxN = p.windowDays || 9;
  const minN = p.minN != null ? p.minN : 3;
  if (i < 13) return null;

  const ztPct = p.ztPct || 9.5;
  const isZT = (k) => k >= 1 &&
    rows[k].close / rows[k - 1].close >= 1 + ztPct / 100 &&
    rows[k].close >= rows[k].high - 1e-6;
  // BARSLASTCOUNT：截至 k 的连续涨停数
  const streak = (k) => {
    let c = 0;
    while (k >= 0 && isZT(k)) { c++; k--; }
    return c;
  };

  // BARSLAST(二进三断板)：最近的「前一日 2 连板 + 当日断板」
  let j = -1;
  for (let k = i - 1; k >= Math.max(2, i - maxN); k--) {
    if (streak(k - 1) === 2 && !isZT(k)) { j = k; break; }
  }
  if (j < 0) return null;
  const firstIdx = j - 2; // 首板（二连板的第一板）
  if (firstIdx < 1) return null;
  const N = i - j;
  if (N < 1 || N > maxN) return null;

  const firstBar = rows[firstIdx];
  const breakBar = rows[j];
  const support = firstBar.low; // ② 支撑 = 首板最低价
  if (!(support > 0) || !(breakBar.volume > 0)) return null;

  // ① 低位强势首板：排除一字板（全天振幅 < 0.5%，≈高开即封死无换手）
  const amp = (firstBar.high - firstBar.low) / firstBar.low;
  if (amp < 0.005) return null;
  // ① 低位：首板前最多 20 日（至少 5 日）累计涨幅 < lowPosPct
  const lowPosPct = p.lowPosPct != null ? p.lowPosPct : 15;
  const fromLow = Math.max(0, firstIdx - 20);
  if (firstIdx - fromLow >= 5) {
    const preGain = ((rows[firstIdx - 1].close - rows[fromLow].close) / rows[fromLow].close) * 100;
    if (preGain >= lowPosPct) return null;
  }

  // ② ④ 洗盘期检查：收盘不破首板最低 + 无放量大跌（大跌单日量 > 断板日量 → 放弃）
  const maxDropPct = p.maxDropPct != null ? p.maxDropPct : 5;
  for (let k = j + 1; k <= i; k++) {
    if (rows[k].close < support) return null;
    if (rows[k].volume > breakBar.volume &&
      ((rows[k].close - rows[k - 1].close) / rows[k - 1].close) * 100 < -maxDropPct) return null;
  }

  // ② 调整期（断板次日至今，不含今日）不允许再涨停（再板即结构完成/出手日）
  for (let k = j + 1; k < i; k++) if (isZT(k)) return null;

  // ③ 调整期天数 N ∈ [minN, maxN]：出手要求洗盘充分（N ≥ minN）
  const todayZT = isZT(i);
  const breakoutOk = rows[i].close > breakBar.close; // 突破前面平台（断板日收盘价）
  const inWindow = N >= minN && N <= maxN;
  const canLaunch = todayZT && breakoutOk && inWindow;

  // ④ 洗盘期缩量：出手日以「洗盘期 = 断板次日 ~ 昨日」算均量（再板日放量为正常启动，不摊入）
  const washTo = canLaunch ? i - 1 : i;
  const washLen = washTo - j;
  let volSum = 0;
  for (let k = j + 1; k <= washTo; k++) volSum += rows[k].volume;
  const volRatio = washLen > 0 ? (volSum / washLen) / breakBar.volume : Infinity;
  const shrinkOk = volRatio < (p.shrinkRatio || 0.85);

  // ⑤ 均线状态：MA5 > MA10 且 MA10 向上，收盘站上 10 日线
  const ma = (k, n) => {
    let s = 0;
    for (let t = k - n + 1; t <= k; t++) s += rows[t].close;
    return s / n;
  };
  const ma5 = ma(i, 5);
  const ma10 = ma(i, 10);
  const ma10Prev = ma(i - 1, 10);
  const maOk = ma5 > ma10 && ma10 > ma10Prev && rows[i].close > ma10;

  const cur = rows[i].close;
  const confirm = opts.confirmToday !== false;
  const stage = canLaunch && shrinkOk && maOk && confirm ? 'action' : 'watch';
  const pendingConfirm = canLaunch && shrinkOk && maOk && !confirm;
  const aboveSupport = ((cur - support) / support) * 100;

  const score = stage === 'action'
    ? Math.min(98, Math.round(88 + Math.max(0, 7 - N) * 1 + (1 - Math.min(1, volRatio)) * 6))
    : Math.min(86, Math.round(56 + (1 - Math.min(1, volRatio)) * 14 + Math.max(0, 9 - N) * 1.2));

  const misses = [];
  if (pendingConfirm) {
    misses.push('今日已再次涨停并突破平台，等待尾盘 14:45 确认后升入出手池');
  } else if (canLaunch && (!shrinkOk || !maOk)) {
    if (!shrinkOk) misses.push(`洗盘期均量为断板日 ${(volRatio * 100).toFixed(0)}%，未缩量至 ${(p.shrinkRatio || 0.85) * 100}% 以下`);
    if (!maOk) misses.push('均线状态未满足（要求 MA5 > MA10、MA10 向上且收盘站上 10 日线）');
  } else if (!canLaunch) {
    if (N < minN) misses.push(`断板后仅调整 ${N} 日（需 ≥ ${minN} 日），浮筹尚未清洗充分`);
    else if (!breakoutOk) misses.push(`现价 ${cur.toFixed(2)} 仍在断板日收盘 ${breakBar.close.toFixed(2)}（平台）下方，等待再次涨停突破`);
    else misses.push('今日未涨停，等待缩量调整完毕后再次涨停的进场信号');
  }

  return {
    stage,
    score,
    pendingConfirm,
    reason: [
      `${rows[firstIdx].date} 低位强势首板，${rows[j - 1].date} 2 连板，${rows[j].date} 断板，已调整 ${N} 个交易日`,
      `支撑位 ${support.toFixed(2)}（首板最低价，收盘不破），现价距支撑 +${aboveSupport.toFixed(2)}%`,
      stage === 'action'
        ? `今日再次涨停 ${cur.toFixed(2)}，突破断板日收盘平台 ${breakBar.close.toFixed(2)} 与 10 日线 ${ma10.toFixed(2)}；洗盘期均量为断板日 ${(volRatio * 100).toFixed(0)}%，进场信号成立`
        : `凤凰 N 字跟踪中：${misses.join('；')}`
    ],
    tags: stage === 'action'
      ? ['低位首板', '二进三断板', '缩量洗盘', '再板突破']
      : pendingConfirm ? ['低位首板', '待尾盘确认'] : ['低位首板', '二进三断板', '洗盘跟踪'],
    defense: Number(support.toFixed(2)),
    breakoutClose: Number(breakBar.close.toFixed(2)),
    ma10: Number(ma10.toFixed(2)),
    washVolRatio: Number((volRatio * 100).toFixed(0))
  };
}

// 连续跌停战法：
//   观察池：截至最新交易日，连续跌停（收盘跌幅 ≤ -9.5%）天数 ≥ minStreak
//   出手池：此前连续跌停 ≥ minStreak 日后，最新一日不再跌停、收阳（收盘 > 开盘）且当日涨幅 < maxBouncePct
function limitdown(rows, p) {
  const i = rows.length - 1;
  if (i < 6) return null;
  const ldPct = p.ldPct || 9.5;
  const minStreak = p.minStreak || 3;
  const maxBounce = p.maxBouncePct || 5;

  const isLD = (k) => k >= 1 && pct(rows[k].close, rows[k - 1].close) <= -ldPct;
  const streakEnding = (k) => {
    let c = 0;
    while (k >= 1 && isLD(k)) { c++; k--; }
    return c;
  };
  const todayChg = pct(rows[i].close, rows[i - 1].close);
  const todayYang = rows[i].close > rows[i].open;

  let stage;
  let streak;
  if (isLD(i)) {
    streak = streakEnding(i);
    if (streak < minStreak) return null;
    stage = 'watch';
  } else {
    streak = streakEnding(i - 1);
    if (streak < minStreak) return null;
    if (!todayYang || todayChg >= maxBounce) return null;
    stage = 'action';
  }

  const from = i - streak + 1;
  const streakBars = rows.slice(from, i + 1);
  const drop = pct(rows[i].close, rows[from - 1].close);
  const low = Math.min(...streakBars.map((r) => r.low));
  const score = stage === 'action'
    ? Math.min(96, Math.round(80 + streak * 2 + Math.max(0, 5 - todayChg)))
    : Math.min(88, Math.round(66 + streak * 3));

  return {
    stage,
    score,
    streak,
    defense: Number(low.toFixed(2)),
    reason: stage === 'action'
      ? [
        `${rows[from].date} 起连续 ${streak} 个交易日跌停，累计 ${drop.toFixed(2)}%`,
        `最新 ${rows[i].date} 不再跌停（${todayChg.toFixed(2)}%），收出首个阳线（开 ${rows[i].open.toFixed(2)} / 收 ${rows[i].close.toFixed(2)}）`,
        `当日涨幅 ${todayChg.toFixed(2)}% < ${maxBounce}% → 出手池`
      ]
      : [
        `截至 ${rows[i].date} 已连续 ${streak} 个交易日跌停`,
        `累计跌幅 ${drop.toFixed(2)}%，区间最低 ${low.toFixed(2)}`,
        `仍在跌停中，等待「不再跌停 + 首个阳线（涨幅 < ${maxBounce}%）」进入出手池`
      ],
    tags: stage === 'action'
      ? ['跌停后首阳', `${streak}连跌停`, '超跌反弹']
      : ['连续跌停', `${streak}连跌停`],
    streakSince: rows[from].date
  };
}

const ENGINES = { nshape };

// 执行全部启用战法，返回信号列表
function runStrategies(strategies, klines, stocks, extraStocks = []) {
  const signals = [];
  const stats = {};
  for (const st of strategies) {
    stats[st.id] = { scanned: 0, matched: 0, watch: 0, action: 0 };
    if (!st.enabled) continue;
    const engine = ENGINES[st.id];
    if (!engine) continue;
    const rawUniverse = st.useLimitUpPool ? stocks.concat(extraStocks) : stocks;
    const universe = st.mainBoardOnly
      ? rawUniverse.filter((s) => isMainBoard(s.code) && !isST(s.name))
      : rawUniverse;
    for (const stock of universe) {
      const rows = klines[stock.code];
      if (!rows || rows.length < 25) continue;
      stats[st.id].scanned += 1;
      let result;
      try {
        result = engine(rows, st.params, { confirmToday: rowConfirm(rows) });
      } catch {
        result = null;
      }
      if (!result) continue;
      stats[st.id].matched += 1;
      const stage = result.stage === 'watch' ? 'watch' : 'action';
      stats[st.id][stage] += 1;
      signals.push({
        id: `${st.id}-${stock.code}`,
        strategyId: st.id,
        strategyName: st.name,
        stage,
        baseStage: stage, // 结构判定结果（未被分时弱转强修正的原始池子）
        stageLabel: stage === 'action' ? '出手' : '观察',
        code: stock.code,
        name: stock.name,
        sector: stock.sector,
        price: stock.price,
        changePct: stock.changePct,
        score: Math.min(99, result.score),
        reason: result.reason,
        tags: result.tags,
        pendingConfirm: result.pendingConfirm || null,
        pendingLabel: result.pendingConfirm ? '启动涨停 · 尾盘14:45待确认' : null,
        defense: result.defense || null,
        midpoint: result.midpoint || null,
        date: rows[rows.length - 1].date,
        scannedAt: new Date().toISOString()
      });
    }
  }
  signals.sort((a, b) => (a.stage === b.stage ? b.score - a.score : a.stage === 'action' ? -1 : 1));
  return { signals, stats };
}

function buildStrategyState(saved) {
  return STRATEGY_DEFS.map((def) => {
    const prev = saved && saved[def.id];
    const params = { ...def.params };
    if (prev && prev.params) {
      for (const key of Object.keys(def.params)) {
        if (Number.isFinite(Number(prev.params[key]))) params[key] = Number(prev.params[key]);
      }
    }
    return {
      ...def,
      enabled: prev && typeof prev.enabled === 'boolean' ? prev.enabled : true,
      params,
      scanned: 0,
      matched: 0,
      watch: 0,
      action: 0,
      updatedAt: null
    };
  });
}

module.exports = { runStrategies, buildStrategyState, nshape, limitdown, rowConfirm };
