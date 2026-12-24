'use strict';

// 短线抓妖战法（独立战法模块）：
// 逻辑链（回测迭代后保留的唯一正收益结构，训练期/验证期一致）：
//   ① 底部倍量首板：涨停（涨幅 ≥9.5% 且收盘 = 最高）+ 量能 ≥2 倍前 60 日均量
//      + 首板前 60 日累计涨幅 ≤30%（排除高位板，只做底部启动）
//   ② 浅回调：首板后 15 个交易日内不再涨停，且收盘始终不跌破首板最低价（跌破即结构作废）
//   ③ 启动涨停：当日涨幅 ≥9.5%（收盘 = 最高）+ 量能 ≥1.2 倍前 5 日均量 + 收盘突破回调段最高价
//      → 尾盘 14:45 确认封板后按当日收盘价买入（低频、条件严苛、筛选范围窄）
// 卖出（逐日收盘判定，不设 10 日线止盈与时间止损——妖股主升浪靠移动止盈跟到趋势结束）：
//   ① 破首板：收盘跌破首板最低价 → 结构作废，按收盘价止损离场
//   ② 移动止盈（越涨越紧）：理论浮盈（收盘价高于成本的已收盘K线最高点）≥4% 后启用，
//      止盈线 = 买入价 ×(1 + 峰值浮盈% × 档位)，档位 <10%:0.85 / 10~30%:0.92 / >30%:0.98（只升不降）；
//      盘中跌破止盈线且收盘仍未收复 → 按触发价成交（跳空低开全日在下方 → 按开盘价）
// 账户：独立模拟账户，最多同时持 3 只、单只 ≤ 当日权益 1/3（见 pipeline 的 accountDefs）

const { buyCost, sellProceeds } = require('./trade');

const pctChg = (a, b) => (b ? ((a - b) / b) * 100 : 0);

// 前 n 根均量（end 不含）
function avgVol(rows, end, n) {
  const from = Math.max(0, end - n);
  const win = rows.slice(from, end);
  return win.length ? win.reduce((s, r) => s + (r.volume || 0), 0) / win.length : 0;
}

// 越涨越紧：与 trade.js 的生产口径保持一致
const trailPctFor = (peakPct) => (peakPct < 10 ? 0.85 : peakPct < 30 ? 0.92 : 0.98);

const YAOGU_DEFAULTS = {
  lookbackDays: 15, // 首板后 15 个交易日内启动才算同一波
  startMinPct: 9.5, // 首板/启动日涨幅门槛（涨停）
  startVolX: 1.2,   // 启动日量能 ≥1.2 倍前 5 日均量
  volXMin: 2,       // 首板量能 ≥2 倍前 60 日均量（倍量）
  preGainMax: 30    // 首板前 60 日累计涨幅 ≤30%（底部启动）
};

// 底部倍量首板：涨停 + 收盘 = 最高 + 倍量 + 前 60 日涨幅 ≤preGainMax
function isFirstBoard(rows, k, p) {
  if (k < 60) return false;
  const bar = rows[k];
  const prev = rows[k - 1];
  if (!prev || !(prev.close > 0) || !bar || !(bar.close > 0) || !(bar.volume > 0)) return false;
  if (pctChg(bar.close, prev.close) < p.startMinPct) return false;
  if (bar.close < bar.high * 0.995) return false;
  const vol60 = avgVol(rows, k, 60);
  if (!(vol60 > 0) || bar.volume < p.volXMin * vol60) return false;
  return pctChg(bar.close, rows[k - 60].close) <= p.preGainMax;
}

// 判定第 i 根K线是否为「启动涨停」出手日；返回信号对象或 null
function detectAt(rows, i, p) {
  if (i < 61) return null;
  const d = rows[i];
  const prev = rows[i - 1];
  if (!prev || !(prev.close > 0) || !d || !(d.close > 0)) return null;
  const dayPct = pctChg(d.close, prev.close);
  if (dayPct < p.startMinPct) return null;          // 当日必须是涨停
  if (d.close < d.high * 0.995) return null;        // 收盘 = 最高（封板）
  const vol5 = avgVol(rows, i, 5);
  const volX5 = vol5 > 0 ? d.volume / vol5 : 0;
  if (volX5 < p.startVolX) return null;             // 启动需放量

  // 最近的底部倍量首板（近 lookbackDays 个交易日内；更早的属于上一波）
  let bj = -1;
  const from = Math.max(60, i - p.lookbackDays);
  for (let k = i - 1; k >= from; k--) {
    if (isFirstBoard(rows, k, p)) { bj = k; break; }
  }
  if (bj < 0 || i - bj < 2) return null;            // 至少隔一天回调，否则是连板追高

  const big = rows[bj];
  let segHigh = 0;
  for (let k = bj + 1; k < i; k++) {
    if (rows[k].close < big.low) return null;       // 回调击穿首板最低价 → 结构作废
    if (pctChg(rows[k].close, rows[k - 1].close) >= p.startMinPct) return null; // 中途已涨停启动过
    if (rows[k].high > segHigh) segHigh = rows[k].high;
  }
  if (!(d.close > segHigh)) return null;            // 必须收盘突破回调段最高价

  const bigChg = pctChg(big.close, rows[bj - 1].close);
  const bigVolX = avgVol(rows, bj, 60) > 0 ? +(big.volume / avgVol(rows, bj, 60)).toFixed(2) : null;
  const preGain = +pctChg(big.close, rows[bj - 60].close).toFixed(1);
  const lapse = i - bj;
  const score = Math.min(97, Math.round(80 + Math.min(1, (volX5 - p.startVolX) / 1.5) * 8 + Math.min(1, Math.max(0, lapse) / 10) * 4));
  return {
    stage: 'action',
    bigIdx: bj,
    bigDate: big.date,
    bigLow: +big.low.toFixed(2),
    bigClose: +big.close.toFixed(2),
    bigChg: +bigChg.toFixed(2),
    bigVolX,
    preGain,
    buyIdx: i,
    buyDate: d.date,
    buyPrice: +d.close.toFixed(2),
    segHigh: +segHigh.toFixed(2),
    dayPct: +dayPct.toFixed(2),
    volX5: +volX5.toFixed(2),
    lapse,
    score,
    defense: +big.low.toFixed(2),
    reason: [
      `底部倍量首板 ${big.date}：涨停 +${bigChg.toFixed(2)}%（收 ${big.close.toFixed(2)}），量能 ${bigVolX} 倍前 60 日均量，首板前 60 日累计涨幅 ${preGain}%（≤${p.preGainMax}%，底部启动）`,
      `随后回调 ${lapse} 个交易日，收盘始终未跌破首板最低价 ${big.low.toFixed(2)}，中途未再涨停（浅回调结构有效），回调段最高 ${segHigh.toFixed(2)}`,
      `今日 ${d.date} 启动涨停 +${dayPct.toFixed(2)}%（收 ${d.close.toFixed(2)}、收盘 = 最高），量能 ${volX5.toFixed(2)} 倍前 5 日均量，收盘突破回调段最高价 ${segHigh.toFixed(2)} → 尾盘 14:45 确认封板后按收盘价买入`,
      `防守＝首板最低价 ${big.low.toFixed(2)}（收盘跌破即止损）；止盈＝越涨越紧移动止盈（浮盈 <10% 回吐 15%、10~30% 回吐 8%、>30% 回吐 2%）`
    ],
    tags: ['底部倍量首板', '浅回调不破', '启动涨停', '尾盘14:45出手']
  };
}

// 实时扫描：最新一根K线是否为启动涨停（当日出手）
function scanYaogu(rows, params) {
  const p = { ...YAOGU_DEFAULTS, ...(params || {}) };
  if (!rows || rows.length < 62) return null;
  return detectAt(rows, rows.length - 1, p);
}

// 历史回放：逐日找启动涨停出手，按「破首板 + 越涨越紧移动止盈」卖出，产出与 simulateTrades 同构的交易记录
function simulateYaogu(rows, params, meta, R = {}) {
  const p = { ...YAOGU_DEFAULTS, ...(params || {}) };
  const capital = R.capital || 10000;
  const trailMinPct = R.trailMinPct != null ? R.trailMinPct : 4;
  const trades = [];
  let skippedHigh = 0;
  const n = rows.length;
  let i = 61;
  while (i < n) {
    const sig = detectAt(rows, i, p);
    if (!sig) { i++; continue; }
    const buyPrice = sig.buyPrice;
    const shares = Math.floor(capital / buyPrice / 100) * 100;
    if (shares < 100) { skippedHigh++; i++; continue; }
    const tr = {
      code: meta.code,
      name: meta.name || meta.code,
      strategyId: meta.strategyId || 'yaogu',
      strategyName: meta.strategyName || '短线抓妖',
      bigDate: sig.bigDate,
      buyIdx: i,
      buyDate: rows[i].date,
      buyPrice,
      buyMode: 'close', // 启动涨停当日尾盘 14:45 确认封板后按收盘价买入
      buyReason: sig.reason.join('；'),
      shares,
      cost: +(shares * buyPrice).toFixed(2),
      actionLow: sig.bigLow, // 防守线＝首板最低价（破首板止损）
      defend: sig.bigLow,
      bigLow: sig.bigLow,
      status: 'open',
      trailLine: null,
      peakPct: 0
    };
    let exitIdx = -1;
    let exitReason = null;
    let histHigh = null; // 已收盘K线的区间最高价（收盘价高于成本的那些K线，不含当日）
    for (let u = i + 1; u < n; u++) {
      const day = rows[u];
      // 盘中当日K线尚未收定：不做卖出判定，避免价格来回波动导致「已平仓 ↔ 持仓」反复变化
      if (R.intradayDate && day.date === R.intradayDate) break;
      // ① 破首板：收盘跌破首板最低价 → 结构作废，按收盘价止损
      if (day.close < sig.bigLow) {
        exitIdx = u;
        exitReason = 'boardBreak';
        tr.exitPrice = day.close;
        break;
      }
      // ② 移动止盈：峰值只升不降，档位随浮盈收紧
      const hi = histHigh != null ? pctChg(histHigh, buyPrice) : 0;
      if (hi > tr.peakPct) tr.peakPct = hi;
      if (tr.peakPct >= trailMinPct) {
        tr.trailLine = +(buyPrice * (1 + (tr.peakPct / 100) * trailPctFor(tr.peakPct))).toFixed(2);
      }
      if (tr.trailLine != null && day.low < tr.trailLine && day.close < tr.trailLine) {
        exitIdx = u;
        exitReason = 'trailStop';
        tr.exitPrice = day.high >= tr.trailLine ? tr.trailLine : Math.min(day.open, tr.trailLine);
        break;
      }
      if (day.close > buyPrice && (histHigh == null || day.high > histHigh)) histHigh = day.high;
    }
    tr.peakPct = +tr.peakPct.toFixed(2);
    if (exitIdx >= 0) {
      tr.status = 'closed';
      tr.sellIdx = exitIdx;
      tr.sellDate = rows[exitIdx].date;
      tr.sellPrice = +(tr.exitPrice != null ? tr.exitPrice : rows[exitIdx].close).toFixed(2);
      tr.holdDays = exitIdx - i;
      // 计入交易成本：佣金万1（单笔最低5元）+ 卖出印花税千0.5
      const proceeds = +sellProceeds(tr.shares, tr.sellPrice).toFixed(2);
      const costAmt = +buyCost(tr.shares, tr.buyPrice).toFixed(2);
      tr.pnl = +(proceeds - costAmt).toFixed(2);
      tr.pnlPct = +((proceeds / costAmt - 1) * 100).toFixed(2);
      tr.exit = exitReason;
      tr.sellReason = exitReason === 'boardBreak'
        ? `收盘 ${tr.sellPrice} 跌破首板最低价 ${sig.bigLow} → 买入结构作废，按收盘价止损离场（亏损 ${tr.pnlPct}%）`
        : `最高理论浮盈（已收盘K线最高点）曾达 +${tr.peakPct}%，盘中跌破移动止盈线 ${tr.trailLine}（成本 + 理论浮盈 × ${Math.round(trailPctFor(tr.peakPct) * 100)}%，越涨越紧、只升不降）且收盘未收复 → 按 ${tr.sellPrice} 卖出锁定利润`;
      trades.push(tr);
      i = exitIdx + 1;
    } else {
      tr.holdDays = (n - 1) - i;
      tr.pnlPct = +pctChg(rows[n - 1].close, tr.buyPrice).toFixed(2);
      tr.pnl = +((rows[n - 1].close - tr.buyPrice) * tr.shares).toFixed(2);
      trades.push(tr);
      break; // 最后一笔持仓中，数据结束
    }
  }
  return { trades, skippedHigh };
}

module.exports = { YAOGU_DEFAULTS, scanYaogu, simulateYaogu, detectAt, isFirstBoard };
