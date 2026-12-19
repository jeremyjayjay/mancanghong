'use strict';

// 龙头弱转强战法 v4（断板首阴口径）：
// 选股：近 20 日曾为当日最高标（最高连板数并列第一或差 1 板），且高度 ≥3 连板
// 断板：最近一次涨停即连板结束，断板发生在近 6 个交易日内
// 首阴：断板后第一根阴线（收盘 < 开盘），且不能是跌停（跌幅 ≤ -9.5% 直接作废）
// 出手：首阴次日高开 ≥0.5%，且盘中未大幅走弱（最低价不低于开盘价 -3%）→ 开盘价附近买入
//   回测（3053 只主板 / 1.6 年 / 每日限 3 笔 / 最多持 2 只单只 50%）：40 笔、胜率 69.2%、
//   平均 +5.85%、全部区间 +147.51%（回撤 16.66%）、近一年 +36.07%
// 卖出：涨停继续持有；首个不涨停日减半；剩余跌破 5 日线/放量滞涨清仓；跌破首阴最低硬止损
//   模拟引擎为整仓口径：actionLow = 首阴最低价，配合移动止盈 + 10 日线止盈 + 时间止损
const pctChg = (a, b) => (b ? ((a - b) / b) * 100 : 0);
const isLimitUp = (bar, prev) => !!(prev && prev.close > 0 && pctChg(bar.close, prev.close) >= 9.5 && bar.close >= bar.high * 0.995);

// opts: { today, quote: { open, price, low }, topBoard: 当日全市场最高连板（用于判断曾为最高标） }
function dragonWeak(rows, p, opts = {}) {
  const boardMin = p.boardMin != null ? p.boardMin : 3;
  const maxBreakDays = p.maxBreakDays || 6;
  const gapMin = p.gapMin != null ? p.gapMin : 0.5;
  const dipTol = p.dipTol != null ? p.dipTol : 3;
  if (!rows || rows.length < 6) return null;
  const today = opts.today || null;
  const lastRow = rows[rows.length - 1];
  const isToday = !!(today && lastRow && String(lastRow.date) === today);
  const base = isToday ? rows.slice(0, -1) : rows; // 今日之前完整收盘序列
  if (base.length < 5) return null;

  // ① 最近一次涨停日 = 最后一个连板日
  let lastLU = -1;
  for (let k = base.length - 1; k > 0; k--) {
    if (isLimitUp(base[k], base[k - 1])) { lastLU = k; break; }
  }
  if (lastLU < 0) return null;
  // 连板高度
  let boards = 0;
  for (let k = lastLU; k > 0; k--) {
    if (isLimitUp(base[k], base[k - 1])) boards += 1;
    else break;
  }
  if (boards < boardMin) return null;
  // 断板必须发生在近 maxBreakDays 个交易日内
  const sinceBreak = base.length - 1 - lastLU;
  if (sinceBreak > maxBreakDays) return null;
  // 曾为当日最高标（调用方传入当日全市场最高连板；缺失时按通过处理）
  const topBoard = opts.topBoard != null ? opts.topBoard : null;
  if (topBoard != null && boards < topBoard - 1) return null;

  // ② 首阴：断板后第一根阴线，不能跌停
  let yin = -1;
  for (let k = lastLU + 1; k < base.length; k++) {
    const chg = pctChg(base[k].close, base[k - 1].close);
    if (chg <= -9.5) return null; // 跌停 → 结构作废
    if (base[k].close < base[k].open) { yin = k; break; }
  }
  if (yin < 0) return null;
  // 出手只能是首阴的次日
  if (isToday && yin !== base.length - 1) return null;

  const prevClose = base[base.length - 1].close;
  const yinLow = +base[yin].low.toFixed(2);
  const breakDate = base[lastLU].date;
  const yinDate = base[yin].date;
  const head = [
    `${boards} 连板高标（${breakDate} 断板）`,
    `${yinDate} 首阴 ${base[yin].close.toFixed(2)}（跌 ${pctChg(base[yin].close, base[yin - 1].close).toFixed(2)}%，非跌停）`
  ];

  const price = opts.quote && opts.quote.price > 0 ? opts.quote.price : (isToday && lastRow.close > 0 ? lastRow.close : null);
  const open = opts.quote && opts.quote.open > 0 ? opts.quote.open : (isToday && lastRow.open > 0 ? lastRow.open : null);
  const low = opts.quote && opts.quote.low > 0 ? opts.quote.low : (isToday && lastRow.low > 0 ? lastRow.low : null);

  if (price != null && open != null) {
    const gap = pctChg(open, prevClose);
    const weak = low != null && low < open * (1 - dipTol / 100);
    if (gap >= gapMin && !weak) {
      return {
        stage: 'action',
        score: Math.min(97, Math.round(86 + Math.min(boards, 6) * 1.2 + Math.min(gap, 5))),
        gap: +gap.toFixed(2),
        price: +price.toFixed(2),
        open: +open.toFixed(2),
        prevClose: +prevClose.toFixed(2),
        boards,
        breakDate,
        yinDate,
        reason: [
          ...head,
          `今日高开 +${gap.toFixed(2)}%（开 ${open.toFixed(2)} / 昨收 ${prevClose.toFixed(2)}），盘中未破开盘价 -${dipTol}% → 弱转强，开盘价附近买入`,
          `防守参考首阴最低 ${yinLow}（跌破＝弱转强失败）`
        ],
        tags: [`${boards}连板高标`, '断板首阴', `高开${gap.toFixed(1)}%`, '弱转强'],
        defense: yinLow,
        actionLow: yinLow
      };
    }
    return {
      stage: 'watch',
      score: Math.min(88, Math.round(58 + Math.min(boards, 6) * 2 + Math.min(Math.max(gap, 0), 4))),
      gap: +gap.toFixed(2),
      price: +price.toFixed(2),
      open: +open.toFixed(2),
      prevClose: +prevClose.toFixed(2),
      boards,
      breakDate,
      yinDate,
      defense: yinLow,
      reason: [
        ...head,
        gap < gapMin
          ? `今日开盘 ${open.toFixed(2)}（高开 ${gap.toFixed(2)}%，未达 +${gapMin}%）→ 留观察池等待高开`
          : `今日高开 +${gap.toFixed(2)}%，但盘中最低 ${low != null ? low.toFixed(2) : '--'} 已跌破开盘价 -${dipTol}% → 视为走弱，不出手`
      ],
      tags: [`${boards}连板高标`, '断板首阴', gap < gapMin ? '待高开' : '高开但走弱']
    };
  }

  // 非交易时段 / 无行情：只给观察结论
  return {
    stage: 'watch',
    score: Math.min(86, Math.round(56 + Math.min(boards, 6) * 2)),
    prevClose: +prevClose.toFixed(2),
    boards,
    breakDate,
    yinDate,
    defense: yinLow,
    reason: [...head, `等待次日高开 ≥ +${gapMin}% 且盘中不走弱（不破开盘价 -${dipTol}%）确认`],
    tags: [`${boards}连板高标`, '断板首阴', '待次日高开']
  };
}

module.exports = { dragonWeak };
