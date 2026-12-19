'use strict';

// 主流题材分析 + 总龙头识别：
// 数据源：东财涨停池（byDate 按日期从新到旧，byDate[0] 为最新交易日）
// 主流题材：最新交易日涨停池按行业（hybk）聚合，题材强度 = 涨停家数 + 最高连板 × 2，取 Top3 为主线
// 总龙头：最新涨停池中连板数最高的股票（并列取首次封板时间最早者）
// 行业映射：近 16 日涨停池并集 → code 最近一次涨停的行业（用于给战法信号打「主流题材」标签）

// 行业 → 大主线归并（用于「当前主流板块 Top3」，避免同一科技链被拆成多个细分行业）
const THEME_GROUPS = [
  { name: '国产算力', match: /软件|IT服务|计算机|通信设备|半导体|电子化学|互联网|数据中心|算力/ },
  { name: '消费电子', match: /光学光电|消费电子|元件|电子制造/ },
  { name: '新能源', match: /电池|光伏|能源金属|风电|电网|电源设备/ },
  { name: '医药', match: /医药|医疗|中药|生物制品|化学制药/ },
  { name: '机器人/高端制造', match: /机器人|自动化|专用设备|通用设备|仪器仪表/ },
  { name: '大金融', match: /证券|银行|保险|多元金融/ },
  { name: '消费', match: /白酒|食品|饮料|零售|旅游|酒店|家电/ },
  { name: '军工', match: /军工|航空|航天|船舶/ },
  { name: '化工/周期', match: /化工|有色|钢铁|煤炭|石油|建材/ },
  { name: '传媒', match: /传媒|游戏|影视|广告/ }
];

function groupMainThemes(groups, latestItems = []) {
  const merged = new Map();
  const themeOf = (sector) => (THEME_GROUPS.find((t) => t.match.test(sector)) || { name: sector }).name;
  const stocksByTheme = new Map();
  for (const it of latestItems) {
    const name = themeOf(it.sector || '其他');
    if (!stocksByTheme.has(name)) stocksByTheme.set(name, []);
    stocksByTheme.get(name).push({
      name: it.name,
      code: it.code,
      boards: Number(it.boards) || 1,
      amount: Number(it.amount) || 0,
      changePct: Number(it.changePct) || 0,
      firstSeal: it.firstSeal || null
    });
  }
  for (const g of groups.values()) {
    const def = THEME_GROUPS.find((t) => t.match.test(g.sector)) || { name: g.sector };
    const name = def.name;
    if (!merged.has(name)) {
      merged.set(name, { name, count: 0, maxBoards: 0, amount: 0, leader: null, leaderCode: null, leaderBoards: 0, leaderSeal: '999999', industries: [] });
    }
    const t = merged.get(name);
    t.count += g.count;
    t.amount += Number(g.amount) || 0;
    if (!t.industries.includes(g.sector)) t.industries.push(g.sector);
    if (Number(g.maxBoards) > t.maxBoards) t.maxBoards = Number(g.maxBoards);
    const seal = g.leaderSeal || '999999';
    if (!t.leader || Number(g.leaderBoards) > t.leaderBoards
      || (Number(g.leaderBoards) === t.leaderBoards && seal < t.leaderSeal)) {
      t.leader = g.leader;
      t.leaderCode = g.leaderCode;
      t.leaderBoards = Number(g.leaderBoards) || 0;
      t.leaderSeal = seal;
    }
  }
  return [...merged.values()]
    .map((t) => ({
      ...t,
      strength: t.count + t.maxBoards * 2,
      stocks: (stocksByTheme.get(t.name) || [])
        .sort((a, b) => b.boards - a.boards || b.amount - a.amount)
        .map((s) => ({ name: s.name, code: s.code, boards: s.boards, changePct: s.changePct, amount: s.amount, firstSeal: s.firstSeal }))
    }))
    .sort((a, b) => b.strength - a.strength || b.maxBoards - a.maxBoards || b.count - a.count)
    .slice(0, 3);
}

function themeFromItems(latest, industryMap) {
  // 最新交易日按行业聚合；同时把最新涨停股的行业并入映射
  const mergedMap = { ...(industryMap || {}) };
  for (const it of latest.items) {
    if (it.sector) mergedMap[it.code] = it.sector;
  }
  const groups = new Map();
  for (const it of latest.items) {
    const sec = it.sector || '其他';
    if (!groups.has(sec)) {
      groups.set(sec, { sector: sec, count: 0, maxBoards: 0, amount: 0, leader: null, leaderCode: null, leaderBoards: 0, leaderSeal: '999999' });
    }
    const g = groups.get(sec);
    g.count++;
    g.amount += Number(it.amount) || 0;
    if (Number(it.boards) > g.maxBoards) g.maxBoards = Number(it.boards);
    const seal = it.firstSeal || '999999';
    if (Number(it.boards) > g.leaderBoards || (Number(it.boards) === g.leaderBoards && seal < g.leaderSeal)) {
      g.leader = it.name;
      g.leaderCode = it.code;
      g.leaderBoards = Number(it.boards);
      g.leaderSeal = seal;
    }
  }

  const themes = [...groups.values()]
    .map((g) => ({ ...g, strength: g.count + g.maxBoards * 2 }))
    .sort((a, b) => b.strength - a.strength || b.maxBoards - a.maxBoards || b.count - a.count)
    .slice(0, 5)
    .map((g) => ({
      sector: g.sector,
      count: g.count,
      maxBoards: g.maxBoards,
      strength: g.strength,
      leader: g.leader,
      leaderCode: g.leaderCode
    }));

  const mainSectors = themes.slice(0, 3).map((t) => t.sector);
  const mainThemes = groupMainThemes(groups, latest.items);

  // 总龙头 = 最新涨停池连板最高（并列取首次封板最早）
  let leader = null;
  for (const it of latest.items) {
    const seal = it.firstSeal || '999999';
    if (!leader || Number(it.boards) > leader.boards || (Number(it.boards) === leader.boards && seal < leader.seal)) {
      leader = {
        code: it.code,
        name: it.name,
        boards: Number(it.boards),
        sector: it.sector || '',
        changePct: Number(it.changePct) || 0,
        amount: Number(it.amount) || 0,
        firstSeal: it.firstSeal || null
      };
    }
  }

  return {
    date: latest.date,
    themes,
    mainSectors,
    mainThemes,
    leader,
    industryMap: mergedMap,
    updatedAt: new Date().toISOString()
  };
}

function computeTheme(byDate) {
  if (!byDate || !byDate.length) return null;
  const latest = byDate[0];

  // code -> 最近一次涨停的行业（从旧到新遍历，后者覆盖）
  const industryMap = {};
  for (let i = byDate.length - 1; i >= 0; i--) {
    for (const it of byDate[i].items) {
      if (it.sector) industryMap[it.code] = it.sector;
    }
  }
  return themeFromItems(latest, industryMap);
}

module.exports = { computeTheme, themeFromItems };
