'use strict';

// 三阴不破阳战法（全市场主板扫描）：
// 大阳：近 lookbackDays 日内出现涨停大阳线（涨幅 ≥9.5% 且收盘 = 最高；实体 ≥5%、高开 ≤2%）
// 回调：大阳之后允许先出阳线（不要求连续阴线），不得再涨停；
//       必须至少跌破大阳实体 30% 回撤位（深回撤），防守底线为假破位容忍——收盘跌破大阳线最低价仅标记，
//       连续两日收盘仍低于才结构作废（盘中破位/单日破位收回不算，妖股 V 型假破位是常态）
// 观察池：深回撤后最新一根为阴线（最近一根阴线量能非回调段最高即算缩量）或为阳线但收盘未站上 5 日线——未站上不出手，保留观察池
// 出手池：深回撤后出现阳线且收盘站上 5 日线（不再要求反包阴线实体），当日出手（午后 13:30 后确认）——说明结束阴跌走势；
//         未站上 5 日线的阳线不出手（不出手也不剔除，继续留在观察池等待）；出手日次日自动移出
// 结果跟踪（计入综合胜率，不在池内显示）：出手后收盘涨过出手日收盘 = 兑现（胜）；
//         跌破出手阳线最低价且当日收盘仍未收回 = 止损（负）——日K近似：以收盘是否站回出手阳线最低价为准
const pctChg = (a, b) => (b ? ((a - b) / b) * 100 : 0);
const isYin = (r) => r.close < r.open;

// 单根K线是否为涨停大阳：涨幅 ≥ limitUpPct 且收在最高（涨停板）+ 长实体 + 不大幅高开
function isBigBar(bar, prev, p) {
  if (!prev || !prev.close || !bar || bar.close == null) return false;
  const dayPct = pctChg(bar.close, prev.close);
  const bodyPct = pctChg(bar.close, bar.open);
  const gapPct = pctChg(bar.open, prev.close);
  const limitUpPct = p.limitUpPct != null ? p.limitUpPct : 9.5;
  const limitUp = dayPct >= limitUpPct && bar.close >= bar.high * 0.995;
  return limitUp && bodyPct >= (p.bigPct || 5) && gapPct <= (p.maxGap != null ? p.maxGap : 2) && bar.close > bar.open;
}

// 最近的涨停大阳线索引（startIdx 起，从新到旧找第一根；找不到返回 -1）
function findBigBarFrom(rows, startIdx, p, lookback) {
  const i = rows.length - 1;
  for (let k = Math.min(startIdx, i); k >= Math.max(1, i - lookback); k--) {
    if (isBigBar(rows[k], rows[k - 1], p)) return k;
  }
  return -1;
}

// 仅判断「近 lookbackDays 日内存在涨停大阳线」（用于跟踪集合，不要求回调完成）
function recentBigBar(rows, p) {
  const lookback = p.lookbackDays || 10;
  const idx = findBigBarFrom(rows, rows.length - 1, p, lookback);
  return idx >= 0 ? rows[idx].date : null;
}

// 保留兼容旧名（外部引用 findBigBar）
const findBigBar = (rows, p) => findBigBarFrom(rows, rows.length - 2, p, p.lookbackDays || 10);

// 在 (bj, i] 区间内寻找回调结构：返回 { broken, actionIdx, gapBreak, zonePx, shadeCount, lowest, yins, lastYinIdx, watchOk, segMaxVol }
//   broken: 大阳后再涨停 / 连续两日收盘低于大阳线最低价 → 结构作废（单日收盘破位后收回不算）
//   zonePx: 击球区上沿 = 大阳线最低价 ×(1+zonePct%)；回调中任一日最低价回落到这里即进入击球区
//   actionIdx: 首个「缩量回调完成（≥shadeDays 根阴线 + 最近一根阴线量能非段内最高）且最低价触及击球区」的索引
//   gapBreak: 触发日开盘已在大阳线最低价下方（跳空击穿击球区）→ 不接
//   segMaxVol: 回调段（大阳次日至今）的最高成交量
//   watchOk: 最近一根阴线量能不是回调段最高量（观察池条件）
function locate(rows, bj, i, p) {
  const big = rows[bj];
  const sd = p.shadeDays || 2;
  const retrPct = p.retrPct != null ? p.retrPct : 30;
  const zonePct = p.zonePct != null ? p.zonePct : 2;
  const zonePx = +(big.low * (1 + zonePct / 100)).toFixed(2);
  const defendLine = big.close - (big.close - big.open) * (retrPct / 100);
  let shadeCount = 0;
  let deep = false;
  let lowest = null;
  const yins = [];
  let segMaxVol = 0; // 回调段最高成交量（大阳次日累计至当前判定K线的前一根）
  let closeBroken = false; // 前一日收盘是否已跌破大阳线最低价（假破位容忍：连续两日收盘破位才作废）
  // 缩量口径：最近一根阴线（触发日之前最近的一根下跌K线）的量能不是回调段最高量即算缩量
  // ——不要求小于大阳当日量能：大阳地量板后的放量洗盘，只要最后一根阴线不是段内最放量那根，也视为抛压衰竭
  const shrunk = () => {
    if (yins.length < sd) return false;
    return rows[yins[yins.length - 1]].volume < segMaxVol;
  };
  const broken = () => ({ broken: true, actionIdx: -1, gapBreak: false, zonePx, shadeCount, deep, lowest, yins, lastYinIdx: -1, watchOk: false, segMaxVol });
  for (let k = bj + 1; k <= i; k++) {
    if (isBigBar(rows[k], rows[k - 1], p)) return broken();
    // 防守底线（假破位容忍）：收盘跌破大阳线最低价 → 标记；连续两日收盘仍低于才作废（盘中破位/单日破位收回不算）
    if (rows[k].close < big.low && closeBroken) return broken();
    closeBroken = rows[k].close < big.low;
    if (rows[k].low <= defendLine) deep = true; // 已回撤到 retrPct 位或更深
    lowest = lowest == null ? rows[k].low : Math.min(lowest, rows[k].low);
    // 击球区触发：缩量与阴线根数只看触发日之前的回调段（当日量能盘中未定，不能用）
    if (rows[k].low <= zonePx && shrunk()) {
      return {
        broken: false, actionIdx: k, gapBreak: rows[k].open < big.low, zonePx,
        shadeCount, deep, lowest, yins: [...yins],
        lastYinIdx: yins[yins.length - 1], watchOk: true, segMaxVol
      };
    }
    if (isYin(rows[k])) { shadeCount++; yins.push(k); }
    if (rows[k].volume > segMaxVol) segMaxVol = rows[k].volume; // 当前K线计入回调段（作为后续K线的对比基准）
  }
  const lastYinIdx = yins.length ? yins[yins.length - 1] : -1;
  return { broken: false, actionIdx: -1, gapBreak: false, zonePx, shadeCount, deep, lowest, yins, lastYinIdx, watchOk: shrunk(), segMaxVol };
}

// opts.confirmToday：当日（最新一根K线）是否已到尾盘确认时点 14:45（盘后/非交易日为 true）
// 买入＝击球区：击球区上沿 = 大阳线最低价 ×(1+zonePct%)（默认 +2%）
//   出手池：最新一日最低价回落进入击球区，且回调段已完成（≥shadeDays 根阴线 + 最近一根阴线缩量）
//           —— 不等确认阳线，价格一进击球区就出手（止损位离买入价约 2%，用小止损换上车概率）
//   观察池：结构未破、缩量回调已完成、现价距击球区 ≤ watchDistPct%（默认 8%）→ 预警，等价格回落
function sanpo(rows, p, opts = {}) {
  const i = rows.length - 1;
  if (i < 3) return null; // 最少 4 根：涨停大阳 + 回调
  const lookback = p.lookbackDays || 10; // 大阳必须出现在近 10 个交易日内，更早的自动清理出池
  const confirmToday = opts.confirmToday !== false;

  // 0) 价格门槛：最新收盘价高于 maxPrice（默认 50 元）的标的直接排除，不进观察池也不出手
  const maxPrice = p.maxPrice != null ? p.maxPrice : 50;
  if (rows[i].close > maxPrice) return null;

  // 1) 最近的涨停大阳（至少已过 1 根K线）
  const bj = findBigBarFrom(rows, i - 1, p, lookback);
  if (bj < 0) return null;
  const big = rows[bj];
  if (!(big.volume > 0)) return null;
  const bigChg = pctChg(big.close, rows[bj - 1].close);
  const bodyChg = pctChg(big.close, big.open);
  const gapChg = pctChg(big.open, rows[bj - 1].close);
  const isLimitUp = bigChg >= 9.5 && big.close >= big.high * 0.995;
  const zonePct = p.zonePct != null ? p.zonePct : 2;
  const retrPct = p.retrPct != null ? p.retrPct : 30;
  const defendLine = big.close - (big.close - big.open) * (retrPct / 100);

  // 2) 回调结构：大阳后未再涨停；未连续两日收盘跌破大阳线最低价（假破位容忍）
  const loc = locate(rows, bj, i, p);
  if (loc.broken || loc.gapBreak) return null;
  const shadeCount = loc.shadeCount;
  const lowest = loc.lowest != null ? Number(loc.lowest.toFixed(2)) : null;
  const zonePx = loc.zonePx;
  const bigText = `涨停大阳 ${big.date}：涨 ${bigChg.toFixed(2)}%（开 ${big.open.toFixed(2)} / 收 ${big.close.toFixed(2)}，实体 ${bodyChg.toFixed(2)}%、跳空 ${gapChg.toFixed(2)}%，最低 ${big.low.toFixed(2)}，量 ${big.volume} 手）${isLimitUp ? ' · 涨停板' : ''}`;
  const base = {
    bigDate: big.date,
    isLimitUp,
    shadeCount,
    bigOpen: Number(big.open.toFixed(2)),
    bigLow: Number(big.low.toFixed(2)),
    zonePx,
    zonePct,
    defense: Number(big.low.toFixed(2)),        // 防守线：大阳线最低价（跌破且收盘未收回 → 破位止损）
    deepLine: Number(defendLine.toFixed(2)),    // 深回撤位（仅展示参考）
    midpoint: null
  };
  const lastYinIdxW = loc.lastYinIdx >= 0 ? loc.lastYinIdx : -1;
  const lastYinVol = lastYinIdxW >= 0 ? rows[lastYinIdxW].volume : 0;
  const segMaxVol = loc.segMaxVol || 0;
  const volPct = segMaxVol > 0 ? (lastYinVol / segMaxVol) * 100 : 0; // 最近阴线量能 / 回调段最高量（越小越缩量）

  // 3) 击球区已触及：出手池只保留「当日」信号（次日自动移出）
  const t = loc.actionIdx;
  if (t >= 0) {
    if (t < i) return null; // 击球区已在更早的一天触及（那笔买入已发生）→ 移出池
    const a = rows[t];
    const zoneTouch = `盘中最低 ${a.low.toFixed(2)} 回落进入击球区 ${zonePx}（大阳线最低价 ${big.low.toFixed(2)} +${zonePct}%）`;
    if (!confirmToday) {
      return {
        ...base,
        stage: 'watch',
        pendingConfirm: true,
        zoneHit: true,
        zoneDistPct: 0,
        score: Math.min(88, Math.round(70 + (1 - Math.min(1, volPct / 100)) * 10)),
        actionDate: a.date,
        actionClose: Number(a.close.toFixed(2)),
        actionLow: Number(a.low.toFixed(2)),
        reason: [
          `${bigText}，随后回调 ${shadeCount} 根阴线（可夹阳线），最低下探 ${lowest}，最近一根阴线 ${lastYinIdxW >= 0 ? rows[lastYinIdxW].date : '--'} 量能 ${lastYinVol} 非回调段最高（段内最高 ${segMaxVol}）→ 缩量回调完成`,
          `今日 ${a.date} ${zoneTouch} → 已进入击球区（买入价约 ${Math.min(a.open, zonePx).toFixed(2)}，防守线 ${big.low.toFixed(2)}，止损幅度约 ${zonePct}%）`,
          '当前为盘中时段，尾盘 14:45 才做最终排序确认（每日最多 3 笔，按当日实体强度排序）→ 观察池（待确认）'
        ],
        tags: [isLimitUp ? '涨停大阳' : '大阳未破', '缩量回调', '进入击球区', '尾盘待确认']
      };
    }
    const bodyPct = a.open > 0 ? ((a.close - a.open) / a.open) * 100 : 0;
    return {
      ...base,
      stage: 'action',
      zoneHit: true,
      zoneDistPct: 0,
      score: Math.min(97, Math.round(82 + Math.min(1, Math.max(0, bodyPct) / 8) * 8 + (1 - Math.min(1, volPct / 100)) * 5)),
      actionDate: a.date,
      actionClose: Number(a.close.toFixed(2)),
      actionLow: Number(a.low.toFixed(2)),
      reason: [
        `${bigText}，随后回调 ${shadeCount} 根阴线（可夹阳线），最低下探 ${lowest}，最近一根阴线 ${lastYinIdxW >= 0 ? rows[lastYinIdxW].date : '--'} 量能 ${lastYinVol} 非回调段最高（段内最高 ${segMaxVol}）→ 缩量回调完成`,
        `${a.date} ${zoneTouch} → 击球区出手：买入价约 ${Math.min(a.open, zonePx).toFixed(2)}（收盘 ${a.close.toFixed(2)}，当日实体 ${bodyPct.toFixed(2)}%），防守线＝大阳线最低价 ${big.low.toFixed(2)}（止损幅度约 ${zonePct}%）`,
        `尾盘 14:45 按当日实体强度排序取前 3 笔（排序结果见出手池）；结果跟踪：收盘涨过买入价 = 兑现计胜，收盘跌破 ${big.low.toFixed(2)} 未收回 = 破位计负`
      ],
      tags: [isLimitUp ? '涨停大阳' : '大阳未破', '缩量回调', '进入击球区', '尾盘14:45出手']
    };
  }

  // 4) 观察池（击球区预警）：结构未破 + 缩量回调已完成 + 现价距击球区 ≤ watchDistPct%
  if (!loc.watchOk) return null; // 最近一根阴线为回调段最高量：抛压未衰竭
  const px = rows[i].close;
  const zoneDistPct = zonePx > 0 ? +(((px - zonePx) / zonePx) * 100).toFixed(2) : null;
  const watchDist = p.watchDistPct != null ? p.watchDistPct : 8;
  if (zoneDistPct == null || zoneDistPct > watchDist) return null;
  return {
    ...base,
    stage: 'watch',
    zoneHit: false,
    zoneDistPct,
    score: Math.min(79, Math.round(55 + (1 - Math.min(1, Math.max(0, zoneDistPct) / watchDist)) * 18 + (1 - Math.min(1, volPct / 100)) * 5)),
    reason: [
      bigText,
      `随后回调 ${shadeCount} 根阴线（可夹阳线），最低下探 ${lowest}，最近一根阴线 ${lastYinIdxW >= 0 ? rows[lastYinIdxW].date : '--'} 量能 ${lastYinVol} 非回调段最高（段内最高 ${segMaxVol}，为最高量的 ${volPct.toFixed(0)}%）→ 缩量回调完成`,
      `${rows[i].date} 收 ${px.toFixed(2)}，距击球区 ${zonePx} 还有 ${zoneDistPct.toFixed(2)}% → 等待价格回落进入击球区（防守线 ${big.low.toFixed(2)}）`
    ],
    tags: [isLimitUp ? '涨停大阳' : '大阳未破', '缩量回调', `距击球区${zoneDistPct.toFixed(1)}%`, '等待回落']
  };
}

// 历史回放：统计整条K线上全部击球区出手事件的胜负（与实时扫描同一口径）
//   win = 出手后某日收盘 > 买入价；loss = 跌破大阳线最低价且收盘仍未收回；pending = 尚未分出结果
function backtestWinrate(rows, p) {
  const res = { events: 0, win: 0, loss: 0, pending: 0 };
  const n = rows.length;
  const sd = p.shadeDays || 2;
  const lookback = p.lookbackDays || 10;
  const zonePct = p.zonePct != null ? p.zonePct : 2;
  const maxPrice = p.maxPrice != null ? p.maxPrice : 50;
  let k = 1;
  while (k <= n - 3) {
    if (!isBigBar(rows[k], rows[k - 1], p)) { k++; continue; }
    const big = rows[k];
    const zonePx = +(big.low * (1 + zonePct / 100)).toFixed(2);
    let t = -1;
    let nextK = -1;
    let skip = -1;
    const yins = [];
    let segMaxVol = 0; // 回调段最高量（大阳次日累计至前一根K线）
    let closeBroken = false; // 前一日收盘破位标记（连续两日收盘破位才作废）
    for (let q = k + 1; q < n; q++) {
      if (isBigBar(rows[q], rows[q - 1], p)) { nextK = q; break; }      // 新的大阳：从它重新开始
      if (q - k > lookback) break;                                      // 大阳超过 10 个交易日：不再出手
      // 防守底线（假破位容忍）：收盘跌破大阳线最低价标记，连续两日收盘破位才作废
      if (rows[q].close < big.low && closeBroken) break;
      closeBroken = rows[q].close < big.low;
      // 缩量与阴线根数只看触发日之前的回调段
      const shrunkOk = yins.length >= sd && rows[yins[yins.length - 1]].volume < segMaxVol;
      if (rows[q].low <= zonePx && shrunkOk) {
        if (rows[q].open < big.low) { skip = q; break; }                // 跳空跌破大阳线最低价：击球区失守，不接
        t = q;
        break;
      }
      if (isYin(rows[q])) yins.push(q);                                 // 小阳线不打断阴线序列
      if (rows[q].volume > segMaxVol) segMaxVol = rows[q].volume;       // 当前K线计入回调段（后续K线的对比基准）
    }
    if (t < 0) { k = nextK > 0 ? nextK : (skip > 0 ? skip + 1 : k + 1); continue; }
    const a = rows[t];
    const buyPrice = Math.min(a.open, zonePx);
    if (buyPrice > maxPrice) { k = t + 1; continue; }   // 买入价高于价格上限：不计入出手统计
    if (p.noBuyDates && p.noBuyDates.has(a.date)) { k = t + 1; continue; } // 情绪高潮期不买
    res.events++;
    let result = 'pending';
    for (let u = t + 1; u < n; u++) {
      // 破位止损：跌破大阳线最低价且收盘仍未收回（盘中收回、收盘站回上方 → 继续持有）
      const broken = rows[u].low < big.low && rows[u].close < big.low;
      if (broken) { result = 'loss'; break; }
      if (rows[u].close > buyPrice) { result = 'win'; break; }
    }
    res[result]++;
    if (result === 'pending') break;   // 数据结束仍未分出胜负，后续不再统计
    k = t + 1;
  }
  return res;
}

module.exports = { sanpo, findBigBar, recentBigBar, backtestWinrate, isBigBar };
