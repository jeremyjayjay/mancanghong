'use strict';

// 模拟交易引擎（条件止损 · 浮盈移动止盈）
// 方法论来自视频「如何设条件止损 舍不得亏小钱 就会亏大钱」+ 动态止损位口径：
//   核心是「条件单」思维——建仓时就预设好全部卖出条件，触发即执行，不临场犹豫；
//   小亏必须立即认输，绝不把小亏拖成大亏；一旦上涨，止损线随利润逐步抬高，跌回去就落袋。
// 规则（止损/止盈盘中触发，成交价为动态触发价）：
//   ① 破位止损：盘中最低价跌破出手阳线最低价（买入手法被证伪，最优先）
//      C1 折中口径（breakIntradayPct，默认 7%）：盘中跌破防守线「超过 7%」立即触发卖出，不等收盘；
//      未达 7% 的浅破位仍按收盘确认（收盘收回继续持有、收盘未收回才卖），避免把假破位全砍在最低点。
//   ② 小亏止损：盘中最低价触及成本 ×(1+stopPct)（舍不得亏小钱就会亏大钱）
//      仅非三阴战法适用；涨停回调战法不设小亏止损（只按 ① 破位 / ③ 移动止盈 / ④ 10日线 / ⑤ 时间）
//   ③ 移动止盈：只有持仓已产生浮盈才谈止盈——理论最高浮盈 = 买入后已收盘K线中「收盘价高于成本」
//      的那些K线的最高价区间（盘中冲高但收跌不算盈利）；当日最高价需收盘确认，不含当日。
//      从未盈利或浮盈未达启用门槛（trailMinPct，默认 6%）时不设止盈线，避免小赚被洗出，
//      未盈利时一律按止损处理（① 破位＝买入K线最低价、② 小亏 -5%）；
//      止盈线 = 成本 + 峰值理论浮盈 × trailPct（随峰值抬高、只升不降；trailPct 越涨越紧：<10%→0.85、10~30%→0.92、>30%→0.98）；
//      触发看 K 线走势形态：冲高回落（盘中曾在线上又落回线下）或跳空低开低走（全程线下收阴）→ 卖出；
//      深低开（开盘较昨收低开 ≥5%，含开盘跌停）盘中翘板后收盘仍未收复止盈线 → 无条件卖出（翘板打开即可成交，不看阴阳形态）；
//      浅低开高走（从低往高、爬升未及线）无回落动作 → 不卖，多持有一天按新峰值观察；
//      无已收盘K线可用（买入次日）时不设线（维持 ①②⑤ 原止损方式）
//   ④ 10日线止盈（收盘判定）：浮盈期间（最高理论值已刷新），连续 2 日收盘跌破 10 日线
//      （trailMaConfirmDays=2，过滤单日假摔）→ 提前止盈离场（按收盘价成交），不用等 70% 回撤条件；
//      买入后从未站上 10 日线（无下穿动作）不触发；MA10 数据不足 10 根时不判定
//   ⑤ 时间止损：持有 maxHoldDays（默认 10）个交易日收盘仍未盈利（收盘判定，按收盘价成交）
// 跌停顺延（结合实际）：全天封死跌停（跌幅 ≥9.8% 且开盘即跌停、盘中最高价 = 跌停价，从未打开）时卖不出去 →
//   卖出信号成立但当日不成交，保留卖出意图顺延至下一交易日：开盘未跌停按开盘价成交、
//   开盘跌停但盘中打开按跌停价成交、全天封死则继续顺延（不重新判定条件，避免信号丢失）
//   卖出（条件单盘中触发，按动态价格成交）：破位止损、小亏止损、移动止盈在盘中被跌破/触及即成交
//     成交价：盘中曾高于触发价 → 按触发价成交；全日在触发价下方（跳空低开）→ 按开盘价成交；
//     破位止损：跌破防守线超过 7%（C1）→ 盘中即时成交；未达 7% 用「收盘是否收回」近似 10:00 收复：
//     盘中跌破但收盘站回买入日最低价上方 → 继续持有；跳空低开（开盘已在触发价下方）按开盘价成交；
//   时间止损为收盘判定，按当日收盘价成交
// 买入：出手信号日收盘价买入，每笔固定 capital 元（100 股整数倍）；已计入佣金与印花税。

const { isBigBar, prevLimitDownBlocked } = require('./sanyin');

// 交易费用口径：佣金万 1（买卖双边，单笔最低 5 元）+ 印花税千 0.5（仅卖出，2023-08-28 起减半执行）
const COMMISSION_RATE = 0.0001;
const COMMISSION_MIN = 5;
const STAMP_RATE = 0.0005;
const feeRound = (v) => +Number(v).toFixed(2);
const buyFee = (amount) => (amount > 0 ? Math.max(COMMISSION_MIN, feeRound(amount * COMMISSION_RATE)) : 0);
const sellFee = (amount) => (amount > 0 ? feeRound(Math.max(COMMISSION_MIN, amount * COMMISSION_RATE) + amount * STAMP_RATE) : 0);
const buyCost = (shares, price) => { const amt = shares * price; return amt + buyFee(amt); };
const sellProceeds = (shares, price) => { const amt = shares * price; return amt - sellFee(amt); };

const TRADE_RULES = {
  capital: 10000,     // 每笔固定仓位（元）
  stopPct: -5,        // ② 小亏止损：盘中触及 -5% 即触发
  breakIntradayPct: 7, // ① 破位止损 C1 折中阈值：盘中跌破防守线超过该幅度即触发卖出，未达则仍按收盘确认
  maxHoldDays: 10,    // ④ 时间止损：持有 N 日收盘仍未盈利
  trailPct: 0.85,     // ③ 移动止盈基础档（浮盈<10%）：止盈线 = 成本 + 峰值浮盈 × 85%；浮盈 10~30% 用 0.92、>30% 用 0.98（越涨越紧）
  trailMinPct: 4,     // ③ 移动止盈启用门槛：理论浮盈达到该值后才设止盈线
  trailMaConfirmDays: 2 // ④ 10日线止盈确认天数：连续 2 日收盘在 10 日线下方才卖，过滤单日假摔
};

const EXIT_TEXT = {
  break: '破位止损',
  boardBreak: '破首板止损',
  stop: '小亏止损',
  trailStop: '移动止盈',
  trailMa: '10日线止盈',
  time: '时间止损',
  nextOpen: '次日高开卖出',
  nextRed: '次日翻红卖出',
  nextLow: '次日低走清仓'
};

const pctChg = (a, b) => (b ? ((a - b) / b) * 100 : 0);
const cnyNum = (v) => `¥${Number(v || 0).toFixed(0)}`;

// 出手信号强度分级（方案B·仓位分级）：强信号 = 触发日实体涨幅 ≥5% 且量能 ≤1.5×前60日均量（缩量强阳）
// 账户按级定仓：强信号满仓（posPct）、弱信号半仓（posPct/2）
// bodyOverride：触发日尾盘 14:45 的实体涨幅（分钟级数据可用时，替代收盘价口径——14:45 才是真正的决策时点）
function signalGrade(rows, t, bodyOverride) {
  const a = rows[t];
  const bodyPct = bodyOverride != null
    ? +bodyOverride.toFixed(2)
    : (a.open > 0 ? +(((a.close - a.open) / a.open) * 100).toFixed(2) : 0);
  const win = rows.slice(Math.max(0, t - 60), t); // 出手日前 60 根（不含出手日）
  const avgVol = win.length ? win.reduce((s, r) => s + (r.volume || 0), 0) / win.length : 0;
  const volX = avgVol > 0 ? +(a.volume / avgVol).toFixed(2) : null;
  const strong = bodyPct >= 5 && (volX == null || volX <= 1.5);
  return { grade: strong ? 'strong' : 'weak', sigBody: bodyPct, sigVolX: volX };
}
const maAt = (rows, idx, n) => {
  if (idx + 1 < n) return null;
  let s = 0;
  for (let k = idx - n + 1; k <= idx; k++) s += rows[k].close;
  return s / n;
};

// 动态止盈比例（越涨越紧）：浮盈越大、止盈线越贴近当前价，优先保住到手利润而非赌继续翻倍。
// 回测验证：<10% 用基础档 trailPct、10~30% 用 0.92、>30% 用 0.98，训练/验证两期一致改善。
function trailPctFor(peakPct, R) {
  return peakPct < 10 ? R.trailPct : peakPct < 30 ? 0.92 : 0.98;
}

// 全天封死跌停（开盘即跌停、盘中从未打开，最高价 = 跌停价）→ 当日确实卖不出去
// 若盘中打开过（最高价高于跌停价），说明盘中能在触发价成交，不锁定，交由条件单正常成交
function limitLocked(rows, k) {
  if (k < 1) return false;
  const day = rows[k];
  const prev = rows[k - 1];
  if (!prev || !(prev.close > 0)) return false;
  if (!(pctChg(day.close, prev.close) <= -9.8)) return false;
  const limitPrice = +(prev.close * 0.9).toFixed(2);
  return day.high <= limitPrice + 0.001;
}

// 顺延成交：卖出信号已成立但当日封死跌停卖不出去，等下一交易日能卖出的那一刻执行
//   开盘未跌停（高于跌停价）→ 按开盘价成交
//   开盘跌停但盘中打开 → 按跌停价（打开那一刻）成交
//   全天封死跌停 → null（继续顺延）
function deferredFillPrice(rows, k) {
  const day = rows[k];
  const prev = rows[k - 1];
  if (!prev || !(prev.close > 0)) return null;
  const limitPrice = +(prev.close * 0.9).toFixed(2);
  if (!(day.high > limitPrice + 0.001)) return null;         // 全天未打开跌停
  return day.open > limitPrice + 0.001 ? day.open : limitPrice;
}

// 每日收盘判定：返回退出原因或 null
// histHigh：买入后至最新K线之间、排除买入当日与最新K线的区间最高价（见 peakRef）
// 当日最高价要临近收盘才能确认，盘中不得提前用作理论浮盈基准
function checkExitDay(rows, k, tr, R, histHigh) {
  const day = rows[k];
  // 盘中跳过「当天」的卖出判定：本引擎的全部卖出条件都以收盘价确认（冲高回落/线下收阴/破位未收复/
  // 10日线/时间止损）。用未收定的当日K线提前判定，会随盘中价格来回翻转（已平仓又变回持仓），
  // 因此当天未收盘时只更新止盈线、不产生卖出结论，收盘后K线定型再确认。
  if (R.skipSellDate && day.date === R.skipSellDate) return null;
  const cands = [];
  // ① 破位止损：盘中最低价跌破买入日最低价（防守线）
  //    C1 折中口径（breakIntradayPct，默认 7%）：
  //      a) 深跌破位：盘中最低价跌破防守线超过 7%（low ≤ 防守线×(1-7%)）→ 条件单盘中即时触发卖出，不等收盘；
  //         成交价：跳空低开（开盘已在触发价下方）按开盘价成交，否则按下穿触发价成交
  //      b) 浅破位（未达 7%）→ 仍按收盘确认：日K没有分时，
  //         收盘收回（收盘 ≥ 买入日最低价）→ 视为盘中已收复，继续持有；只有收盘仍未收回才卖出。
  //         注意：低开在最低价下方但盘中拉回并收在上方，同样算收复，不因低开就开盘卖出
  if (day.low < tr.actionLow) {
    const deepPct = R.breakIntradayPct != null ? R.breakIntradayPct : 7;
    const trig = +(tr.actionLow * (1 - deepPct / 100)).toFixed(2);
    if (deepPct > 0 && day.low <= trig) {
      cands.push({ exit: 'break', price: trig, trigPrice: trig, fillPrice: day.open <= trig ? day.open : trig, deep: true });
    } else {
      const recovered = day.close >= tr.actionLow;
      if (!recovered) cands.push({ exit: 'break', price: day.close, closeFill: true });
    }
  }
  // ② 小亏止损：盘中最低价触及成本 ×(1+stopPct)；stopPct 为 null 表示该战法不设此项（涨停回调战法）
  if (R.stopPct != null) {
    const stopPrice = tr.buyPrice * (1 + R.stopPct / 100);
    if (day.low <= stopPrice) cands.push({ exit: 'stop', price: stopPrice });
  }
  // ③ 移动止盈：只在「持仓已产生浮盈」时才有止盈可言——理论基准 histHigh 仅由收盘价高于成本的
  //    已收盘K线构成（盘中冲高但收跌不算盈利）；从未盈利时 peakPct=0、不设止盈线，
  //    此时一律按止损处理（① 破位＝买入 K 线最低价、② 小亏 -5%）。
  //    止盈线 = 成本 + 理论浮盈 × trailPct（越涨越紧）。触发看当日 K 线走势形态：
  //    a) 冲高回落：盘中曾在线上（high ≥ 线）又落回线下（close < 线）→ 当日触发；
  //    b) 跳空低开低走：全程在线下且收阴（close < open，继续向下）→ 触发；
  //    c) 低开高走（全程线下但收阳，从低往高爬升未及线）→ 无回落动作，不触发，多持有一天
  const hiChg = histHigh != null ? pctChg(histHigh, tr.buyPrice) : 0;
  if (hiChg > tr.peakPct) tr.peakPct = hiChg;
  if (tr.peakPct > 0 && tr.peakPct >= (R.trailMinPct || 0)) {
    tr.trailLine = tr.buyPrice * (1 + (tr.peakPct / 100) * trailPctFor(tr.peakPct, R));
  }
  if (tr.trailLine != null && day.low < tr.trailLine) {
    const fellFromAbove = day.high >= tr.trailLine && day.close < tr.trailLine;
    const gapDownYin = day.high < tr.trailLine && day.close < day.open;
    // d) 深低开强制离场：开盘较昨收低开 ≥5%（含开盘跌停），盘中即使翘板（甚至收阳），收盘仍未收复止盈线 → 无条件卖出
    //    （修复盘中翘板场景：开盘跌停→翘板→收盘仍远低于止盈线的走势，原来因「收阳豁免」漏卖，实际盘中打开跌停即可成交）
    const prev = rows[k - 1];
    const deepGap = !!(prev && prev.close > 0 && day.open <= prev.close * 0.95 && day.close < tr.trailLine);
    if (fellFromAbove || gapDownYin || deepGap) cands.push({ exit: 'trailStop', price: tr.trailLine });
  }
  if (cands.length) {
    cands.sort((a, b) => b.price - a.price);              // 先跌破（价位更高）的那条先成交
    const hit = cands[0];
    tr.breakDeep = !!hit.deep;                            // 供 exitDetail 区分「深跌破位（C1）」与「收盘确认破位」
    tr.breakTrig = hit.trigPrice;
    // 成交价：收盘确认破位 → 按收盘价成交；深跌破位（C1）→ 用预设价（跳空低开按开盘价、否则按触发价）；
    //         其余盘中触发 → 价格下穿触发价成交，跳空低开按开盘价
    const fill = hit.closeFill ? day.close
      : hit.fillPrice != null ? hit.fillPrice
        : day.high >= hit.price ? hit.price : Math.min(day.open, hit.price);
    tr.exitPrice = +Number(fill).toFixed(2);
    return hit.exit;
  }
  // ④ 10日线止盈（收盘判定）：浮盈期间，前一日收盘仍站在 10 日线上、当日收盘跌破 10 日线 → 提前离场
  if (tr.peakPct > 0 && k >= 10) {
    const ma = maAt(rows, k, 10);
    const prevMa = maAt(rows, k - 1, 10);
    const belowNow = ma != null && prevMa != null && day.close < ma;
    // 1 日确认：前一日仍在线上、当日跌破（下穿动作）；2 日确认：连续两日收盘在 10 日线下方
    const confirmed = (R.trailMaConfirmDays || 1) >= 2 ? (belowNow && rows[k - 1].close < prevMa) : (belowNow && rows[k - 1].close >= prevMa);
    if (confirmed) {
      tr.exitPrice = day.close;
      return 'trailMa';
    }
  }
  // ⑤ 时间止损：持有 N 日收盘仍亏（收盘判定，按收盘价成交）
  const chg = pctChg(day.close, tr.buyPrice);
  if (k - tr.buyIdx >= R.maxHoldDays && chg < 0) {
    tr.exitPrice = day.close;
    return 'time';
  }
  return null;
}

// 卖出触发理由（盘中触发价 + 成交价说明，供 K 线 B/S 点悬停展示）
function exitDetail(rows, idx, tr, R) {
  const day = rows[idx];
  const chg = +pctChg(day.close, tr.buyPrice).toFixed(2);
  const f = (v) => Number(v).toFixed(2);
  const got = tr.sellPrice != null ? +pctChg(tr.sellPrice, tr.buyPrice).toFixed(2) : null;
  switch (tr.exit) {
    case 'break': {
      if (tr.breakDeep) {
        const pct = R.breakIntradayPct != null ? R.breakIntradayPct : 7;
        const trig = tr.breakTrig != null ? tr.breakTrig : +(tr.actionLow * (1 - pct / 100)).toFixed(2);
        const gapDown = day.open <= trig;
        return `盘中最低 ${f(day.low)} 跌破防守线 ${f(tr.actionLow)} 超过 ${pct}%（触发价 ${f(trig)}）→ ${gapDown ? `跳空低开，按开盘价 ${f(tr.sellPrice)}` : `条件单盘中触发，按 ${f(tr.sellPrice)}`} 卖出（深跌破位不再等收盘，防止小亏拖成大亏）`;
      }
      const earlyBreak = day.open < tr.actionLow;
      return earlyBreak
        ? `开盘 ${f(day.open)} 在防守线 ${f(tr.actionLow)} 下方，盘中最高反抽 ${f(day.high)}，但收盘 ${f(day.close)} 仍未收复 → 按收盘确认破位，按 ${f(tr.sellPrice)} 卖出`
        : `盘中最低 ${f(day.low)} 跌破防守线 ${f(tr.actionLow)}，收盘 ${f(day.close)} 仍未收回 → 按收盘确认破位，按 ${f(tr.sellPrice)} 卖出`;
    }
    case 'stop': {
      const stopPrice = tr.buyPrice * (1 + R.stopPct / 100);
      return `盘中最低 ${f(day.low)} 触及小亏止损价 ${f(stopPrice)}（成本 ${f(tr.buyPrice)} × ${R.stopPct}%）→ 条件单盘中触发，按 ${f(tr.sellPrice)} 成交（舍不得亏小钱就会亏大钱）`;
    }
    case 'trailStop': {
      const fell = day.high >= tr.trailLine;
      const prev = idx > 0 ? rows[idx - 1] : null;
      const deepGap = !!(prev && prev.close > 0 && day.open <= prev.close * 0.95);
      const shape = fell ? '盘中冲高后回落跌破' : deepGap ? '深低开（≥5%，含开盘跌停）盘中翘板后仍未收复' : '跳空低开低走跌破';
      return `最高理论浮盈（已收盘K线最高点）曾达 +${tr.peakPct}%，${shape}止盈线 ${f(tr.trailLine)}（成本 + 理论浮盈 × ${Math.round(trailPctFor(tr.peakPct, R) * 100)}%，随峰值只升不降）→ 盘中条件单触发，按 ${f(tr.sellPrice)} 成交${got != null ? `（锁定利润 ${got >= 0 ? '+' : ''}${got}%）` : ''}；浅低开高走形态不触发，多持有一天按新峰值观察；深低开（≥5%）收盘未收复止盈线则无条件离场`;
    }
    case 'trailMa': {
      const ma = maAt(rows, idx, 10);
      return `浮盈期间（最高理论值 +${tr.peakPct}%）连续 2 日收盘跌破 10 日线，当日收 ${f(day.close)}、10 日线 ${ma != null ? f(ma) : '--'}（前一日收盘同样在 10 日线下方，连续两日确认、非单日假摔）→ 不等 70% 回撤提前止盈，按收盘价 ${f(tr.sellPrice)} 卖出${got != null ? `（锁定利润 ${got >= 0 ? '+' : ''}${got}%）` : ''}`;
    }
    case 'time':
      return `已持有 ${idx - tr.buyIdx} 个交易日，收盘仍亏 ${chg}% → 时间止损，按收盘价 ${f(tr.sellPrice)} 卖出换仓`;
    case 'nextOpen':
      return `次日高开（开 ${f(day.open)} > 成本 ${f(tr.buyPrice)}）→ 开盘价 ${f(tr.sellPrice)} 立即卖出，落袋为安`;
    case 'nextRed':
      return `次日低开（开 ${f(day.open)} < 成本 ${f(tr.buyPrice)}），盘中最高 ${f(day.high)} 冲高翻红 → 10:00 前按成本价 ${f(tr.sellPrice)} 卖出，不恋战`;
    case 'nextLow':
      return `次日低开低走（开 ${f(day.open)}，盘中最高 ${f(day.high)} 未翻红）→ 10:00 前无条件清仓，按开盘价 ${f(tr.sellPrice)} 卖出`;
    default:
      return '';
  }
}

// 连续跌停战法专用退出（短线套利，次日必卖，严格按时间节点）：
//   次日高开（开盘 > 成本）→ 开盘价立即卖出，落袋为安
//   次日低开但盘中翻红（最高价 > 成本）→ 10:00 前卖出，按成本价成交
//   次日低开低走（最高价 ≤ 成本）→ 10:00 前无条件清仓，按开盘价成交
// 日K近似：无法还原分时，用开盘/最高价代表「10:00 前」的走势
function exitNextDay(rows, u, tr) {
  const day = rows[u];
  if (day.open > tr.buyPrice) return { exit: 'nextOpen', price: day.open };
  if (day.high > tr.buyPrice) return { exit: 'nextRed', price: tr.buyPrice };
  return { exit: 'nextLow', price: day.open };
}

// 回放一只股票的全部交易：每个出手事件开一笔仓，逐日判定退出
// 买入＝击球区：大阳线最低价 × (1+zonePct%) 即击球区上沿，回调中任一日最低价回落触及即买入
//   成交价：当日开盘已在击球区下方 → 按开盘价；否则按击球区价
//   前提：触发日之前回调段至少 shadeDays 根阴线、最近一根阴线为缩量（非回调段最高量）
//   跳空开盘即跌破大阳线最低价 → 击球区失守，不接
//   防守线＝大阳线最低价（距击球区约 2%，破位止损幅度极小）
// p.noBuyDates：不开仓日期集合（大盘开盘绿盘），这些日子不买
// p.body1445：Map「code|date → 尾盘 14:45 实体涨幅」，有分钟级数据时用它做强度排序
// 返回 trades[]（closed + 最后一笔 open），并统计 skippedHighPrice
function simulateTrades(rows, p, R, meta) {
  const trades = [];
  let skippedHigh = 0;
  R = { ...R, stopPct: null }; // 涨停回调战法：已去除小亏止损（只按破位 / 移动止盈 / 10日线 / 时间）
  const n = rows.length;
  const sd = p.shadeDays || 2;
  const lookback = p.lookbackDays || 10;
  const zonePct = p.zonePct != null ? p.zonePct : 2;
  const maxPrice = p.maxPrice != null ? p.maxPrice : 50;
  let k = 1;
  while (k <= n - 3) {
    if (!isBigBar(rows[k], rows[k - 1], p)) { k++; continue; }
    const big = rows[k];
    const zonePx = +(big.low * (1 + zonePct / 100)).toFixed(2); // 击球区上沿
    let t = -1;
    let skip = -1;
    let nextK = -1;
    let lowest = null;
    const yins = [];
    let segMaxVol = 0; // 回调段最高量（大阳次日累计至前一根K线）
    let closeBroken = false; // 前一日收盘破位标记（连续两日收盘破位才作废）
    for (let q = k + 1; q < n; q++) {
      if (isBigBar(rows[q], rows[q - 1], p)) { nextK = q; break; }   // 新的大阳：从它重新开始
      if (q - k > lookback) break;                                    // 大阳超过 10 个交易日：不再出手
      // 防守底线（假破位容忍）：收盘跌破大阳线最低价标记，连续两日收盘破位才作废
      if (rows[q].close < big.low && closeBroken) break;
      closeBroken = rows[q].close < big.low;
      lowest = lowest == null ? rows[q].low : Math.min(lowest, rows[q].low);
      // 缩量与阴线根数只看触发日之前的回调段（当日量能盘中未定，不能用）
      const shrunkOk = yins.length >= sd && rows[yins[yins.length - 1]].volume < segMaxVol;
      if (rows[q].low <= zonePx && shrunkOk) {
        if (rows[q].open < big.low) { skip = q; break; } // 跳空跌破大阳线最低价：击球区失守，不接
        t = q;
        break;
      }
      if (rows[q].close < rows[q].open) yins.push(q);                  // 小阳线不打断阴线序列
      if (rows[q].volume > segMaxVol) segMaxVol = rows[q].volume;      // 当前K线计入回调段（后续K线的对比基准）
    }
    if (t < 0) { k = nextK > 0 ? nextK : (skip > 0 ? skip + 1 : k + 1); continue; }
    const a = rows[t];
    // 盘中跳过「今天」的买入：当日K线未收定，盘中价格来回波动会让同一标的的成交反复出现/消失，
    // 收盘后K线定型再确认当日成交（账户在盘中保持昨收状态，不再抖动）
    if (R.skipBuyDate && a.date === R.skipBuyDate) { k = t + 1; continue; }
    if (p.noBuyDates && p.noBuyDates.has(a.date)) { k = t + 1; continue; } // 大盘开盘绿盘不买
    if (prevLimitDownBlocked(rows, t, p)) { k = t + 1; continue; } // 前日跌停且前日大盘未同步大跌：不出手
    const b1445 = p.body1445 && p.body1445.get ? p.body1445.get(`${meta.code}|${a.date}`) : undefined;
    const g = signalGrade(rows, t, b1445);
    const basePrice = +Math.min(a.open, zonePx).toFixed(2);
    // 成交价口径：
    //   p.avgFill=true → 半仓打底＋尾盘确认加满：开盘先在击球区成交一半，14:45 看当日实体确认强势再加另一半，
    //                    两笔成本取加权均价（决策时点＝成交时点，无未来函数）
    //   p.fillAtClose=true → 尾盘决策：全部按 14:45/收盘价成交
    //   默认 → 击球区模型：价格回落触及击球区即整笔成交（买价＝min(开盘价, 击球区价)）
    let buyPrice = basePrice;
    if (p.fillAtClose) buyPrice = +a.close.toFixed(2);
    else if (p.avgFill && g.grade === 'strong') buyPrice = +((basePrice + a.close) / 2).toFixed(2);
    // 买入成交方式（供前端明确标注）：
    //   open = 开盘价已在击球区下方/正好等于击球区 → 开盘即成交（按开盘价）
    //   zone = 开盘价高于击球区 → 挂条件单，盘中回落触及击球区按击球区价成交
    //   close = 尾盘按收盘价成交（仅 p.fillAtClose 实验口径）
    const buyMode = p.fillAtClose ? 'close' : (a.open <= zonePx ? 'open' : 'zone');
    if (buyPrice > maxPrice) { k = t + 1; continue; } // 出手价高于价格上限（默认 50 元）：不买入
    const shares = Math.floor(R.capital / buyPrice / 100) * 100;
    if (shares < 100) { // 股价超过 100 元：1 万元买不到 100 股，跳过该笔
      skippedHigh++;
      k = t + 1;
      continue;
    }
    const tr = {
      code: meta.code,
      name: meta.name || meta.code,
      strategyId: meta.strategyId || 'sanyin',
      strategyName: meta.strategyName || '涨停回调战法',
      bigDate: big.date,
      buyIdx: t,
      buyDate: a.date,
      buyPrice,
      buyMode,
      buyReason: `涨停大阳 ${big.date}（收 ${big.close.toFixed(2)}，当日涨 ${pctChg(big.close, rows[k - 1].close).toFixed(2)}%，最低 ${big.low.toFixed(2)}），回调最低下探 ${lowest != null ? lowest.toFixed(2) : '--'} 且未连续两日收盘跌破大阳线最低价；${a.date} 最低 ${a.low.toFixed(2)} 回落进入击球区 ${zonePx}（大阳线最低价 ${big.low.toFixed(2)} +${zonePct}%）→ ${buyMode === 'open' ? `开盘价 ${a.open.toFixed(2)} ≤ 击球区 ${zonePx}，开盘即成交（按开盘价 ${buyPrice} 买入）` : buyMode === 'zone' ? `开盘价 ${a.open.toFixed(2)} 高于击球区，挂条件单等回落，盘中触及击球区按 ${buyPrice} 成交` : `尾盘按收盘价 ${buyPrice} 成交`}`,
      grade: g.grade, // 信号强度：strong=强信号（满仓） / weak=弱信号（半仓）
      sigBody: g.sigBody, // 触发日实体涨幅%（14:45 口径优先）
      sigVolX: g.sigVolX, // 触发日量能倍数（前60日均量）
      shares,
      cost: +(shares * buyPrice).toFixed(2),
      actionLow: +big.low.toFixed(2), // 防守线＝大阳线最低价（破位止损）
      defend: zonePx,                  // 击球区上沿（买入触发价）
      bigLow: +big.low.toFixed(2),
      restorePx: zonePx,
      status: 'open',
      trailLine: null, // 移动止损线：浮盈日抬升至成本+当日涨幅×50%，只升不降
      peakPct: 0
    };
    let exitIdx = -1;
    let exitReason = null;
    let pending = null; // 已成立但因封死跌停无法成交的卖出信号（顺延待执行）
    let histHigh = null; // 已收盘K线的区间最高价（不含买入当日与当日，判定用）
    for (let u = t + 1; u < n; u++) {
      if (pending) {
        const fill = deferredFillPrice(rows, u);
        if (fill == null) continue; // 仍全天跌停 → 继续顺延
        exitIdx = u;
        exitReason = pending.reason;
        tr.exitPrice = +fill.toFixed(2);
        tr.deferredFrom = pending.date;
        break;
      }
      const reason = checkExitDay(rows, u, tr, R, histHigh);
      if (!reason) {
        // 当日已收盘：只有收盘价高于成本（确认已产生浮盈）的K线才纳入理论浮盈基准
        if (rows[u].close > tr.buyPrice && (histHigh == null || rows[u].high > histHigh)) histHigh = rows[u].high;
        continue;
      }
      if (limitLocked(rows, u)) { // 收盘封死跌停卖不出去 → 保留卖出意图顺延
        pending = { reason, date: rows[u].date };
        tr.exitPrice = null;
        if (rows[u].close > tr.buyPrice && (histHigh == null || rows[u].high > histHigh)) histHigh = rows[u].high;
        continue;
      }
      exitIdx = u;
      exitReason = reason;
      break;
    }
    tr.peakPct = +tr.peakPct.toFixed(2);
    if (exitIdx >= 0) {
      tr.status = 'closed';
      tr.sellIdx = exitIdx;
      tr.sellDate = rows[exitIdx].date;
      tr.sellPrice = +(tr.exitPrice != null ? tr.exitPrice : rows[exitIdx].close).toFixed(2); // 盘中触发按条件单动态价成交；时间止损按收盘价
      tr.holdDays = exitIdx - t;
      // 计入交易成本：佣金万1（单笔最低5元）+ 卖出印花税千0.5
      const proceeds = feeRound(sellProceeds(tr.shares, tr.sellPrice));
      const costAmt = feeRound(buyCost(tr.shares, tr.buyPrice));
      tr.pnl = +(proceeds - costAmt).toFixed(2);
      tr.pnlPct = +((proceeds / costAmt - 1) * 100).toFixed(2);
      tr.exit = exitReason;
      tr.sellReason = exitDetail(rows, exitIdx, tr, R) + (tr.deferredFrom ? `（原卖出信号日 ${tr.deferredFrom} 收盘封死跌停卖不出去，顺延至 ${rows[exitIdx].date} 才成交）` : '');
      trades.push(tr);
      k = exitIdx + 1;
    } else {
      tr.holdDays = (n - 1) - t;
      tr.pnlPct = +pctChg(rows[n - 1].close, tr.buyPrice).toFixed(2);
      tr.pnl = +((rows[n - 1].close - tr.buyPrice) * tr.shares).toFixed(2);
      trades.push(tr);
      break; // 最后一笔持仓中，数据结束
    }
  }
  return { trades, skippedHigh };
}

// 通用回放：逐个交易日调用 detect(rows, i) 判断是否出手（返回 null = 不买）
// detect 返回 { reason, defend?, bigDate? } 表示在 rows[i] 买入；buyPriceFn 可指定买入价（默认收盘价）
// exitFn 可选：自定义退出策略（返回 { exit, price } 或 null），提供时替代通用的条件止盈止损
//   连续跌停战法用 exitNextDay（次日必卖）；未提供则按三阴同款条件止盈止损逐日判定
function simulateByEngine(rows, R, meta, detect, buyPriceFn, exitFn) {
  const trades = [];
  let skippedHigh = 0;
  const n = rows.length;
  let i = 1;
  while (i < n) {
    const sig = detect(rows, i);
    if (!sig) { i++; continue; }
    const a = rows[i];
    const price = buyPriceFn ? buyPriceFn(rows, i, sig) : a.close;
    if (!(price > 0)) { i++; continue; }
    const shares = Math.floor(R.capital / price / 100) * 100;
    if (shares < 100) { skippedHigh++; i++; continue; }
    const tr = {
      code: meta.code,
      name: meta.name || meta.code,
      strategyId: meta.strategyId,
      strategyName: meta.strategyName,
      bigDate: sig.bigDate || null,
      buyIdx: i,
      buyDate: a.date,
      buyPrice: price,
      buyMode: sig.buyMode || 'close', // 成交方式：open=开盘价买入 / close=收盘价买入
      buyReason: sig.reason,
      shares,
      cost: +(shares * price).toFixed(2),
      actionLow: sig.actionLow != null ? sig.actionLow : a.low,
      defend: sig.defend != null ? sig.defend : a.low,
      status: 'open',
      trailLine: null, // 移动止损线：浮盈日抬升至成本+当日涨幅×50%，只升不降
      peakPct: 0
    };
    let exitIdx = -1;
    let exitReason = null;
    let pending = null; // 已成立但因封死跌停无法成交的卖出信号（顺延待执行）
    let histHigh = null; // 已收盘K线的区间最高价（不含买入当日与当日，判定用）
    for (let u = i + 1; u < n; u++) {
      if (pending) {
        const fill = deferredFillPrice(rows, u);
        if (fill == null) continue; // 仍全天跌停 → 继续顺延
        exitIdx = u;
        exitReason = pending.reason;
        tr.exitPrice = +fill.toFixed(2);
        tr.deferredFrom = pending.date;
        break;
      }
      let reason;
      if (exitFn) { // 自定义退出策略（连续跌停：次日必卖，不参与浮盈止盈体系）
        const hit = exitFn(rows, u, tr, R);
        if (hit) { tr.exitPrice = +hit.price.toFixed(2); reason = hit.exit; } else reason = null;
      } else {
        reason = checkExitDay(rows, u, tr, R, histHigh);
      }
      if (!reason) {
        // 当日已收盘：只有收盘价高于成本（确认已产生浮盈）的K线才纳入理论浮盈基准
        if (rows[u].close > tr.buyPrice && (histHigh == null || rows[u].high > histHigh)) histHigh = rows[u].high;
        continue;
      }
      if (limitLocked(rows, u)) { // 收盘封死跌停卖不出去 → 保留卖出意图顺延
        pending = { reason, date: rows[u].date };
        tr.exitPrice = null;
        if (rows[u].close > tr.buyPrice && (histHigh == null || rows[u].high > histHigh)) histHigh = rows[u].high;
        continue;
      }
      exitIdx = u;
      exitReason = reason;
      break;
    }
    tr.peakPct = +tr.peakPct.toFixed(2);
    if (exitIdx >= 0) {
      tr.status = 'closed';
      tr.sellIdx = exitIdx;
      tr.sellDate = rows[exitIdx].date;
      tr.sellPrice = +(tr.exitPrice != null ? tr.exitPrice : rows[exitIdx].close).toFixed(2); // 盘中触发按条件单动态价成交；时间止损按收盘价
      tr.holdDays = exitIdx - i;
      // 计入交易成本：佣金万1（单笔最低5元）+ 卖出印花税千0.5
      const proceeds = feeRound(sellProceeds(tr.shares, tr.sellPrice));
      const costAmt = feeRound(buyCost(tr.shares, tr.buyPrice));
      tr.pnl = +(proceeds - costAmt).toFixed(2);
      tr.pnlPct = +((proceeds / costAmt - 1) * 100).toFixed(2);
      tr.exit = exitReason;
      tr.sellReason = exitDetail(rows, exitIdx, tr, R) + (tr.deferredFrom ? `（原卖出信号日 ${tr.deferredFrom} 收盘封死跌停卖不出去，顺延至 ${rows[exitIdx].date} 才成交）` : '');
      trades.push(tr);
      i = exitIdx + 1;
    } else {
      tr.holdDays = (n - 1) - i;
      tr.pnlPct = +pctChg(rows[n - 1].close, tr.buyPrice).toFixed(2);
      tr.pnl = +((rows[n - 1].close - tr.buyPrice) * tr.shares).toFixed(2);
      trades.push(tr);
      break;
    }
  }
  return { trades, skippedHigh };
}

// 汇总统计
function summarize(trades) {
  const closed = trades.filter((t) => t.status === 'closed');
  const open = trades.filter((t) => t.status === 'open');
  const win = closed.filter((t) => t.pnl > 0);
  const loss = closed.filter((t) => t.pnl <= 0);
  const grossWin = win.reduce((s, t) => s + t.pnl, 0);
  const grossLoss = Math.abs(loss.reduce((s, t) => s + t.pnl, 0));
  const totalPnl = closed.reduce((s, t) => s + t.pnl, 0);
  const exitDist = {};
  for (const t of closed) exitDist[t.exit] = (exitDist[t.exit] || 0) + 1;
  const avg = (arr, f) => (arr.length ? arr.reduce((s, x) => s + f(x), 0) / arr.length : 0);
  return {
    count: trades.length,
    closed: closed.length,
    open: open.length,
    win: win.length,
    loss: loss.length,
    winRate: closed.length ? +((win.length / closed.length) * 100).toFixed(1) : null,
    avgWinPct: +avg(win, (t) => t.pnlPct).toFixed(2),
    avgLossPct: +avg(loss, (t) => t.pnlPct).toFixed(2),
    totalPnl: +totalPnl.toFixed(2),
    profitFactor: grossLoss ? +(grossWin / grossLoss).toFixed(2) : (grossWin ? null : 0),
    expectancy: closed.length ? +(totalPnl / closed.length).toFixed(2) : 0,
    avgHoldDays: +avg(closed, (t) => t.holdDays).toFixed(1),
    maxWinPct: closed.length ? Math.max(...closed.map((t) => t.pnlPct)) : 0,
    maxLossPct: closed.length ? Math.min(...closed.map((t) => t.pnlPct)) : 0,
    openPnl: +open.reduce((s, t) => s + t.pnl, 0).toFixed(2),
    exitDist
  };
}

// ===== 每日出手限额（收紧出手频率）=====
// 同一买入日内按「当日实体强度」降序排列，只保留前 limit 笔：
//   实体强度＝触发日涨幅（收盘/开盘-1）；盘中 14:45 即可算出，因此排序在尾盘 10 分钟内就能定下来，
//   剩下的时间足够挂单准备。强度弱的信号优先放弃（回测：收阴触发胜率 33%、大阳触发胜率 92%）。
// 会就地写入 dayRank（当日排名）与 daySignalCount（当日信号总数），供前端展示。
function applyDailyLimit(plans, limit = 3) {
  const byDay = new Map();
  for (const p of plans) {
    if (!p.buyDate) continue;
    if (!byDay.has(p.buyDate)) byDay.set(p.buyDate, []);
    byDay.get(p.buyDate).push(p);
  }
  const kept = [];
  const dropped = [];
  for (const [date, arr] of byDay) {
    void date;
    // 先触及先买：保留信号生成顺序（不再按当日实体强度排序——收盘实体开盘时不可知，属未来函数）
    // 但生成顺序来自全市场K线的遍历顺序，数据源每次返回的代码顺序可能不同，
    // 会让同一天的名额分配在重算时互换（历史成交因此「凭空消失/出现」）→ 先按确定性键排序：
    // ① 开盘即成交（open）优先，② 再按代码升序兜底，保证任何一次重算结果完全一致
    arr.sort((a, b) => {
      const ga = a.buyMode === 'open' ? 0 : 1;
      const gb = b.buyMode === 'open' ? 0 : 1;
      if (ga !== gb) return ga - gb;
      return String(a.code || '') < String(b.code || '') ? -1 : String(a.code || '') > String(b.code || '') ? 1 : 0;
    });
    arr.forEach((p, i) => {
      p.dayRank = i + 1;
      p.daySignalCount = arr.length;
      if (i < limit) kept.push(p);
      else dropped.push(p);
    });
  }
  return { kept, dropped, limit, days: byDay.size };
}

// ===== 组合账户回放（真实资金约束 + 复利）=====
// plans：独立回放得到的交易计划（含 buyDate/buyPrice/sellDate/sellPrice/_rows）
// 口径：起始 initial 元，从 startDate 起建仓；最多同时持 maxPos 只；单只上限 posPct × 当日账户权益
//       （方案B分级：强信号满仓 posPct、弱信号减半，见 signalGrade）；
//       先处理当日卖出（释放资金与仓位）、再处理当日买入（收盘价成交）；剩余现金不计息
//       买卖现金均扣交易费用（佣金万 1 双边、单笔最低 5 元 + 印花税千 0.5 卖出）
function simulateAccount(plans, opts = {}) {
  const initial = opts.initial != null ? opts.initial : 100000;
  const maxPos = opts.maxPos != null ? opts.maxPos : 10;
  const posPct = opts.posPct != null ? opts.posPct : 0.1;
  const startDate = opts.startDate || '2026-01-01';
  const valid = plans
    .filter((p) => p && p.buyDate && p.buyPrice > 0 && p.buyDate >= startDate && p.code)
    .map((p, i) => ({ ...p, __key: `${p.code}#${i}#${p.buyDate}` }));

  // 每股收盘价查询表（date → close），停牌/无当日K线时回退到最近一个交易日
  const closeMaps = new Map();
  for (const p of valid) {
    if (closeMaps.has(p.code) || !p._rows) continue;
    const m = new Map();
    for (const r of p._rows) m.set(r.date, r.close);
    closeMaps.set(p.code, m);
  }
  const closeCache = new Map();
  const closeOn = (code, date) => {
    const ck = `${code}|${date}`;
    if (closeCache.has(ck)) return closeCache.get(ck);
    const m = closeMaps.get(code);
    let val = null;
    if (m && m.size) {
      if (m.has(date)) val = m.get(date);
      else {
        let bestDate = null;
        for (const d of m.keys()) if (d <= date && (bestDate == null || d > bestDate)) bestDate = d;
        val = bestDate != null ? m.get(bestDate) : null;
      }
    }
    closeCache.set(ck, val);
    return val;
  };

  const dates = [...new Set(valid.flatMap((p) => [p.buyDate, p.sellDate]).filter(Boolean))].sort();
  const byBuy = new Map();
  const bySell = new Map();
  for (const p of valid) {
    if (!byBuy.has(p.buyDate)) byBuy.set(p.buyDate, []);
    byBuy.get(p.buyDate).push(p);
    if (p.sellDate) {
      if (!bySell.has(p.sellDate)) bySell.set(p.sellDate, []);
      bySell.get(p.sellDate).push(p);
    }
  }

  let cash = initial;
  const held = new Map();        // __key → { plan, shares, equityAtBuy, positionPct }
  const heldCodes = new Set();   // 同一股票同时只持一笔
  const closedList = [];
  let skippedFull = 0;
  let skippedCash = 0;
  let skippedDup = 0;
  const skipLog = []; // 跳过明细：哪天、哪只、什么原因（仓位满 / 资金不足 / 同股重复），供前端展示
  const skipName = (p) => p.name || p.code;
  let peakEquity = initial;
  let maxDrawdown = 0;

  const equityOn = (date) => {
    let v = cash;
    for (const h of held.values()) {
      const c = closeOn(h.plan.code, date);
      if (c != null) v += h.shares * c;
    }
    return v;
  };

  for (const date of dates) {
    // 1) 当日卖出：释放资金与仓位
    for (const p of bySell.get(date) || []) {
      const h = held.get(p.__key);
      if (!h) continue;                                  // 该计划未成交（仓位满/资金不足）
      const proceeds = feeRound(sellProceeds(h.shares, p.sellPrice));
      cash += proceeds;
      held.delete(p.__key);
      heldCodes.delete(p.code);
      const pnl = +(proceeds - h.cost).toFixed(2);
      const { _rows, ...base } = p;
      void _rows;
      closedList.push({
        ...base,
        shares: h.shares,
        cost: +h.cost.toFixed(2),
        equityAtBuy: +h.equityAtBuy.toFixed(2),
        positionPct: h.positionPct,
        pnl,
        pnlPct: +((proceeds / h.cost - 1) * 100).toFixed(2),
        pnlOnEquity: +((pnl / h.equityAtBuy) * 100).toFixed(2),
        status: 'closed'
      });
    }
    // 2) 当日买入：仓位与资金双重约束，单只 ≤ 当日权益 × posPct（方案B分级：强信号满仓 posPct、弱信号半仓 posPct/2）
    for (const p of byBuy.get(date) || []) {
      if (heldCodes.has(p.code)) { skippedDup++; skipLog.push({ date, code: p.code, name: skipName(p), reason: '同一股票已持仓中' }); continue; }
      if (held.size >= maxPos) { skippedFull++; skipLog.push({ date, code: p.code, name: skipName(p), reason: `仓位已满（${maxPos}/${maxPos}）` }); continue; }
      const equity = equityOn(date);
      const cap = posPct; // 全满仓：不再按信号强弱减半（强弱分级依赖收盘实体，属未来函数）
      const budget = Math.min(cash, equity * cap);
      let shares = Math.floor(budget / p.buyPrice / 100) * 100;
      let cost = feeRound(buyCost(shares, p.buyPrice));
      while (shares >= 100 && cost > cash + 1e-9) {
        shares -= 100;
        cost = feeRound(buyCost(shares, p.buyPrice));
      }
      if (shares < 100) { skippedCash++; skipLog.push({ date, code: p.code, name: skipName(p), reason: `资金不足（可用 ${cnyNum(budget)}，买 100 股需 ${cnyNum(buyCost(100, p.buyPrice))}）` }); continue; }
      cash = +(cash - cost).toFixed(2);
      held.set(p.__key, {
        plan: p,
        shares,
        cost,
        equityAtBuy: equity,
        positionPct: +(((shares * p.buyPrice) / equity) * 100).toFixed(2)
      });
      heldCodes.add(p.code);
    }
    const eq = equityOn(date);
    if (eq > peakEquity) peakEquity = eq;
    const dd = peakEquity > 0 ? ((peakEquity - eq) / peakEquity) * 100 : 0;
    if (dd > maxDrawdown) maxDrawdown = dd;
  }

  // 期末持仓：按最新交易日（各股K线最后一日）市值估值
  let lastDate = startDate;
  for (const p of valid) {
    const rs = p._rows || [];
    const d = rs.length ? rs[rs.length - 1].date : null;
    if (d && d > lastDate) lastDate = d;
  }
  if (!lastDate && dates.length) lastDate = dates[dates.length - 1];
  const holdings = [...held.values()].map((h) => {
    const px = closeOn(h.plan.code, lastDate);
    const price = px != null ? px : h.plan.buyPrice;
    const { _rows, ...base } = h.plan;
    void _rows;
    return {
      ...base,
      shares: h.shares,
      cost: +h.cost.toFixed(2),
      marketPrice: +price.toFixed(2),
      marketValue: +(h.shares * price).toFixed(2),
      equityAtBuy: +h.equityAtBuy.toFixed(2),
      positionPct: h.positionPct,
      pnl: +(h.shares * price - h.cost).toFixed(2),
      pnlPct: +((price / (h.cost / h.shares) - 1) * 100).toFixed(2),
      status: 'open'
    };
  });

  const marketValue = +holdings.reduce((s, h) => s + h.marketValue, 0).toFixed(2);
  const equity = +(cash + marketValue).toFixed(2);
  const realizedPnl = +closedList.reduce((s, t) => s + t.pnl, 0).toFixed(2);
  const unrealizedPnl = +holdings.reduce((s, h) => s + h.pnl, 0).toFixed(2);
  const win = closedList.filter((t) => t.pnl > 0).length;
  const loss = closedList.filter((t) => t.pnl <= 0).length;

  return {
    initial,
    maxPos,
    posPct: Math.round(posPct * 1000) / 10,
    startDate,
    lastDate,
    equity,
    cash: +cash.toFixed(2),
    marketValue,
    invested: +(marketValue / equity * 100 || 0).toFixed(1),
    pnl: +(equity - initial).toFixed(2),
    returnPct: +(((equity - initial) / initial) * 100).toFixed(2),
    realizedPnl,
    unrealizedPnl,
    closed: closedList.length,
    open: holdings.length,
    win,
    loss,
    winRate: closedList.length ? +((win / closedList.length) * 100).toFixed(1) : null,
    maxDrawdown: +maxDrawdown.toFixed(2),
    skipped: { full: skippedFull, cash: skippedCash, dup: skippedDup },
    skipLog: skipLog.sort((a, b) => (a.date < b.date ? 1 : -1)),
    trades: closedList.sort((a, b) => (a.sellDate < b.sellDate ? 1 : -1)),
    holdings
  };
}

module.exports = { TRADE_RULES, EXIT_TEXT, simulateTrades, simulateByEngine, simulateAccount, summarize, applyDailyLimit, checkExitDay, exitDetail, exitNextDay, signalGrade, trailPctFor, buyFee, sellFee, buyCost, sellProceeds };
