'use strict';
// 凤凰 N 字战法回测：低位强势首板 → 3~9 日缩量回调不破首板低点 → 二次涨停（站上 MA10、破平台高点）确认
// 卖出沿用可执行框架：14:50 尾盘确认 + ATR1.5 止损 + 移动止盈 + 10 日时间止损
const fs = require('fs');
const DATA = JSON.parse(fs.readFileSync(process.argv[2] && process.argv[2].endsWith('.json') ? process.argv[2] : '/workspace/.cache/bt-klines-3y.json', 'utf8'));
const KL = DATA.klines, HS = DATA.hs300 || [];
const CAPITAL = 10000, COMM = 0.0001, COMM_MIN = 5, STAMP = 0.0005;
const buyFee = (a) => (a > 0 ? Math.max(COMM_MIN, +(a * COMM).toFixed(2)) : 0);
const sellFee = (a) => (a > 0 ? +(Math.max(COMM_MIN, a * COMM) + a * STAMP).toFixed(2) : 0);
const pct = (a, b) => (b ? ((a - b) / b) * 100 : 0);
const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const GREEN = new Set();
for (let i = 1; i < HS.length; i++) if (HS[i].open < HS[i - 1].close) GREEN.add(HS[i].date);
const isLU = (bar, prev) => !!(prev && prev.close > 0 && bar && pct(bar.close, prev.close) >= 9.5 && bar.close >= bar.high * 0.995);
const maAt = (rows, i, n) => {
  if (i + 1 < n) return null;
  let s = 0;
  for (let k = i - n + 1; k <= i; k++) s += rows[k].close;
  return s / n;
};
const atrAt = (rows, i, n) => {
  if (i - n < 1) return null;
  let s = 0;
  for (let k = i - n + 1; k <= i; k++) s += Math.max(rows[k].high - rows[k].low, Math.abs(rows[k].high - rows[k - 1].close), Math.abs(rows[k].low - rows[k - 1].close));
  return s / n;
};
// 涨停池补充数据（tools/fetch-ztpool.js 生成）：首次封板时间 / 炸板次数 / 换手率
let ZT = null;
try {
  const zp = '/workspace/.cache/ztpool.json';
  if (fs.existsSync(zp)) {
    const raw = JSON.parse(fs.readFileSync(zp, 'utf8'));
    ZT = new Map();
    for (const [d, arr] of Object.entries(raw)) {
      const iso = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
      for (const it of arr || []) ZT.set(`${it.code}|${iso}`, it);
    }
  }
} catch (e) { ZT = null; }

const trailPctFor = (p, base) => (p < 10 ? base : p < 30 ? 0.92 : 0.98);
// 大盘开盘涨跌（9:30 即可知）：openDrop = 允许的最大开盘跌幅（%），超过则当日不出手
const HSOPEN = new Map();
for (let i = 1; i < HS.length; i++) HSOPEN.set(HS[i].date, pct(HS[i].open, HS[i - 1].close));
const HSIDX = new Map(HS.map((r, i) => [r.date, i]));
const hsAbove20 = (date) => {
  const i = HSIDX.get(date);
  if (i == null || i < 21) return true;
  let s = 0;
  for (let k = i - 20; k < i; k++) s += HS[k].close;
  return HS[i - 1].close >= s / 20;
};

// cfg: { volX, lowDrop, shrink, maCond, buyMode:'close'|'nextOpen', dayLimit }
// 漏斗统计（排查条件过严）
const ST = { lu: 0, body: 0, vol: 0, notOne: 0, quality: 0, first: 0, low: 0, secondLU: 0, confirm: 0 };
function runCode(code, rows, cfg) {
  const out = [];
  const n = rows.length;
  for (let k = 60; k < n - 12; k++) {
    const big = rows[k], prev = rows[k - 1];
    if (!isLU(big, prev)) continue;
    ST.lu++;
    if (!(big.close > big.open)) continue;
    ST.body++;
    if (big.volume < (cfg.volX || 2) * prev.volume) continue;    // 首板 ≥2 倍前日量
    ST.vol++;
    if (big.high <= big.low) continue;                           // 排除一字
    if (cfg.minOpenGap && pct(big.open, prev.close) < cfg.minOpenGap) continue; // 首板高开幅度（代理"早盘封板强度"）
    ST.notOne++;
    if (big.low < prev.close * 0.97) continue;                   // 封板质量：盘中未跌破昨收 3%
    ST.quality++;
    let lu20 = 0;
    for (let j = Math.max(0, k - 20); j < k; j++) if (isLU(rows[j], rows[j - 1])) lu20++;
    if (lu20 > 1) continue;                                      // 首板：近 20 日涨停不超过 1 次
    ST.first++;
    const hi60 = Math.max(...rows.slice(Math.max(0, k - 60), k).map((r) => r.high));
    if (big.close > hi60 * (1 - (cfg.lowDrop || 0) / 100)) continue; // 低位：距 60 日高点回落
    // 封板质量（需涨停池数据）：首次封板时间 / 炸板次数 / 换手率
    if (ZT) {
      const rec = ZT.get(`${code}|${big.date}`);
      if (!rec) continue;                                          // 无当日涨停池数据 → 无法确认封板时间，跳过
      if (cfg.sealBefore && Number(rec.firstSeal || 999999) > cfg.sealBefore) continue; // 12 点后封板 → 剔除
      if (cfg.zeroBoard && Number(rec.openBoards) > 0) continue;    // 有过炸板 → 剔除
      if (cfg.hsMin && Number(rec.turnover) < cfg.hsMin) continue;
      if (cfg.hsMax && Number(rec.turnover) > cfg.hsMax) continue;
    }
    ST.low++;
    // 回调窗口 3~9 日
    for (let q = k + 3; q <= Math.min(k + 9, n - 2); q++) {
      if (isLU(rows[q], rows[q - 1])) {
        ST.secondLU++;
        const seg = rows.slice(k + 1, q);
        let ok = seg.length > 0, volOk = true, shrinkOk = true;
        for (let i = 0; i < seg.length; i++) {
          const r = seg[i];
          if (r.close < big.low) { ok = false; break; }                       // 收盘破首板最低价
          const ma10 = maAt(rows, k + 1 + i, 10), ma5 = maAt(rows, k + 1 + i, 5);
          if (cfg.maCond) {
            if (ma5 == null || ma10 == null || ma5 < ma10 || r.close < ma10) { ok = false; break; } // 均线强势
            if (i > 0 && ma10 < maAt(rows, k + i, 10)) { ok = false; break; }  // 均线不向下
          }
          if (r.volume > big.volume * 0.8 && r.close < r.open * 0.97) volOk = false; // 放量大跌
        }
        if (!ok || !volOk) break;
        if (cfg.shrink && avg(seg.map((r) => r.volume)) > big.volume * cfg.shrink) shrinkOk = false;
        const platHigh = Math.max(...seg.map((r) => r.high));
        const ma10q = maAt(rows, q - 1, 10);
        if (!shrinkOk || ma10q == null || rows[q].close < ma10q || rows[q].close <= platHigh) break; // 二次板未突破/未站上均线
        // ---- 确认进场 ----
        const bIdx = cfg.buyMode === 'nextOpen' ? q + 1 : q;
        if (bIdx >= n - 2) break;
        const b = rows[bIdx];
        if (cfg.buyMode === 'nextOpen' && pct(b.open, rows[q].close) > 9) break; // 一字涨停开盘买不到
        // 板价买入 = 二次涨停收盘价（打板）；次日开盘买入 = 次日开盘价
        const buyPrice = cfg.buyMode === 'nextOpen' ? b.open : rows[q].close;
        if (cfg.envFilter && !hsAbove20(b.date)) break;   // 大盘 20 日线下方不开仓（前一日即可判定）
        if (cfg.openDrop != null) {
          const oc = HSOPEN.get(b.date);
          if (oc != null && oc < -cfg.openDrop) break;     // 沪深300 开盘跌幅超过阈值 → 当日不出手
        }
        const tr = { code, buyDate: b.date, buyIdx: bIdx, buyPrice, shares: Math.max(100, Math.floor(CAPITAL / buyPrice / 100) * 100), stopLine: 0, trailLine: null, peakPct: 0 };
        tr.stopLine = +(buyPrice - 1.5 * (atrAt(rows, bIdx - 1, 14) || buyPrice * 0.03)).toFixed(2);
        let histHigh = null, exitIdx = -1, exit = null, sellPrice = null;
        for (let u = bIdx + 1; u < n; u++) {
          const d = rows[u];
          const trig = [];
          if (d.low <= tr.stopLine) trig.push({ exit: 'break', line: tr.stopLine });
          if (tr.trailLine != null && d.low <= tr.trailLine) trig.push({ exit: 'trailStop', line: tr.trailLine });
          let hit = null;
          if (trig.length) {
            trig.sort((x, y) => y.line - x.line);
            const c = trig[0];
            if (d.close < c.line) hit = { exit: c.exit, price: d.close };
          }
          if (!hit && u - bIdx >= 10 && d.close < tr.buyPrice) hit = { exit: 'time', price: d.close };
          if (hit) { exitIdx = u; exit = hit.exit; sellPrice = hit.price; break; }
          if (d.close > tr.buyPrice && (histHigh == null || d.high > histHigh)) histHigh = d.high;
          const pk = histHigh != null ? pct(histHigh, tr.buyPrice) : 0;
          if (pk > tr.peakPct) tr.peakPct = pk;
          if (tr.peakPct >= 4) {
            const line = +(tr.buyPrice * (1 + (tr.peakPct / 100) * trailPctFor(tr.peakPct, 0.85))).toFixed(2);
            if (tr.trailLine == null || line > tr.trailLine) tr.trailLine = line;
          }
        }
        if (exitIdx < 0) break;
        ST.confirm++;
        const cost = tr.shares * tr.buyPrice + buyFee(tr.shares * tr.buyPrice);
        const proc = tr.shares * sellPrice - sellFee(tr.shares * sellPrice);
        Object.assign(tr, { sellDate: rows[exitIdx].date, sellIdx: exitIdx, sellPrice, exit, holdDays: exitIdx - bIdx, pnl: +(proc - cost).toFixed(2), pnlPct: +((proc / cost - 1) * 100).toFixed(2), bigDate: big.date, confirmDate: rows[q].date });
        out.push(tr);
        k = exitIdx;
        break;
      }
      // 回调期间收盘破首板低点 → 该首板作废
      if (rows[q].close < big.low) break;
    }
  }
  return out;
}

function metrics(allIn, dateFrom, dateTo) {
  const all = allIn.filter((t) => (!dateFrom || t.buyDate >= dateFrom) && (!dateTo || t.buyDate <= dateTo));
  const dates = HS.map((r) => r.date).filter((d) => (!dateFrom || d >= dateFrom) && (!dateTo || d <= dateTo));
  const byDay = new Map();
  for (const t of all) {
    if (!byDay.has(t.buyDate)) byDay.set(t.buyDate, []);
    byDay.get(t.buyDate).push(t);
  }
  const kept = [];
  for (const [, arr] of byDay) {
    arr.sort((x, y) => (String(x.code) < String(y.code) ? -1 : 1));
    kept.push(...arr.slice(0, 5));
  }
  if (!kept.length) return { sig: all.length, n: 0, winRate: 0, pf: 0, pnl: 0, avg: 0, dd: 0, ddPct: 0, ann: 0, hold: 0, byExit: {} };
  const closed = kept.filter((t) => t.sellDate);
  const win = closed.filter((t) => t.pnlPct > 0), loss = closed.filter((t) => t.pnlPct <= 0);
  const pnl = closed.reduce((s, t) => s + t.pnl, 0);
  const avgWin = avg(win.map((t) => t.pnlPct)), avgLoss = avg(loss.map((t) => t.pnlPct));
  const conc = new Map();
  for (const t of kept) {
    conc.set(t.buyDate, (conc.get(t.buyDate) || 0) + 1);
    if (t.sellDate) conc.set(t.sellDate, (conc.get(t.sellDate) || 0) - 1);
  }
  let live = 0, maxConc = 0;
  for (const d of dates) { live += conc.get(d) || 0; if (live > maxConc) maxConc = live; }
  const init = Math.max(1, maxConc) * CAPITAL;
  const floatMap = new Map(), realMap = new Map();
  for (const t of kept) {
    const rows = KL[t.code];
    for (let i = t.buyIdx; i < t.sellIdx; i++) floatMap.set(rows[i].date, (floatMap.get(rows[i].date) || 0) + (rows[i].close - t.buyPrice) * t.shares);
    realMap.set(t.sellDate, (realMap.get(t.sellDate) || 0) + t.pnl);
  }
  let realized = 0, peak = init, dd = 0;
  for (const d of dates) {
    realized += realMap.get(d) || 0;
    const v = init + realized + (floatMap.get(d) || 0);
    if (v > peak) peak = v;
    if (peak - v > dd) dd = peak - v;
  }
  const years = dates.length / 252;
  return {
    sig: all.length, n: closed.length, winRate: closed.length ? (win.length / closed.length) * 100 : 0,
    pf: avgLoss < 0 ? Math.abs(avgWin / avgLoss) : 0, pnl, avg: closed.length ? pnl / closed.length : 0,
    dd, ddPct: peak > 0 ? (dd / peak) * 100 : 0,
    ann: years > 0 ? (Math.pow(1 + pnl / init, 1 / years) - 1) * 100 : 0,
    hold: closed.length ? avg(closed.map((t) => t.holdDays)) : 0,
    byExit: closed.reduce((m, t) => { m[t.exit] = (m[t.exit] || 0) + 1; return m; }, {})
  };
}

const CFGS = [];
if (process.argv[2] === 'funnel') {
  for (const code of Object.keys(KL)) runCode(code, KL[code], { volX: 2, lowDrop: 8, shrink: 0, maCond: true, buyMode: 'close' });
  console.log('漏斗：', JSON.stringify(ST));
  process.exit(0);
}
for (const sealBefore of [null, 120000, 103000]) for (const zeroBoard of [false, true])
  CFGS.push({ volX: 2, lowDrop: 8, shrink: 0, maCond: false, buyMode: 'close', envFilter: true, openDrop: null, sealBefore, zeroBoard });
const TR_FROM = ZT ? '2024-01-01' : '2023-09-01';
if (!ZT) console.log('⚠ 未找到 .cache/ztpool.json：封板时间/炸板次数条件不生效（先运行 node tools/fetch-ztpool.js 20240101）');
const res = [];
for (const cfg of CFGS) {
  const all = [];
  for (const code of Object.keys(KL)) all.push(...runCode(code, KL[code], cfg));
  res.push({ cfg, tr: metrics(all, TR_FROM, '2025-12-31'), va: metrics(all, '2026-01-01', '2026-12-31'), all });
}
const elig = res.filter((r) => r.tr.n >= 10);
elig.sort((a, b) => b.tr.ann - a.tr.ann);
const lab = (c) => `低位≥${c.lowDrop}%,${c.sealBefore ? `封板≤${String(c.sealBefore).slice(0, 2)}:${String(c.sealBefore).slice(2, 4)}` : '封板不限'}${c.zeroBoard ? ',零炸板' : ''}`;
console.log('| 参数组合 | 训练信号 | 训练笔数 | 训练胜率 | 训练盈亏比 | 训练单笔 | 训练累计 | 训练年化 | 训练回撤% | 验证笔数 | 验证胜率 | 验证盈亏比 | 验证累计 | 验证年化 | 验证回撤% |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const r of elig.slice(0, 12))
  console.log(`| ${lab(r.cfg)} | ${r.tr.sig} | ${r.tr.n} | ${r.tr.winRate.toFixed(1)}% | ${r.tr.pf.toFixed(2)} | ${Math.round(r.tr.avg)} | ${Math.round(r.tr.pnl)} | ${r.tr.ann.toFixed(1)}% | ${r.tr.ddPct.toFixed(1)}% | ${r.va.n} | ${r.va.winRate.toFixed(1)}% | ${r.va.pf.toFixed(2)} | ${Math.round(r.va.pnl)} | ${r.va.ann.toFixed(1)}% | ${r.va.ddPct.toFixed(1)}% |`);
const best = elig[0] || res[0];
console.log(`\n最优组合退出分布：${JSON.stringify(best.tr.byExit)} | 平均持有 ${best.tr.hold.toFixed(1)} 日`);
const yrs = [...new Set(best.all.map((t) => String(t.buyDate).slice(0, 4)))].sort();
for (const y of yrs) {
  const sub = best.all.filter((t) => String(t.buyDate).startsWith(y));
  const w = sub.filter((t) => t.pnlPct > 0).length;
  console.log(`${y}: 笔数 ${sub.length}, 胜率 ${sub.length ? ((w / sub.length) * 100).toFixed(1) : 0}%, 盈亏 ${Math.round(sub.reduce((s, t) => s + t.pnl, 0))}`);
}
// 训练/验证分段退出诊断（看盈亏比为什么崩）
for (const [tag, from, to] of [['训练', '2023-09-01', '2025-12-31'], ['验证', '2026-01-01', '2026-12-31']]) {
  const sub = best.all.filter((t) => t.sellDate && t.buyDate >= from && t.buyDate <= to);
  const g = {};
  for (const t of sub) {
    g[t.exit] = g[t.exit] || { n: 0, sum: 0, win: 0 };
    g[t.exit].n++; g[t.exit].sum += t.pnlPct; if (t.pnlPct > 0) g[t.exit].win++;
  }
  console.log(`${tag}退出：` + Object.entries(g).map(([k, v]) => `${k} ${v.n}笔 均${(v.sum / v.n).toFixed(1)}% 胜${((v.win / v.n) * 100).toFixed(0)}%`).join(' | '));
  const big = sub.filter((t) => t.pnlPct >= 15).length;
  console.log(`${tag}: 单笔≥15% 的大赚 ${big} 笔（占 ${sub.length ? ((big / sub.length) * 100).toFixed(1) : 0}%）`);
}
