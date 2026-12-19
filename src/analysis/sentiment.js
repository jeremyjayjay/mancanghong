'use strict';

// 市场情绪周期：六维打分 + 阶段判定 + 风险因子
// 全部指标来自东财涨停/炸板/跌停池、腾讯行情与新浪板块，不臆造数据

const clamp = (v, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));
const round1 = (v) => Math.round(v * 10) / 10;
const avg = (arr) => (arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : null);
const median = (arr) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const DIMS = [
  { key: 'space', label: '空间高度', weight: 22 },
  { key: 'premium', label: '昨涨停溢价', weight: 20 },
  { key: 'lianban', label: '连板晋级率', weight: 18 },
  { key: 'first', label: '首板晋级率', weight: 12 },
  { key: 'zb', label: '炸板率', weight: 12 },
  { key: 'dt', label: '跌停数', weight: 16 }
];

const STAGE_META = {
  冰点: { desc: '亏钱效应极致，涨停稀少、跌停扩散，等待情绪自然修复。', tone: 'gn' },
  试错: { desc: '资金小仓位试探，首板晋级开始改善，等待空间板确认。', tone: 'am' },
  主升: { desc: '赚钱效应扩散，晋级率与溢价同步走强，适合顺势持仓。', tone: 'rd' },
  高潮: { desc: '情绪最高点，空间与溢价见顶，兑现压力大于机会。', tone: 'rd' },
  分歧: { desc: '高位股开始分化，炸板率抬升，注意高低切与仓位收缩。', tone: 'am' },
  退潮: { desc: '断板与跌停扩散，接力亏钱，空仓或极低仓位等待冰点。', tone: 'gn' }
};

const STAGES = ['冰点', '试错', '主升', '高潮', '分歧', '退潮'];

// 视频《从冰点期到发酵期、高潮期、退潮期》的四阶段主周期映射
const MACRO_STAGE = { 冰点: '冰点期', 试错: '发酵期', 主升: '发酵期', 高潮: '高潮期', 分歧: '退潮期', 退潮: '退潮期' };
const CYCLE_PHASE = { 冰点: '潜伏期', 试错: '观察与验证期', 主升: '发酵加速期', 高潮: '诱多期', 分歧: '诱多后期', 退潮: '衰退期' };
const MACRO_META = {
  冰点期: {
    tone: 'gn', phase: '潜伏期',
    desc: '成交量极度萎缩、连板高度被压制、市场绝望；负反馈衰竭是见底信号。',
    action: '空仓潜伏，等负反馈衰竭',
    confirm: ['跌停数量停止扩散', '连板高度止跌', '成交量萎缩到极致后不再新低'],
    risk: ['跌停继续扩散', '高位股补跌']
  },
  发酵期: {
    tone: 'rd', phase: '观察与验证期',
    desc: '破局先锋出现、赚钱效应初现、成交量温和放大，资金开始尝试做多。',
    action: '小仓试错，确认后加仓主线',
    confirm: ['空间板/破局先锋出现', '涨跌家数比转正', '成交量温和放大'],
    risk: ['先锋一日游', '量能不跟随']
  },
  高潮期: {
    tone: 'rd', phase: '诱多期',
    desc: '烈火烹油、万众狂欢、涨停加速；资金流动性衰竭，风险信号开始出现。',
    action: '兑现为主，不新开高位仓',
    confirm: ['涨停加速但炸板率抬升', '流动性开始衰竭', '高位股放量滞涨'],
    risk: ['一致性见顶', '次日大分歧']
  },
  退潮期: {
    tone: 'gn', phase: '衰退期',
    desc: '流动性枯竭、亏钱效应扩散；盲目抄底风险大，尊重周期，不与趋势硬扛。',
    action: '空仓防守，少做反弹',
    confirm: ['成交量持续萎缩', '跌停/大面增加', '高位股断板无溢价'],
    risk: ['反弹诱多', '连续退潮']
  }
};

const strengthOf = (score) => (score >= 80 ? '强' : score >= 65 ? '偏强' : score >= 50 ? '中性' : score >= 35 ? '偏弱' : '弱');

function scoreSpace(boards) {
  if (!boards) return 0;
  return clamp(((boards - 1.5) / 5.5) * 100);
}

function scorePremium(p) {
  if (p == null) return null;
  return clamp(((p + 3) / 9) * 100);
}

function scoreRate(rate, base, slope) {
  if (rate == null) return null;
  return clamp(base + rate * slope);
}

function scoreZbRate(rate) {
  if (rate == null) return null;
  return clamp(100 - Math.max(0, rate - 5) * 3.2);
}

function scoreDt(count) {
  if (count == null) return null;
  return clamp(100 - count * 8);
}

const COLD_RANK = { 冰点: 0, 退潮: 1, 试错: 2, 主升: 3, 高潮: 4, 分歧: 5 };

const METRIC_LABELS = {
  zt: '涨停家数',
  dt: '跌停家数',
  maxBoard: '连板高度',
  lbRate: '连板晋级率',
  fbRate: '首板晋级率',
  premium: '昨涨停溢价',
  zbRate: '炸板率',
  downRatio: '全市场下跌占比',
  bigLossRate: '大面率'
};

const rule = (key, lo, hi, edge, weight, text) => ({ key, lo, hi, edge, weight, text });

// 主流游资情绪周期六阶段量化区间（区间内满分，边缘线性衰减）
const STAGE_RULES = {
  冰点: {
    rules: [
      rule('zt', -1e9, 35, 15, 20, '< 35 家'),
      rule('dt', 30, 1e9, 15, 20, '≥ 30 家'),
      rule('maxBoard', -1e9, 4, 2, 15, '≤ 4 板'),
      rule('lbRate', -1e9, 25, 15, 15, '≤ 25%'),
      rule('premium', -1e9, 0, 2, 10, '≤ 0%'),
      rule('zbRate', 30, 1e9, 10, 10, '≥ 30%'),
      rule('downRatio', 65, 1e9, 10, 10, '≥ 65%')
    ]
  },
  试错: {
    rules: [
      rule('zt', 30, 60, 15, 15, '30~60 家'),
      rule('dt', 10, 30, 10, 15, '10~30 家'),
      rule('maxBoard', 3, 5, 1.5, 15, '3~5 板'),
      rule('lbRate', 20, 45, 10, 15, '20%~45%'),
      rule('fbRate', 15, 35, 10, 10, '15%~35%'),
      rule('premium', -1, 3, 2, 10, '-1%~+3%'),
      rule('zbRate', 20, 35, 8, 10, '20%~35%'),
      rule('downRatio', 40, 65, 10, 10, '40%~65%')
    ]
  },
  主升: {
    rules: [
      rule('zt', 60, 1e9, 20, 20, '≥ 60 家'),
      rule('dt', -1e9, 10, 10, 15, '≤ 10 家'),
      rule('maxBoard', 5, 1e9, 1.5, 15, '≥ 5 板'),
      rule('lbRate', 40, 1e9, 10, 15, '≥ 40%'),
      rule('fbRate', 25, 1e9, 10, 10, '≥ 25%'),
      rule('premium', 2, 1e9, 2, 10, '≥ +2%'),
      rule('zbRate', -1e9, 22, 8, 10, '≤ 22%'),
      rule('downRatio', -1e9, 45, 10, 5, '≤ 45%')
    ]
  },
  高潮: {
    rules: [
      rule('zt', 100, 1e9, 30, 25, '≥ 100 家'),
      rule('dt', -1e9, 10, 10, 10, '≤ 10 家'),
      rule('maxBoard', 6, 1e9, 1.5, 15, '≥ 6 板'),
      rule('lbRate', 50, 1e9, 10, 15, '≥ 50%'),
      rule('premium', 4, 1e9, 2, 15, '≥ +4%'),
      rule('zbRate', -1e9, 18, 7, 10, '≤ 18%'),
      rule('downRatio', -1e9, 30, 10, 10, '≤ 30%')
    ]
  },
  分歧: {
    rules: [
      rule('zt', 60, 1e9, 20, 15, '≥ 60 家'),
      rule('zbRate', 28, 1e9, 8, 25, '≥ 28%'),
      rule('lbRate', 25, 50, 10, 15, '25%~50%'),
      rule('premium', 0, 5, 2, 10, '0%~+5%'),
      rule('maxBoard', 5, 1e9, 1.5, 10, '≥ 5 板'),
      rule('dt', 5, 30, 10, 10, '5~30 家'),
      rule('downRatio', 40, 70, 10, 15, '40%~70%')
    ]
  },
  退潮: {
    rules: [
      rule('zt', -1e9, 60, 20, 15, '≤ 60 家'),
      rule('dt', 15, 1e9, 10, 20, '≥ 15 家'),
      rule('lbRate', -1e9, 30, 10, 15, '≤ 30%'),
      rule('premium', -1e9, 1, 2, 15, '≤ +1%'),
      rule('zbRate', 30, 1e9, 8, 10, '≥ 30%'),
      rule('maxBoard', -1e9, 5, 1.5, 10, '≤ 5 板'),
      rule('downRatio', 55, 1e9, 10, 15, '≥ 55%')
    ]
  }
};

const STAGE_RULES_PUBLIC = Object.fromEntries(STAGES.map((stage) => [stage, {
  desc: STAGE_META[stage].desc,
  rules: STAGE_RULES[stage].rules.map((r) => ({
    key: r.key,
    label: METRIC_LABELS[r.key],
    text: r.text,
    weight: r.weight
  }))
}]));

function bandMatch(v, lo, hi, edge = 1) {
  if (v == null) return null;
  if (v >= lo && v <= hi) return 1;
  if (v < lo) return Math.max(0, 1 - (lo - v) / edge);
  return Math.max(0, 1 - (v - hi) / edge);
}

function fmtMetric(key, v) {
  if (v == null) return '--';
  if (key === 'zt' || key === 'dt') return `${Math.round(v)} 家`;
  if (key === 'maxBoard') return `${Math.round(v)} 板`;
  if (key === 'premium') return `${v > 0 ? '+' : ''}${round1(v)}%`;
  return `${round1(v)}%`;
}

// 六阶段规则打分：返回各阶段匹配度、当前阶段、判定依据与硬规则覆盖原因
function evaluateStage(m) {
  const scores = {};
  const evidence = {};
  for (const [stage, def] of Object.entries(STAGE_RULES)) {
    let sum = 0;
    let weightSum = 0;
    const rows = [];
    for (const r of def.rules) {
      const v = m[r.key];
      if (v == null) continue;
      const match = bandMatch(v, r.lo, r.hi, r.edge);
      sum += match * r.weight;
      weightSum += r.weight;
      rows.push({
        key: r.key,
        label: METRIC_LABELS[r.key],
        value: fmtMetric(r.key, v),
        rule: r.text,
        match: round1(match * 100),
        hit: match >= 0.5,
        weight: r.weight
      });
    }
    scores[stage] = weightSum ? round1((sum / weightSum) * 100) : 0;
    evidence[stage] = rows;
  }
  let stage = STAGES.reduce((best, s) => (scores[s] > scores[best] ? s : best), STAGES[0]);
  let gate = null;
  // 主升/高潮必须由连板晋级率确认，避免「高度虚高」
  if ((stage === '主升' || stage === '高潮') && m.lbRate != null && m.lbRate < 30) {
    gate = `连板晋级率 ${round1(m.lbRate)}% < 30%，主升/高潮不成立`;
    stage = (scores['分歧'] || 0) >= (scores['试错'] || 0) ? '分歧' : '试错';
  }
  // 极值高潮：涨停/高度/溢价同时到位（涨停 ≥300 家时高度可放宽）
  if (m.zt >= 100 && (m.maxBoard >= 6 || m.zt >= 300) && m.premium != null && m.premium >= 4
    && m.zbRate != null && m.zbRate < 25 && scores['高潮'] >= scores['主升'] - 20) {
    stage = '高潮';
  }
  // 分歧降级：全市场仍是普涨/修复（下跌占比 <35%）时，按发酵期试错处理
  if (stage === '分歧' && m.downRatio != null && m.downRatio < 35 && m.zt >= 60) {
    stage = '试错';
    gate = `全市场下跌占比 ${round1(m.downRatio)}% < 35% 且涨停 ${m.zt} 家，分歧降级为试错（修复/发酵）`;
  } else if (stage === '分歧' && m.lbRate != null && m.lbRate < 20 && m.zbRate != null && m.zbRate < 28) {
    stage = '试错';
    gate = `连板晋级率 ${round1(m.lbRate)}% < 20% 且炸板率 ${round1(m.zbRate)}% < 28%，分歧降级为试错`;
  }
  // 全市场宽度硬规则：普跌日不按强周期处理
  if (m.downRatio != null && m.zt < 120) {
    if (m.downRatio >= 70) {
      stage = '冰点';
      gate = `全市场下跌占比 ${round1(m.downRatio)}% ≥ 70% → 冰点`;
    } else if (m.downRatio >= 60 && COLD_RANK[stage] > COLD_RANK['退潮']) {
      stage = '退潮';
      gate = `全市场下跌占比 ${round1(m.downRatio)}% ≥ 60%，最多退潮`;
    }
  }
  // 跌停极值：跌停扩散且涨停稀少
  if (m.dt != null && m.dt >= 50 && m.zt < 55) {
    stage = '冰点';
    gate = `跌停 ${m.dt} 家 ≥ 50 且涨停 ${m.zt} 家 < 55 → 冰点`;
  }
  return { stage, scores, evidence: evidence[stage] || [], gate };
}

// 情绪节点：阶段转换的确认/失效条件
function nodeOf(stage, m) {
  const calm = m.dt != null && m.dt < 30;
  const firstUp = m.fbRate != null && m.fbRate > 20;
  const relay = m.lbRate != null && m.lbRate >= 40;
  const premUp = m.premium != null && m.premium > 0;
  const lowZb = m.zbRate != null && m.zbRate < 20;
  switch (stage) {
    case '冰点': {
      const turning = calm && firstUp;
      return {
        name: '冰点转折观察', status: turning ? '转折确认' : '等待确认', tone: turning ? 'am' : 'gn',
        desc: '亏钱效应末端，重点看跌停是否收敛、首板是否重新出现。',
        confirm: ['跌停收敛至 30 家以下', '首板晋级率回升至 20% 以上', '出现新题材 2 板'],
        risk: ['跌停继续增加', '高位股补跌'],
        next: turning ? '试错' : '冰点'
      };
    }
    case '试错': {
      const confirmed = relay && m.maxBoard >= 5 && premUp;
      return {
        name: '试错 → 主升确认', status: confirmed ? '主升确认' : '试错中', tone: confirmed ? 'rd' : 'am',
        desc: '资金小仓位试错，等待空间板与晋级率同步确认。',
        confirm: ['连板高度突破 5 板', '连板晋级率 ≥ 40%', '昨涨停溢价转正并扩大'],
        risk: ['晋级率回落', '新题材一日游'],
        next: confirmed ? '主升' : '冰点'
      };
    }
    case '主升': {
      const warn = m.zbRate != null && m.zbRate >= 25;
      return {
        name: '主升加速', status: warn ? '转分歧预警' : '主升延续', tone: warn ? 'am' : 'rd',
        desc: '赚钱效应扩散、主线明确，顺势为主。',
        confirm: ['炸板率维持 20% 以下', '连板高度继续打开', '主线板块持续放量'],
        risk: ['炸板率升破 25%', '高位股断板'],
        next: warn ? '分歧' : '高潮'
      };
    }
    case '高潮': {
      const warn = (m.zbRate != null && m.zbRate >= 18) || (m.premium != null && m.premium < 4);
      return {
        name: '高潮见顶观察', status: warn ? '见顶预警' : '高潮加速', tone: 'rd',
        desc: '一致性极强，空间与溢价处于阶段高位，兑现压力大于机会。',
        confirm: ['涨停家数不再增加', '炸板率开始抬升', '高位股出现断板'],
        risk: ['次日大幅分化', '高位股补跌'],
        next: '分歧'
      };
    }
    case '分歧': {
      const repair = premUp && lowZb;
      return {
        name: '分歧转一致 / 转退潮', status: repair ? '修复转一致' : '转退潮预警', tone: repair ? 'am' : 'gn',
        desc: '高位股分化、资金高低切，观察溢价与炸板率能否修复。',
        confirm: ['昨涨停溢价维持正值', '炸板率回落至 20% 以下', '低位补涨梯队完整'],
        risk: ['溢价转负', '跌停增加'],
        next: repair ? '主升' : '退潮'
      };
    }
    default: {
      const end = calm && firstUp;
      return {
        name: '退潮末端 / 冰点', status: end ? '退潮末端' : '退潮延续', tone: 'gn',
        desc: '接力亏钱、高位股大面，等待跌停收敛与首板重新出现。',
        confirm: ['跌停收敛至 30 家以下', '首板晋级率回升', '高位股停止连续跌停'],
        risk: ['跌停继续扩散', '情绪进入连续冰点'],
        next: end ? '试错' : '冰点'
      };
    }
  }
}

const ADVICE = { 冰点: '≤10%', 试错: '≤20%', 主升: '40%~60%', 高潮: '≤30%', 分歧: '≤30%', 退潮: '≤10%' };

// 当日操作指导：买 / 卖 / 仓位 / 持仓状态 + 确认/失效条件
const OPERATION = {
  冰点: {
    action: '空仓观望', buy: '不买，仅极轻仓试错新周期首板', sell: '已持仓逢反弹减仓或清仓',
    position: '0%~10%', holding: '空仓 / 极轻仓',
    confirm: '次日跌停收敛 + 首板晋级率回升 + 新题材首板出现', invalid: '跌停继续增加或高位股补跌，继续空仓'
  },
  试错: {
    action: '轻仓试错', buy: '仅做首板或空间板确认，小仓位试错', sell: '破位即止损，不恋战',
    position: '10%~20%', holding: '轻仓',
    confirm: '空间板突破 5 板 + 连板晋级率 ≥40% + 溢价转正', invalid: '晋级率回落或新题材一日游'
  },
  主升: {
    action: '顺势持股', buy: '可低吸主线强势股或回踩不破位的核心票', sell: '持有为主，跌破关键支撑再减',
    position: '40%~60%', holding: '半仓 ~ 重仓',
    confirm: '炸板率 <20% + 高度继续打开 + 主线放量', invalid: '炸板率升破 25% 或高位股断板'
  },
  高潮: {
    action: '兑现为主', buy: '不追高，不新开高位仓', sell: '逢高减仓、分批止盈',
    position: '≤30%', holding: '轻仓',
    confirm: '涨停家数不再增加 + 炸板率抬升 + 高位股断板', invalid: '继续加速只减不加，不新开仓'
  },
  分歧: {
    action: '高低切防守', buy: '只做低位补涨或主线低吸，不接高位', sell: '减高位、留低位',
    position: '≤30%', holding: '轻仓',
    confirm: '溢价维持正值 + 炸板率回落 <20% + 低位梯队完整', invalid: '溢价转负或跌停增加'
  },
  退潮: {
    action: '空仓等待', buy: '不买', sell: '清仓或大幅减仓',
    position: '0%~10%', holding: '空仓 / 极轻仓',
    confirm: '跌停收敛 <30 家 + 首板晋级率回升 + 高位股止跌', invalid: '跌停继续扩散，继续空仓'
  }
};

// 仓位阶梯：空仓 → 试错仓 → 标准仓 → 重仓 → 兑现
const POSITION_TIERS = [
  { key: 'empty', label: '空仓', range: '0%~10%', holding: '空仓 / 极轻仓' },
  { key: 'test', label: '试错仓', range: '10%~20%', holding: '轻仓' },
  { key: 'standard', label: '标准仓', range: '40%~60%', holding: '半仓 ~ 重仓' },
  { key: 'heavy', label: '重仓', range: '70%~80%', holding: '重仓' },
  { key: 'exit', label: '兑现', range: '≤30%', holding: '轻仓' }
];

// 重仓节点：只在主升期且 5 项确认同时满足时给出；高潮/分歧之后不直接重仓
function positionPlan(stage, m, previousStage) {
  const conds = [
    { key: 'board', label: '连板高度 ≥5 板', ok: m.maxBoard >= 5 },
    { key: 'lb', label: '连板晋级率 ≥40%', ok: m.lbRate != null && m.lbRate >= 40 },
    { key: 'premium', label: '昨涨停溢价 ≥+3%', ok: m.premium != null && m.premium >= 3 },
    { key: 'zb', label: '炸板率 ≤20%', ok: m.zbRate != null && m.zbRate <= 20 },
    { key: 'breadth', label: '全市场下跌占比 ≤40%', ok: m.downRatio != null && m.downRatio <= 40 }
  ];
  const met = conds.filter((c) => c.ok).length;
  const prevHot = previousStage === '高潮' || previousStage === '分歧';
  let tier = 'standard';
  let status = '标准仓';
  let note = '结构未完全确认，维持标准仓';
  if (stage === '主升') {
    if (met === conds.length && !prevHot) {
      tier = 'heavy';
      status = '重仓确认';
      note = '主升确认，可重仓主线龙头，保留 20% 现金应对分歧';
    } else if (met >= 4) {
      tier = 'standard';
      status = '重仓待确认';
      note = prevHot ? '高潮/分歧之后先不重仓，等二次确认' : '条件接近，次日继续放量走强可加到 70%~80%';
    } else {
      tier = 'standard';
      status = '标准仓';
      note = '主升未完全确认，维持 40%~60%';
    }
  } else if (stage === '试错') {
    tier = 'test';
    status = '试错仓';
    note = '等待主升确认后再加到标准仓/重仓';
  } else if (stage === '冰点' || stage === '退潮') {
    tier = 'empty';
    status = '空仓 / 极轻仓';
    note = '重仓节点未到：需先经历冰点转折与主升确认';
  } else if (stage === '高潮' || stage === '分歧') {
    tier = 'exit';
    status = '兑现 / 轻仓';
    note = '重仓节点已过：高潮/分歧不重仓，逢高兑现';
  }
  const activeIndex = POSITION_TIERS.findIndex((t) => t.key === tier);
  return { ...POSITION_TIERS[activeIndex], tier, status, note, conds, met, total: conds.length, tiers: POSITION_TIERS, activeIndex };
}

function computeSentiment({ pools, quoteMap, sectors, indices, stocks, previous, breadth: marketBreadthInput, previousStage }) {
  const todayItems = pools.today.items || [];
  const prevItems = pools.prev.items || [];
  const todaySet = new Map(todayItems.map((x) => [x.code, x]));
  const prevSet = new Map(prevItems.map((x) => [x.code, x]));

  const ztTotal = pools.today.total || todayItems.length;
  const prevTotal = pools.prev.total || prevItems.length;
  const leader = todayItems.slice().sort((a, b) => (b.boards - a.boards) || (b.amount - a.amount))[0] || null;
  const maxBoard = leader ? leader.boards : 0;

  const consecutive = todayItems.filter((x) => x.boards >= 2).length;
  const prevConsecutive = prevItems.filter((x) => x.boards >= 2);
  const prevFirst = prevItems.filter((x) => x.boards === 1);
  const matchedConsecutive = prevConsecutive.filter((x) => todaySet.has(x.code)).length;
  const matchedFirst = prevFirst.filter((x) => todaySet.has(x.code)).length;
  const broken = prevConsecutive.length - matchedConsecutive;
  const lbRate = prevConsecutive.length ? (matchedConsecutive / prevConsecutive.length) * 100 : null;
  const fbRate = prevFirst.length ? (matchedFirst / prevFirst.length) * 100 : null;

  const premiumList = prevItems
    .map((x) => quoteMap.get(x.code))
    .filter(Boolean)
    .map((q) => q.changePct)
    .filter((v) => Number.isFinite(v));
  const premium = avg(premiumList);
  const bigLossCount = premiumList.filter((v) => v <= -5).length;
  const bigLossRate = premiumList.length ? (bigLossCount / premiumList.length) * 100 : null;

  const zbCount = pools.zb;
  const dtCount = pools.dt;
  const zbRate = zbCount == null ? null : (zbCount / (ztTotal + zbCount)) * 100;

  const risers = (sectors || []).filter((s) => s.changePct > 0).length;
  const fallers = (sectors || []).filter((s) => s.changePct < 0).length;
  const sectorBreadth = risers + fallers ? (risers / (risers + fallers)) * 100 : null;
  // 全市场涨跌家数（优先），缺失时退回板块宽度
  const marketBreadth = marketBreadthInput && marketBreadthInput.total
    ? {
      up: marketBreadthInput.up,
      down: marketBreadthInput.down,
      flat: marketBreadthInput.flat,
      total: marketBreadthInput.total,
      upRatio: marketBreadthInput.upRatio,
      downRatio: marketBreadthInput.downRatio,
      advanceDeclineRatio: marketBreadthInput.advanceDeclineRatio,
      volume: marketBreadthInput.volume,
      volumeRatio: marketBreadthInput.volumeRatio
    }
    : null;
  const breadth = marketBreadth ? marketBreadth.upRatio * 100 : sectorBreadth;

  const shIndex = (indices || []).find((i) => i.code === 'sh000001') || (indices || [])[0] || null;
  const indexChg = shIndex ? shIndex.changePct : null;

  const pes = (stocks || []).map((s) => s.pe).filter((v) => Number.isFinite(v) && v > 0);
  const peMedian = median(pes);
  const turnoverAvg = avg(todayItems.map((x) => x.turnover).filter((v) => v > 0));

  const spaceScore = scoreSpace(maxBoard);
  const premiumScore = scorePremium(premium);
  const lbScore = scoreRate(lbRate, 20, 1.45);
  const fbScore = scoreRate(fbRate, 25, 1.65);
  const zbScore = scoreZbRate(zbRate);
  const dtScore = scoreDt(dtCount);

  const values = { space: spaceScore, premium: premiumScore, lianban: lbScore, first: fbScore, zb: zbScore, dt: dtScore };
  const usable = DIMS.filter((d) => values[d.key] != null);
  const weightSum = usable.reduce((s, d) => s + d.weight, 0);
  const score = weightSum ? usable.reduce((s, d) => s + values[d.key] * d.weight, 0) / weightSum : 50;
  let cycleScore = round1(score);

  // 主流情绪周期六阶段规则判定（涨停/跌停/高度/晋级率/溢价/炸板/宽度/大面）
  const metrics = {
    zt: ztTotal,
    dt: dtCount,
    maxBoard,
    lbRate,
    fbRate,
    premium,
    zbRate,
    downRatio: marketBreadth ? marketBreadth.downRatio * 100 : null,
    bigLossRate,
    volumeRatio: marketBreadth ? marketBreadth.volumeRatio : null
  };
  const stageEval = evaluateStage(metrics);
  const stage = stageEval.stage;
  const node = nodeOf(stage, metrics);
  const plan = positionPlan(stage, metrics, previousStage);
  const macroStage = MACRO_STAGE[stage];
  const macro = { stage: macroStage, phase: CYCLE_PHASE[stage], ...MACRO_META[macroStage] };

  // 视频“情绪温度计”四指标：涨跌家数比、跌停板数量、连板高度、成交量
  const updownScore = breadth == null ? null : clamp(((breadth - 10) / 70) * 100);
  const volumeScore = marketBreadth && marketBreadth.volumeRatio != null
    ? clamp(((marketBreadth.volumeRatio - 0.55) / 0.95) * 100)
    : null;
  const thermoItems = [
    {
      key: 'updown', label: '涨跌家数比', weight: 30, score: updownScore == null ? null : round1(updownScore),
      value: marketBreadth ? `${marketBreadth.up} / ${marketBreadth.down}` : '--',
      note: marketBreadth ? `上涨占比 ${round1(marketBreadth.upRatio * 100)}%` : ''
    },
    {
      key: 'dt', label: '跌停板数量', weight: 25, score: dtScore == null ? null : round1(dtScore),
      value: dtCount == null ? '--' : `${dtCount} 家`,
      note: dtCount == null ? '' : dtCount >= 50 ? '跌停扩散' : dtCount <= 10 ? '跌停收敛' : '中性'
    },
    {
      key: 'board', label: '连板高度', weight: 25, score: spaceScore == null ? null : round1(spaceScore),
      value: `${maxBoard} 板`,
      note: maxBoard >= 6 ? '空间打开' : maxBoard <= 3 ? '高度被压制' : '高度一般'
    },
    {
      key: 'volume', label: '成交量', weight: 20, score: volumeScore == null ? null : round1(volumeScore),
      value: marketBreadth && marketBreadth.volumeRatio != null ? `量比 ${round1(marketBreadth.volumeRatio)}` : '--',
      note: marketBreadth && marketBreadth.volumeRatio != null
        ? `较 5 日均量 ${marketBreadth.volumeRatio >= 1 ? '+' : ''}${round1((marketBreadth.volumeRatio - 1) * 100)}%`
        : ''
    }
  ];
  const thermoUsable = thermoItems.filter((x) => x.score != null);
  const thermoWeight = thermoUsable.reduce((s, x) => s + x.weight, 0);
  const thermometer4 = {
    score: thermoWeight ? round1(thermoUsable.reduce((s, x) => s + x.score * x.weight, 0) / thermoWeight) : null,
    items: thermoItems
  };
  // 宽度硬约束后，周期分封顶到该阶段区间，避免「冰点却显示较高指数」
  if (stage === '冰点' && cycleScore > 21.9) cycleScore = 21.9;
  else if (stage === '退潮' && cycleScore > 39.9) cycleScore = 39.9;
  const emotionIndex = round1(cycleScore / 10);
  const next = { label: node.next, reason: node.confirm[0] };

  const dims = DIMS.map((d) => {
    const raw = values[d.key];
    return { ...d, score: raw == null ? null : round1(raw), strength: raw == null ? '待接入' : strengthOf(raw) };
  });

  // 风险因子（越高越危险）
  const peRisk = peMedian == null ? null : peMedian < 15 ? 22 : peMedian < 30 ? 40 : peMedian < 50 ? 62 : 85;
  const riskFactors = [
    { key: 'zb', label: '炸板率', value: zbRate == null ? '--' : `${round1(zbRate)}%`, risk: zbRate == null ? null : clamp(zbRate * 3.2) },
    { key: 'broken', label: '断板率', value: prevConsecutive.length ? `${broken}/${prevConsecutive.length}` : '--', risk: prevConsecutive.length ? clamp((broken / prevConsecutive.length) * 100) : null },
    { key: 'dt', label: '跌停数', value: dtCount == null ? '--' : `${dtCount} 家`, risk: dtCount == null ? null : clamp(dtCount * 9) },
    { key: 'bigLoss', label: '大面率', value: bigLossRate == null ? '--' : `${round1(bigLossRate)}%`, risk: bigLossRate == null ? null : clamp(bigLossRate * 2.2) },
    { key: 'pe', label: '估值水位', value: peMedian == null ? '--' : `PE ${round1(peMedian)}`, risk: peRisk },
    { key: 'index', label: '宽基涨跌', value: indexChg == null ? '--' : `${indexChg > 0 ? '+' : ''}${round1(indexChg)}%`, risk: indexChg == null ? null : clamp(50 - indexChg * 12) },
    { key: 'breadth', label: '宽度背离', value: breadth == null ? '--' : `${round1(breadth)}%`, risk: breadth == null ? null : clamp(100 - breadth) }
  ];
  const usableRisk = riskFactors.filter((f) => f.risk != null);
  const riskScore = usableRisk.length ? round1(avg(usableRisk.map((f) => f.risk))) : null;
  const riskLabel = riskScore == null ? '待评估' : riskScore >= 65 ? '偏险' : riskScore >= 45 ? '中性' : riskScore >= 28 ? '偏低' : '安全';

  const emotionFactors = [
    { key: 'zt', label: '涨停家数', value: `${ztTotal} 家`, score: clamp(ztTotal / 80 * 100) },
    { key: 'board', label: '连板高度', value: `${maxBoard} 板`, score: spaceScore },
    { key: 'breadth', label: '市场宽度', value: breadth == null ? '--' : `${round1(breadth)}%`, score: breadth == null ? null : breadth },
    { key: 'zb', label: '炸板率', value: zbRate == null ? '--' : `${round1(zbRate)}%`, score: zbScore },
    { key: 'dt', label: '跌停家数', value: dtCount == null ? '--' : `${dtCount} 家`, score: dtScore }
  ];

  // 历史记录：按交易日去重追加
  const hist = (previous && previous.history) ? previous.history.slice() : [];
  const dateKey = pools.date;
  const entry = { date: dateKey, stage, score: cycleScore, index: emotionIndex };
  const existIdx = hist.findIndex((h) => h.date === dateKey);
  if (existIdx >= 0) hist[existIdx] = entry;
  else hist.push(entry);
  hist.sort((a, b) => (a.date < b.date ? -1 : 1));
  const trimmed = hist.slice(-40);
  const scores = trimmed.map((h) => h.score);
  const pct = scores.length ? round1((scores.filter((v) => v <= cycleScore).length / scores.length) * 100) : null;

  const prevDay = trimmed.filter((h) => h.date < dateKey).slice(-1)[0] || null;
  const trend = prevDay == null ? '持平' : cycleScore - prevDay.score > 3 ? '升温' : prevDay.score - cycleScore > 3 ? '降温' : '持平';
  const finalHistory = trimmed.map((h) => ({
    ...h,
    percentile: round1((scores.filter((v) => v <= h.score).length / scores.length) * 100)
  }));

  const highBroken = prevItems.filter((x) => x.boards >= 4 && !todaySet.has(x.code));
  const firstExpansion = prevFirst.length ? todayItems.filter((x) => x.boards === 1).length / prevFirst.length : 0;
  const rotationActive = highBroken.length > 0 && firstExpansion >= 1.1;
  const rotation = {
    active: rotationActive,
    title: rotationActive ? '高低切 / 补涨启动' : '高低切未触发',
    desc: rotationActive
      ? '高位连板出现断板，首板家数同步扩张，资金从高度转向宽度。'
      : '高位股尚未大面积断板，或首板未扩张，切换条件不成立。',
    evidence: [
      `昨日 4 板以上 ${prevItems.filter((x) => x.boards >= 4).length} 家，今日断板 ${highBroken.length} 家${highBroken.length ? `（${highBroken.slice(0, 2).map((x) => x.name).join('、')}）` : ''}`,
      `首板家数 ${todayItems.filter((x) => x.boards === 1).length} 家，较昨日 ${firstExpansion ? `${firstExpansion >= 1 ? '+' : ''}${round1((firstExpansion - 1) * 100)}%` : '--'}`
    ],
    risk: rotationActive ? '退潮初期的高低切多为一日游，需次日承接确认' : '等待高位股断板与首板扩张同步出现'
  };

  // ===== 情绪周期三阶段（主升期 / 震荡期 / 退潮期）=====
  // 可量化口径：以「高位股接力意愿」为核心，辅以情绪温度计
  //   高位股 = 上一交易日 ≥3 连板
  //   接力率 = 高位股今日仍涨停 / 高位股数
  //   高位溢价 = 高位股今日平均涨幅
  const prevHigh = prevItems.filter((x) => (x.boards || 1) >= 3);
  const relayed = prevHigh.filter((x) => todaySet.has(x.code));
  const relayRate = prevHigh.length ? (relayed.length / prevHigh.length) * 100 : null;
  const highPremiumList = prevHigh
    .map((x) => quoteMap.get(x.code))
    .filter(Boolean)
    .map((q) => q.changePct)
    .filter((v) => Number.isFinite(v));
  const highPremium = avg(highPremiumList);

  let phase = '震荡期';
  if (relayRate != null && highPremium != null) {
    if (relayRate >= 50 && highPremium > 0 && (zbRate == null || zbRate < 25)) phase = '主升期';
    else if (relayRate < 25 || highPremium < -2) phase = '退潮期';
  }
  const thermoZone = cycleScore >= 80 ? '过热' : cycleScore >= 60 ? '偏热' : cycleScore >= 40 ? '中性' : cycleScore >= 25 ? '偏冷' : '冰点';
  const PHASE_META = {
    主升期: { tone: 'rd', desc: '高位股接力意愿强、溢价为正，赚钱效应扩散，可顺势参与。' },
    震荡期: { tone: 'am', desc: '高位股接力分化，溢价反复，控制仓位、只做确定性结构。' },
    退潮期: { tone: 'gn', desc: '高位股接力失败、溢价转负，亏钱效应扩散，以防守为主。' }
  };
  const cycle = {
    phase,
    phaseDesc: PHASE_META[phase].desc,
    tone: PHASE_META[phase].tone,
    thermometer: { value: cycleScore, zone: thermoZone },
    relay: {
      highCount: prevHigh.length,
      relayed: relayed.length,
      rate: relayRate == null ? null : round1(relayRate),
      premium: highPremium == null ? null : round1(highPremium),
      stocks: prevHigh.slice(0, 6).map((x) => ({
        name: x.name,
        code: x.code,
        boards: x.boards,
        relayed: todaySet.has(x.code),
        pct: quoteMap.get(x.code) ? round1(quoteMap.get(x.code).changePct) : null
      }))
    },
    rules: [
      '主升期 = 高位股接力率 ≥ 50% 且 高位股平均溢价 > 0 且 炸板率 < 25%',
      '退潮期 = 高位股接力率 < 25% 或 高位股平均溢价 < -2%',
      '其余为震荡期',
      '情绪温度计 = 空间高度 22% + 昨涨停溢价 20% + 连板晋级率 18% + 首板晋级率 12% + 炸板率 12% + 跌停数 16%'
    ]
  };

  const baseConclusion = stage === '高潮'
    ? `情绪处于高潮（周期分 ${cycleScore}），空间 ${maxBoard} 板、昨涨停溢价 ${premium == null ? '--' : `${premium > 0 ? '+' : ''}${round1(premium)}%`}，赚钱效应强但已进入兑现区；建议仓位 ${ADVICE[stage]}。`
    : stage === '主升'
      ? `情绪处于主升（周期分 ${cycleScore}），晋级率与溢价同步走强，可顺势持有；建议仓位 ${ADVICE[stage]}。`
      : stage === '分歧'
        ? `情绪进入分歧（周期分 ${cycleScore}），炸板率 ${zbRate == null ? '--' : `${round1(zbRate)}%`}，注意高位兑现与高低切；建议仓位 ${ADVICE[stage]}。`
        : `情绪处于${stage}（周期分 ${cycleScore}），${STAGE_META[stage].desc}建议仓位 ${ADVICE[stage]}。`;
  const conclusion = stageEval.gate ? `${baseConclusion}（判定修正：${stageEval.gate}）` : baseConclusion;

  const op = OPERATION[stage] || OPERATION['退潮'];
  const operation = {
    ...op,
    action: plan.tier === 'heavy' ? '重仓持有' : op.action,
    position: plan.range,
    holding: plan.holding,
    plan,
    note: marketBreadth
      ? `全市场上涨 ${marketBreadth.up} 家 / 下跌 ${marketBreadth.down} 家（下跌占比 ${round1(marketBreadth.downRatio * 100)}%）`
      : ''
  };

  return {
    date: pools.date,
    prevDate: pools.prevDate,
    computedAt: new Date().toISOString(),
    stage,
    stageDesc: STAGE_META[stage].desc,
    macroStage,
    macro,
    thermometer4,
    positionPlan: plan,
    stageScores: stageEval.scores,
    stageEvidence: stageEval.evidence,
    stageGate: stageEval.gate,
    stageRules: STAGE_RULES_PUBLIC,
    stageMetrics: metrics,
    node,
    score: cycleScore,
    index: emotionIndex,
    trend,
    percentile: pct,
    advice: ADVICE[stage],
    conclusion,
    operation,
    dims,
    weights: DIMS.reduce((s, d) => s + d.weight, 0),
    panel: {
      zt: ztTotal,
      prevZt: prevTotal,
      maxBoard,
      leader: leader ? { name: leader.name, code: leader.code, boards: leader.boards, sector: leader.sector } : null,
      zbRate: zbRate == null ? null : round1(zbRate),
      zbCount,
      premium: premium == null ? null : round1(premium),
      dt: dtCount,
      consecutive,
      broken,
      bigLossRate: bigLossRate == null ? null : round1(bigLossRate),
      lbRate: lbRate == null ? null : round1(lbRate),
      fbRate: fbRate == null ? null : round1(fbRate),
      firstBoard: todayItems.filter((x) => x.boards === 1).length,
      turnoverAvg: turnoverAvg == null ? null : round1(turnoverAvg),
      peMedian: peMedian == null ? null : round1(peMedian),
      breadth: breadth == null ? null : round1(breadth),
      marketBreadth: marketBreadth
        ? {
          up: marketBreadth.up,
          down: marketBreadth.down,
          flat: marketBreadth.flat,
          total: marketBreadth.total,
          upRatio: round1(marketBreadth.upRatio * 100),
          downRatio: round1(marketBreadth.downRatio * 100),
          advanceDeclineRatio: marketBreadth.advanceDeclineRatio == null ? null : round1(marketBreadth.advanceDeclineRatio * 100) / 100,
          volume: marketBreadth.volume,
          volumeRatio: marketBreadth.volumeRatio == null ? null : round1(marketBreadth.volumeRatio * 100) / 100
        }
        : null
    },
    emotionFactors,
    riskFactors,
    risk: { score: riskScore, label: riskLabel },
    rotation,
    cycle,
    stages: STAGES.map((s) => ({ key: s, active: s === stage, desc: STAGE_META[s].desc })),
    history: finalHistory,
    next,
    dragon: leader ? {
      name: leader.name,
      code: leader.code,
      boards: leader.boards,
      note: `${pools.date} 空间最高 ${leader.boards} 板（系统识别）`
    } : null
  };
}

module.exports = { computeSentiment, STAGES, STAGE_META };
