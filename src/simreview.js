'use strict';

// 模拟交易周期复盘（规则引擎 + 大模型解读）
// 数据源＝pipeline 生成的 state.trades（各战法独立模拟账户的真实成交与持仓），
// 与「模拟账户」页展示的权益/逐笔成交完全同源，保证复盘数字可核对。
const llm = require('./llm');

const PERIODS = [['day', '每日复盘'], ['week', '每周复盘'], ['month', '每月复盘']];
const r2 = (v) => +Number(v || 0).toFixed(2);
const avg = (arr, f) => (arr.length ? arr.reduce((s, x) => s + f(x), 0) / arr.length : 0);

function bjToday() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

function periodRange(period, date) {
  const d = new Date(`${date}T00:00:00Z`);
  const p2 = (n) => String(n).padStart(2, '0');
  const fmt = (x) => `${x.getUTCFullYear()}-${p2(x.getUTCMonth() + 1)}-${p2(x.getUTCDate())}`;
  if (period === 'day') return { from: date, to: date, label: `${date} 当日` };
  if (period === 'week') {
    const dow = (d.getUTCDay() + 6) % 7; // 周一 = 0
    const from = new Date(d.getTime() - dow * 86400000);
    const to = new Date(from.getTime() + 6 * 86400000);
    return { from: fmt(from), to: fmt(to), label: `${fmt(from)} ~ ${fmt(to)} 当周` };
  }
  const from = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  const to = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
  return { from: fmt(from), to: fmt(to), label: `${fmt(from).slice(0, 7)} 当月` };
}

// 区间内工作日数（用于折算日均出手次数；不含节假日日历，仅剔周末）
function workdaysBetween(from, to) {
  const s = new Date(`${from}T00:00:00Z`);
  const e = new Date(`${to}T00:00:00Z`);
  const today = new Date(`${bjToday()}T00:00:00Z`);
  const end = e > today ? today : e;
  let n = 0;
  for (let t = s.getTime(); t <= end.getTime(); t += 86400000) {
    const dow = new Date(t).getUTCDay();
    if (dow !== 0 && dow !== 6) n++;
  }
  return n;
}

function review(trades, opts = {}) {
  const period = ['day', 'week', 'month'].includes(opts.period) ? opts.period : 'week';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(opts.date || '') ? opts.date : bjToday();
  const strategyId = opts.strategyId || 'all';
  const { from, to, label } = periodRange(period, date);
  const exitText = (trades && trades.exitText) || {};
  const allAccounts = (trades && (trades.accounts || ((trades.accountsByRange || {}).all))) || [];
  const accounts = strategyId === 'all' ? allAccounts : allAccounts.filter((a) => a.id === strategyId);

  const closedAll = [];
  const openAll = [];
  for (const a of accounts) {
    for (const x of a.trades || []) closedAll.push({ ...x, accountId: a.id, accountName: a.name });
    for (const x of a.holdings || []) openAll.push({ ...x, accountId: a.id, accountName: a.name });
  }
  const inRange = (d) => d && d >= from && d <= to;
  const closed = closedAll.filter((x) => inRange(x.sellDate));
  const opened = closedAll.filter((x) => inRange(x.buyDate));
  const holdings = openAll;

  const win = closed.filter((x) => x.pnl > 0);
  const loss = closed.filter((x) => x.pnl <= 0);
  const grossWin = win.reduce((s, x) => s + x.pnl, 0);
  const grossLoss = Math.abs(loss.reduce((s, x) => s + x.pnl, 0));
  const realized = closed.reduce((s, x) => s + x.pnl, 0);
  const initialSum = accounts.reduce((s, a) => s + (Number(a.initial) || 0), 0);
  const equitySum = accounts.reduce((s, a) => s + (Number(a.equity) || 0), 0);

  const byDay = new Map();
  for (const x of closed) byDay.set(x.sellDate, (byDay.get(x.sellDate) || 0) + 1);
  const maxPerDay = byDay.size ? Math.max(...byDay.values()) : 0;
  // 仓位约束跳过（仓位满 / 资金不足）：只统计本周期内的记录，skipLog 是全历史
  let skipped = 0;
  for (const a of accounts) {
    for (const s of a.skipLog || []) if (inRange(s.date)) skipped++;
  }

  // 破位止损滑点：卖出价相对防守线（大阳线 / 首板最低价）的偏离，越负说明离场越晚
  const breakRows = closed.filter((x) => (x.exit === 'break' || x.exit === 'boardBreak') && Number(x.actionLow) > 0 && Number(x.sellPrice) > 0);
  const avgBreakSlip = breakRows.length
    ? avg(breakRows, (x) => ((x.sellPrice - x.actionLow) / x.actionLow) * 100)
    : null;

  const exitDist = {};
  for (const x of closed) exitDist[x.exit] = (exitDist[x.exit] || 0) + 1;

  const byStrategy = new Map();
  for (const x of closed) {
    const id = x.strategyId || 'sanyin';
    if (!byStrategy.has(id)) byStrategy.set(id, { id, name: x.strategyName || id, closed: 0, win: 0, pnl: 0, pnlPctSum: 0, maxLoss: 0 });
    const g = byStrategy.get(id);
    g.closed += 1;
    if (x.pnl > 0) g.win += 1;
    g.pnl += x.pnl;
    g.pnlPctSum += x.pnlPct;
    g.maxLoss = Math.min(g.maxLoss, x.pnlPct);
  }

  const days = workdaysBetween(from, to);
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
    profitFactor: grossLoss > 0 ? r2(grossWin / grossLoss) : (grossWin > 0 ? null : 0),
    expectancy: closed.length ? r2(realized / closed.length) : 0,
    avgWinPct: r2(avg(win, (x) => x.pnlPct)),
    avgLossPct: r2(avg(loss, (x) => x.pnlPct)),
    avgHoldWin: r2(avg(win, (x) => x.holdDays)),
    avgHoldLoss: r2(avg(loss, (x) => x.holdDays)),
    maxWin: win.length ? r2(Math.max(...win.map((x) => x.pnlPct))) : 0,
    maxLoss: loss.length ? r2(Math.min(...loss.map((x) => x.pnlPct))) : 0,
    maxLossMoney: loss.length ? r2(Math.min(...loss.map((x) => x.pnl))) : 0,
    avgBreakSlip: avgBreakSlip == null ? null : r2(avgBreakSlip),
    breakCount: breakRows.length,
    maxPerDay,
    tradeDays: days,
    perDayAvg: days ? r2(closed.length / days) : 0,
    holdings: holdings.length,
    unrealized: r2(holdings.reduce((s, x) => s + (Number(x.pnl) || 0), 0)),
    initialSum: r2(initialSum),
    equitySum: r2(equitySum),
    skipped
  };

  const right = [];
  const wrong = [];
  const advice = [];

  if (!closed.length && !opened.length) {
    wrong.push({ key: 'no-trade', title: '周期内没有成交', detail: `${label}没有新增买入，也没有平仓记录，账户处于空仓或持有状态。` });
    advice.push({ key: 'no-trade', title: '空仓也是仓位', detail: '没有符合条件的信号就不出手；有信号却被仓位/资金约束跳过，属于规则内的正常损耗，不用勉强交易。' });
  }

  if (closed.length >= 3 && stats.winRate >= 55) {
    right.push({ key: 'winrate', title: `胜率 ${stats.winRate}%`, detail: `${closed.length} 笔平仓中盈利 ${win.length} 笔，入场信号有效。` });
  }
  if (stats.profitFactor != null && stats.profitFactor >= 1.3) {
    right.push({ key: 'pf', title: `盈亏比 ${stats.profitFactor}`, detail: `盈利合计 ${r2(grossWin)} 元，亏损合计 ${r2(grossLoss)} 元，赚的明显多于亏的。` });
  }
  if (loss.length && stats.avgLossPct >= -7) {
    right.push({ key: 'stoploss', title: `亏损单平均 ${stats.avgLossPct}%`, detail: '亏损被压在小亏范围内，止损条件生效，没有把小亏拖成大亏。' });
  }
  if (win.length && loss.length && stats.avgHoldWin > stats.avgHoldLoss) {
    right.push({ key: 'letrun', title: '让利润奔跑', detail: `盈利单平均持有 ${stats.avgHoldWin} 天，亏损单 ${stats.avgHoldLoss} 天，赢的拿得住、亏的砍得快。` });
  }
  if (stats.maxWin >= 15) {
    right.push({ key: 'bigwin', title: `单笔最大 +${stats.maxWin}%`, detail: '抓到了主升段，超额收益主要来自这类交易。' });
  }
  if (closed.length && stats.breakCount && stats.avgBreakSlip != null && stats.avgBreakSlip >= -2) {
    right.push({ key: 'slippage', title: `破位单离场价贴近防守线（平均 ${stats.avgBreakSlip}%）`, detail: `${stats.breakCount} 笔破位止损的成交价与防守线偏差很小，说明破位后没有拖延。` });
  }
  if (accounts.length) {
    const dd = accounts.filter((a) => a.maxDrawdown != null);
    const maxDD = dd.length ? Math.max(...dd.map((a) => a.maxDrawdown)) : null;
    if (maxDD != null && maxDD < 15) {
      right.push({ key: 'drawdown', title: `账户最大回撤 ${r2(maxDD)}%`, detail: '回撤在可控区间，仓位与止损共同起了作用。' });
    }
  }

  if (loss.length && stats.avgLossPct < -10) {
    wrong.push({ key: 'bigloss', title: `亏损单平均 ${stats.avgLossPct}%`, detail: '亏损幅度明显超过 10%，说明破位后没有及时离场（等收盘确认、次日低开继续持有）。' });
    advice.push({ key: 'bigloss', title: '开盘已在防守线下方就直接走', detail: '收盘确认破位后再等一天，遇到低开低走会多亏 5~8 个点；次日开盘价低于防守线时按开盘价离场。' });
  }
  if (stats.maxLoss < -15) {
    wrong.push({ key: 'maxloss', title: `最大单笔亏损 ${stats.maxLoss}%`, detail: '出现了深度亏损单，一笔就会吃掉多笔盈利。' });
  }
  if (win.length && loss.length && stats.avgHoldLoss > stats.avgHoldWin) {
    wrong.push({ key: 'holdloss', title: '拿亏的、跑赢的', detail: `亏损单平均持有 ${stats.avgHoldLoss} 天，反而比盈利单的 ${stats.avgHoldWin} 天长。` });
    advice.push({ key: 'holdloss', title: '反向处理：赢的给时间，亏的当天了结', detail: '破位当天收盘确认即离场，不给自己「再看一天」的机会。' });
  }
  if (closed.length >= 5 && stats.winRate < 40) {
    wrong.push({ key: 'lowwin', title: `胜率仅 ${stats.winRate}%`, detail: `${closed.length} 笔里只赢了 ${win.length} 笔，入场时点或标的选择有问题。` });
    advice.push({ key: 'lowwin', title: '减少出手次数，只做最强信号', detail: '当日出手控制在 1~2 笔，优先做主流题材、强势板块中的标的。' });
  }
  if (stats.profitFactor != null && stats.profitFactor < 1) {
    wrong.push({ key: 'pf', title: `盈亏比 ${stats.profitFactor}`, detail: '总盈利不足以覆盖总亏损，长期必亏。' });
    advice.push({ key: 'pf', title: '降低试错成本', detail: '把单笔仓位降到账户权益的 10% 以内，先修正盈亏比再谈放大。' });
  }
  if (stats.breakCount >= 3 && stats.avgBreakSlip != null && stats.avgBreakSlip < -3) {
    wrong.push({ key: 'slippage', title: `破位单平均比防守线低 ${Math.abs(stats.avgBreakSlip)}% 才卖出`, detail: `${stats.breakCount} 笔破位止损中，成交价普遍远离防守线，实际亏损大于规则设定的约 2% 幅度。` });
    advice.push({ key: 'slippage', title: '破位止损改为「开盘破位即开盘卖」', detail: '收盘确认 + 当日收盘价成交，会在低开低走时被拖到跌停价；次日开盘低于防守线时应直接按开盘价离场。' });
  }
  if (period === 'month' && closed.length > 60) {    wrong.push({ key: 'overtrade', title: `本月平仓 ${closed.length} 笔`, detail: '交易频率偏高，手续费（佣金万 1 + 印花税千 0.5）与决策疲劳都在侵蚀收益。' });
    advice.push({ key: 'overtrade', title: '给交易次数设上限', detail: '每周控制在 10 笔以内，宁可错过也不做低质量的单子。' });
  }
  if (stats.skipped > 0 && stats.skipped > closed.length) {
    right.push({ key: 'capacity', title: `仓位约束过滤掉 ${stats.skipped} 次信号`, detail: '仓位/资金上限在限制收益的同时也压制了回撤，属于规则内的取舍。' });
  }

  // 纪律评分：基准 80 分，按问题扣分、按可复制的正向动作加分（上限 100）
  let score = 80;
  const hit = (k) => wrong.some((w) => w.key === k);
  if (hit('bigloss')) score -= 20;
  if (hit('maxloss')) score -= 10;
  if (hit('holdloss')) score -= 12;
  if (hit('lowwin')) score -= 12;
  if (hit('pf')) score -= 12;
  if (hit('slippage')) score -= 10;
  if (hit('overtrade')) score -= 8;
  if (hit('no-trade')) score -= 5;
  if (right.some((x) => x.key === 'stoploss')) score += 5;
  if (right.some((x) => x.key === 'letrun')) score += 5;
  if (right.some((x) => x.key === 'slippage')) score += 5;
  score = Math.max(0, Math.min(100, score));

  if (!wrong.length && closed.length) {
    right.unshift({ key: 'clean', title: '本期没有发现明显问题', detail: '各项纪律指标都在合理区间，继续保持。' });
  }
  if (!advice.length) {
    advice.push({ key: 'keep', title: '保持当前节奏', detail: '按现有规则执行，下一期重点观察盈亏比与最大回撤是否稳定。' });
  }

  const grade = score >= 85 ? '优秀' : score >= 70 ? '良好' : score >= 55 ? '合格' : '需改进';
  return {
    period,
    date,
    strategyId,
    strategies: accounts.map((a) => ({ id: a.id, name: a.name, initial: a.initial, equity: a.equity, returnPct: a.returnPct, maxDrawdown: a.maxDrawdown })),
    range: { from, to, label },
    stats,
    score,
    grade,
    right,
    wrong,
    advice,
    exitText,
    exitDist,
    byStrategy: [...byStrategy.values()].map((g) => ({
      id: g.id,
      name: g.name,
      closed: g.closed,
      win: g.win,
      pnl: r2(g.pnl),
      avgPct: r2(g.pnlPctSum / (g.closed || 1)),
      winRate: r2((g.win / (g.closed || 1)) * 100),
      maxLoss: r2(g.maxLoss)
    })).sort((a, b) => b.pnl - a.pnl),
    closed: closed.sort((a, b) => (a.sellDate < b.sellDate ? 1 : -1)),
    opened: opened.sort((a, b) => (a.buyDate < b.buyDate ? 1 : -1)),
    holdings: holdings.map((x) => ({
      code: x.code, name: x.name, strategyName: x.strategyName, buyDate: x.buyDate, buyPrice: x.buyPrice,
      marketPrice: x.marketPrice, pnl: x.pnl, pnlPct: x.pnlPct, holdDays: x.holdDays
    }))
  };
}

const AI_SYSTEM = [
  '你是一名严谨的 A 股量化策略复盘教练，负责复盘一套「模拟交易账户」（规则化、可回放，非用户手工操作）。',
  '硬性要求：',
  '1. 只能使用给定数据，禁止编造未提供的交易、价格、盈亏或行情；',
  '2. 数据不足时直接指出缺什么，不要猜测；',
  '3. 每条结论都要带具体数字依据（笔数、百分比、天数、金额）；',
  '4. 不预测后市、不推荐个股、不给具体买卖点位，只复盘已发生的成交与规则表现；',
  '5. 语气直接，只说问题，不写空泛鼓励；',
  '6. 复盘对象是策略规则本身：止损是否被执行到位、盈亏结构是否健康、手续费与滑点影响多大。',
  '输出格式：Markdown，严格四段，标题依次为',
  '## 一句话结论',
  '## 做对了什么',
  '## 做错了什么',
  '## 下个周期怎么改',
  '每段 2-4 条，每条以「- 」开头独占一行；全文 600 字以内。'
].join('\n');

async function aiReview(trades, opts = {}) {
  const report = review(trades, opts);
  const s = report.stats;
  const payload = {
    周期: report.range.label,
    区间: `${report.range.from} 至 ${report.range.to}`,
    规则引擎初判: { 纪律评分: report.score, 等级: report.grade },
    账户口径: '各战法独立 10 万起始、复利滚动、最多同时持 10 只、单只 ≤ 当日权益 10%（龙头弱转强 2 只 50%、短线抓妖 3 只 1/3）',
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
      破位止损笔数: s.breakCount,
      破位单成交价相对防守线偏离: s.avgBreakSlip,
      日均平仓笔数: s.perDayAvg,
      周期内工作日: s.tradeDays,
      当前持仓笔数: s.holdings,
      持仓浮盈: s.unrealized,
      仓位约束跳过次数: s.skipped
    },
    退出原因分布: Object.fromEntries(Object.entries(report.exitDist).map(([k, v]) => [report.exitText[k] || k, v])),
    分战法表现: report.byStrategy,
    平仓明细: report.closed.slice(0, 40).map((x) => ({
      战法: x.strategyName || x.strategyId,
      标的: x.name || x.code,
      买入日: x.buyDate,
      买入价: x.buyPrice,
      卖出日: x.sellDate,
      卖出价: x.sellPrice,
      股数: x.shares,
      盈亏: x.pnl,
      收益率: x.pnlPct,
      持有天数: x.holdDays,
      防守线: x.actionLow,
      退出原因: report.exitText[x.exit] || x.exit
    })),
    当前持仓: report.holdings.map((x) => ({ 战法: x.strategyName, 标的: x.name, 买入日: x.buyDate, 买入价: x.buyPrice, 现价: x.marketPrice, 浮动比例: x.pnlPct, 持有天数: x.holdDays })),
    规则引擎提示: {
      识别到的正向动作: report.right.map((x) => x.title),
      识别到的问题: report.wrong.map((x) => x.title)
    }
  };

  const res = await llm.chat(
    [
      { role: 'system', content: AI_SYSTEM },
      { role: 'user', content: `以下是这一期模拟交易账户的数据，请复盘策略规则的表现：\n${JSON.stringify(payload, null, 2)}` }
    ],
    { maxTokens: 4000 }
  );
  return { ...res, period: report.period, range: report.range, generatedAt: new Date().toISOString() };
}

module.exports = { review, aiReview, periodRange, PERIODS };
