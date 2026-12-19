'use strict';

// 龙头池规则引擎：
// 入选：近 2 个月（约 44 个交易日）内出现过 4 板及以上连板，或近 2 个月股价翻倍（涨幅 ≥100%），
//       仅沪深主板且非 ST；候选集合来自东财涨停池（约保留 16 个交易日，天然限定为近期活跃过的标的）
// 连板回溯：东财涨停池仅保留约 16 个交易日，2 个月窗口内的最高连板用历史日 K 自算
// （涨停判定：涨幅 ≥9.5% 且收盘 = 最高，与 N 字战法口径一致），并与涨停池 lbc 取较大值
const { isMainBoard, isST } = require('../config');

const MIN_BOARDS = 4;           // 有过 4 连板及以上
const WINDOW_TRADING_DAYS = 44; // 近2个月 ≈ 60 自然日 ≈ 44 个交易日
const DOUBLE_GAIN = 1.0;        // 近 2 个月股价翻倍：涨幅 ≥ 100%

function isZT(rows, i) {
  if (i <= 0) return false;
  const prev = rows[i - 1];
  if (!prev || !prev.close) return false;
  const pct = ((rows[i].close - prev.close) / prev.close) * 100;
  return pct >= 9.5 && rows[i].close >= rows[i].high - 1e-9;
}

// 近 1 个月窗口内的最大连续涨停数（窗口前多留 MIN_BOARDS 天，避免截断窗口内开始的连板段）
function maxStreakInWindow(rows) {
  if (!rows || rows.length < 2) return { best: 0, endDate: null };
  const start = Math.max(0, rows.length - WINDOW_TRADING_DAYS - MIN_BOARDS);
  let best = 0;
  let endDate = null;
  let cur = 0;
  for (let i = start; i < rows.length; i++) {
    if (isZT(rows, i)) {
      cur++;
      if (cur > best) {
        best = cur;
        endDate = rows[i].date;
      }
    } else {
      cur = 0;
    }
  }
  return { best, endDate };
}

function computeDragonPool(raw) {
  const { byDate, klines } = raw;
  // byDate 按日期从新到旧排列（recentTradeDates 输出），byDate[0] 为最新交易日
  const latestDate = byDate[0].date;

  // 每只股票的名称/板块与「涨停池窗口内最高连板（涨停池 lbc）」
  const info = new Map(); // code -> { name, sector, poolBoards, poolPeakDate }
  for (const day of byDate) {
    for (const it of day.items) {
      if (!isMainBoard(it.code) || isST(it.name)) continue;
      const cur = info.get(it.code);
      if (!cur) {
        info.set(it.code, { name: it.name, sector: it.sector, poolBoards: it.boards, poolPeakDate: day.date });
      } else if (it.boards > cur.poolBoards) {
        cur.poolBoards = it.boards;
        cur.poolPeakDate = day.date;
      }
    }
  }

  // 最近一次涨停（真实涨停池；索引 0 = 最新交易日）
  const lastBoard = new Map(); // code -> { date, boards, daysSince }
  for (let i = byDate.length - 1; i >= 0; i--) {
    for (const it of byDate[i].items) {
      if (!info.has(it.code)) continue;
      lastBoard.set(it.code, { date: byDate[i].date, boards: it.boards, daysSince: i });
    }
  }

  const klineMap = new Map((klines || []).map((k) => [k.code, k.rows]).filter(([, r]) => r && r.length));

  const items = [];
  for (const [code, x] of info) {
    const lb = lastBoard.get(code);
    if (!lb) continue;

    // 近 2 个月最高连板：K 线回溯与涨停池 lbc 取较大值；同时计算近 2 个月涨幅（翻倍判定）
    let maxBoards = x.poolBoards;
    let peakDate = x.poolPeakDate;
    let doubled = false;
    let gain = 0;
    const rows = klineMap.get(code);
    if (rows) {
      const { best, endDate } = maxStreakInWindow(rows);
      if (best > maxBoards) {
        maxBoards = best;
        peakDate = endDate || x.poolPeakDate;
      }
      if (rows.length >= 2) {
        const i = rows.length - 1;
        const start = Math.max(0, i - WINDOW_TRADING_DAYS);
        if (rows[start].close > 0) {
          gain = rows[i].close / rows[start].close - 1;
          if (gain >= DOUBLE_GAIN) doubled = true;
        }
      }
    }
    // 近 2 个月有过 4 连板，或近 2 个月涨幅翻倍 → 入池（不再因近期未涨停而清理）
    if (maxBoards < MIN_BOARDS && !doubled) continue;

    items.push({
      code,
      name: x.name,
      sector: x.sector,
      maxBoards,
      peakDate,
      lastBoardDate: lb.date,
      lastBoards: lb.boards,
      daysSince: lb.daysSince,
      doubled,
      gain: Number(gain.toFixed(2))
    });
  }
  items.sort((a, b) => (b.doubled - a.doubled) || b.maxBoards - a.maxBoards || a.daysSince - b.daysSince);

  return {
    items,
    meta: {
      minBoards: MIN_BOARDS,
      windowDays: WINDOW_TRADING_DAYS,
      poolDays: byDate.length,
      klineCount: klineMap.size,
      latestDate,
      failedDates: raw.failedDates || []
    },
    updatedAt: raw.updatedAt
  };
}

module.exports = { computeDragonPool, isZT, maxStreakInWindow, MIN_BOARDS, WINDOW_TRADING_DAYS, DOUBLE_GAIN };
