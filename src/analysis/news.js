'use strict';

// 规则引擎：可信度分级 + 利好利空打分 + 板块归因 + 资金面判断
// 说明：当前为关键词加权规则模型，可替换为 LLM 推理，接口保持不变。

const TIERS = {
  A: { label: '官方权威', weight: 1.5 },
  B: { label: '主流财经', weight: 1.0 },
  C: { label: '综合资讯', weight: 0.7 }
};

const OFFICIAL_CONTENT = ['国务院', '国常会', '中共中央', '证监会', '中国人民银行', '央行', '财政部', '发改委', '工信部', '金融监管总局', '住建部', '商务部', '国家统计局', '国新办', '国资委'];
const OFFICIAL_SOURCES = ['中国政府网', '证监会', '新华社', '人民日报'];
const MEDIA_B = ['财联社', '证券时报', '上海证券报', '中国证券报', '经济日报', '第一财经', '每日经济新闻', '东方财富', '新浪财经', '21世纪经济报道'];

const POSITIVE = [
  ['降准', 2], ['降息', 2], ['长期资金入市', 2], ['平准基金', 2], ['万亿', 2], ['超预期', 2], ['重大利好', 2], ['全面放开', 2],
  ['回购', 1.5], ['增持', 1.5], ['上调', 1], ['利好', 1.5], ['突破', 1], ['获批', 1.2], ['补贴', 1], ['减税', 1.2], ['降费', 1],
  ['扩内需', 1.2], ['稳增长', 1], ['提振', 1], ['回暖', 1], ['复苏', 1], ['新高', 1], ['中标', 1], ['订单', 1], ['投产', 1],
  ['增长', 0.6], ['支持', 0.5], ['鼓励', 0.6], ['加快', 0.5], ['落地', 0.5], ['签约', 0.6], ['净投放', 1.5], ['宽松', 1.5]
];
const NEGATIVE = [
  ['加息', 2], ['缩表', 2], ['制裁', 2], ['关税', 1.5], ['暴跌', 2], ['违约', 2], ['退市', 2], ['立案调查', 2], ['重大处罚', 2],
  ['下调评级', 1.8], ['亏损', 1.2], ['减持', 1.2], ['净回笼', 1.5], ['收紧', 1.2], ['利空', 1.5], ['下滑', 1], ['下跌', 1],
  ['处罚', 1], ['承压', 0.8], ['回落', 0.6], ['减产', 1], ['终止', 0.8], ['取消', 0.6], ['风险', 0.4], ['监管', 0.4], ['暂停', 0.6]
];

const SECTOR_MAP = [
  ['半导体', ['芯片', '半导体', '光刻', '晶圆', '集成电路', '存储']],
  ['AI算力', ['人工智能', 'AI', '算力', '大模型', '英伟达', '黄仁勋', 'GPU', '数据中心', '服务器', '光模块']],
  ['机器人', ['机器人', '具身智能', '减速器', '人形']],
  ['新能源', ['新能源', '锂电', '储能', '光伏', '风电', '电池', '充电桩']],
  ['汽车', ['汽车', '智能驾驶', '车企', '新能源车', '整车']],
  ['医药', ['医药', '创新药', '医疗', '疫苗', '医保', 'CXO', '生物医药', '生物制造', '医疗器械']],
  ['券商', ['券商', '证券公司', '资本市场', '注册制', 'IPO', '并购重组', '北交所', 'A股', '维稳', '护盘', '两融']],
  ['化工新材料', ['化工', '聚苯硫醚', '新材料', '反倾销', '化纤', '农药', '钛白粉']],
  ['出口链', ['关税', '外贸', '出口', '跨境电商', '港口', '航运']],
  ['银行', ['银行', '存款', '信贷', 'LPR']],
  ['地产', ['房地产', '楼市', '地产', '保交楼', '城中村']],
  ['消费', ['消费', '白酒', '食品', '家电', '零售', '免税']],
  ['军工', ['军工', '国防', '航天', '航空', '导弹']],
  ['有色', ['黄金', '铜价', '稀土', '有色', '锂矿']],
  ['红利电力', ['电力', '煤炭', '高股息', '红利', '核电']],
  ['通信', ['通信', '5G', '6G', '运营商', '卫星']],
  ['互联网', ['互联网', '平台经济', '电商', '游戏']],
  ['农业', ['农业', '种业', '养殖', '粮食']],
  ['金融', ['金融', '保险', '信托', '理财']]
];

const INTL = ['美联储', '美股', '纳斯达克', '道琼斯', '标普', '特朗普', '美国', '欧盟', '日本央行', '欧洲央行', '原油', '美元', '汇率', '英伟达', '黄仁勋', 'OpenAI', '台积电', '关税', '制裁', '地缘', '俄乌', '中东', 'OPEC'];

const LIQ_EASY = ['降准', '降息', '逆回购', 'MLF', '净投放', '流动性充裕', '宽松', '再贷款'];
const LIQ_TIGHT = ['加息', '缩表', '净回笼', '收紧', '流动性紧张', '赎回', '提高准备金'];

function scoreText(text) {
  let score = 0;
  const hits = [];
  for (const [word, w] of POSITIVE) {
    if (text.includes(word)) { score += w; hits.push({ word, dir: 1 }); }
  }
  for (const [word, w] of NEGATIVE) {
    if (text.includes(word)) { score -= w; hits.push({ word, dir: -1 }); }
  }
  return { score: Math.max(-5, Math.min(5, Number(score.toFixed(2)))), hits };
}

function resolveTier(item, text, intlSource) {
  if (item.rawSource === 'gov.cn' || OFFICIAL_SOURCES.includes(item.source)) return { tier: 'A', reason: '官方发布渠道' };
  if (intlSource) return { tier: 'B', reason: '国际财经媒体' };
  if (OFFICIAL_CONTENT.some((k) => text.includes(k))) return { tier: 'A', reason: '涉及官方政策主体' };
  if (MEDIA_B.some((k) => item.source.includes(k))) return { tier: 'B', reason: '主流财经媒体' };
  return { tier: 'C', reason: '综合资讯来源' };
}

function detectLiquidity(text) {
  const easy = LIQ_EASY.filter((k) => text.includes(k));
  const tight = LIQ_TIGHT.filter((k) => text.includes(k));
  if (easy.length && easy.length >= tight.length) return { dir: 'easy', label: '偏宽松', hits: easy };
  if (tight.length) return { dir: 'tight', label: '偏收紧', hits: tight };
  return null;
}

function analyzeItem(item) {
  const text = `${item.title} ${item.digest || ''}`;
  const intlSource = /环球|国际|华尔街|路透|彭博|美股/.test(item.source || '');
  const { tier, reason } = resolveTier(item, text, intlSource);
  const { score, hits } = scoreText(text);
  const isIntl = intlSource || INTL.some((k) => text.includes(k));
  const sectors = SECTOR_MAP.filter(([, kws]) => kws.some((k) => text.includes(k))).map(([name]) => name);
  const direction = score >= 0.8 ? 'positive' : score <= -0.8 ? 'negative' : 'neutral';
  const strength = Math.abs(score) >= 2.5 ? '强' : Math.abs(score) >= 1.2 ? '中' : Math.abs(score) >= 0.8 ? '弱' : '—';
  const liquidity = detectLiquidity(text);
  const isPolicy = tier === 'A' && !isIntl && (OFFICIAL_CONTENT.some((k) => text.includes(k)) || item.rawSource === 'gov.cn');

  return {
    ...item,
    tier,
    tierLabel: TIERS[tier].label,
    tierWeight: TIERS[tier].weight,
    tierReason: reason,
    region: isIntl ? '国际' : '国内',
    category: isPolicy ? '政策' : isIntl ? '国际' : '产业市场',
    sentiment: {
      score,
      direction,
      strength,
      label: direction === 'positive' ? (strength === '强' ? '强利好' : '利好') : direction === 'negative' ? (strength === '强' ? '强利空' : '利空') : '中性',
      hits: hits.slice(0, 5)
    },
    sectors,
    liquidity
  };
}

function dedupe(items) {
  const seen = new Set();
  const out = [];
  for (const it of items) {
    const key = (it.title || '').replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, '').slice(0, 26);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(it);
  }
  return out;
}

function buildSummary(items) {
  let weighted = 0;
  let weightSum = 0;
  const counts = { positive: 0, negative: 0, neutral: 0 };
  const sectorScore = new Map();
  let easy = 0;
  let tight = 0;
  let policyCount = 0;

  for (const it of items) {
    counts[it.sentiment.direction] += 1;
    weighted += it.sentiment.score * it.tierWeight;
    weightSum += it.tierWeight;
    if (it.category === '政策') policyCount += 1;
    if (it.liquidity) it.liquidity.dir === 'easy' ? (easy += 1) : (tight += 1);
    for (const s of it.sectors) {
      const cur = sectorScore.get(s) || { score: 0, count: 0 };
      cur.score += it.sentiment.score * it.tierWeight;
      cur.count += 1;
      sectorScore.set(s, cur);
    }
  }

  const avg = weightSum ? weighted / weightSum : 0;
  const index = Math.round(Math.max(0, Math.min(100, 50 + avg * 12)));
  const ranked = [...sectorScore.entries()]
    .map(([sector, v]) => ({ sector, score: Number(v.score.toFixed(2)), count: v.count }))
    .sort((a, b) => b.score - a.score);

  const liquidityLabel = easy > tight ? '偏宽松' : tight > easy ? '偏收紧' : '中性';

  // 资讯温度：0 冰点（利空集中）→ 100 沸点（利好集中）
  const tempOf = (subset) => {
    let w = 0;
    let ws = 0;
    for (const it of subset) {
      w += it.sentiment.score * it.tierWeight;
      ws += it.tierWeight;
    }
    const score = Math.round(Math.max(0, Math.min(100, 50 + (ws ? w / ws : 0) * 14)));
    const label = score <= 20 ? '冰点' : score <= 40 ? '偏冷' : score <= 60 ? '中性' : score <= 80 ? '偏热' : '沸点';
    return { score, label, count: subset.length };
  };
  const temperature = {
    overall: tempOf(items),
    policy: tempOf(items.filter((it) => it.category === '政策')),
    intl: tempOf(items.filter((it) => it.region === '国际'))
  };

  return {
    sentimentIndex: index,
    mood: index >= 65 ? '偏多' : index >= 55 ? '谨慎偏多' : index >= 45 ? '中性' : index >= 35 ? '谨慎偏空' : '偏空',
    counts,
    policyCount,
    liquidity: { label: liquidityLabel, easy, tight },
    temperature,
    topPositiveSectors: ranked.filter((r) => r.score > 0).slice(0, 5),
    topNegativeSectors: ranked.filter((r) => r.score < 0).sort((a, b) => a.score - b.score).slice(0, 5),
    narrative: buildNarrative(index, liquidityLabel, ranked, items)
  };
}

function buildNarrative(index, liquidityLabel, ranked, items) {
  const parts = [];
  if (index >= 60) parts.push('资讯面整体偏多，政策与产业催化占优');
  else if (index <= 40) parts.push('资讯面整体偏空，需控制风险敞口');
  else parts.push('资讯面多空交织，等待主线进一步确认');
  if (liquidityLabel === '偏宽松') parts.push('资金面释放宽松信号，利于风险资产估值修复');
  if (liquidityLabel === '偏收紧') parts.push('资金面存在收紧迹象，关注高估值板块承压');
  const top = ranked.find((r) => r.score > 0);
  const bad = [...ranked].reverse().find((r) => r.score < 0);
  if (top) parts.push(`${top.sector}板块获得最强利好共振（${top.count} 条相关资讯）`);
  if (bad) parts.push(`${bad.sector}板块情绪偏弱，注意事件冲击`);
  const policy = items.find((it) => it.tier === 'A' && it.category === '政策');
  if (policy) parts.push(`最高等级政策信号：${policy.title.slice(0, 40)}`);
  return parts.join('；') + '。';
}

function recencyFactor(timeStr, now) {
  if (!timeStr) return 0.3;
  const t = Date.parse(`${String(timeStr).slice(0, 16).replace(' ', 'T')}:00+08:00`);
  if (!Number.isFinite(t)) return 0.3;
  const hours = (now - t) / 3600000;
  if (hours < 0) return 1;
  if (hours <= 6) return 1;
  if (hours <= 24) return 0.72;
  if (hours <= 48) return 0.5;
  if (hours <= 96) return 0.3;
  return 0.12;
}

// 最新热点新闻 → 热门板块映射
// 热度 = Σ(来源权重 × 时效权重)，东财热点推荐位额外加权
function buildHotSectors(items) {
  const now = Date.now();
  const map = new Map();
  for (const it of items) {
    if (!it.sectors || !it.sectors.length) continue;
    const recency = recencyFactor(it.time, now);
    if (recency < 0.2) continue;
    const hotBoost = it.rawSource === 'em-hot' ? 1.45 : 1;
    const w = it.tierWeight * recency * hotBoost;
    for (const sector of it.sectors) {
      const cur = map.get(sector) || { sector, heat: 0, count: 0, hotCount: 0, weighted: 0, weightSum: 0, items: [] };
      cur.heat += w;
      cur.count += 1;
      cur.weighted += it.sentiment.score * w;
      cur.weightSum += w;
      if (it.hot) cur.hotCount += 1;
      cur.items.push(it);
      map.set(sector, cur);
    }
  }
  const list = [...map.values()].filter((x) => x.count > 0);
  if (!list.length) return [];
  const maxHeat = Math.max(...list.map((x) => x.heat));
  return list
    .map((x) => {
      const avgScore = x.weightSum ? x.weighted / x.weightSum : 0;
      const sorted = [...x.items].sort((a, b) => (b.time || '').localeCompare(a.time || ''));
      const lead = sorted.find((i) => i.hot) || sorted[0];
      return {
        sector: x.sector,
        heat: Math.round((x.heat / maxHeat) * 100),
        count: x.count,
        hotCount: x.hotCount,
        direction: avgScore >= 0.6 ? 'positive' : avgScore <= -0.6 ? 'negative' : 'neutral',
        sentiment: Number(avgScore.toFixed(2)),
        label: avgScore >= 0.6 ? '利好' : avgScore <= -0.6 ? '利空' : '中性',
        latestAt: sorted[0].time || '',
        lead: lead ? { title: lead.title, url: lead.url, source: lead.source, time: lead.time, hot: !!lead.hot } : null,
        headlines: sorted.slice(0, 3).map((i) => ({ title: i.title, url: i.url, time: i.time, hot: !!i.hot }))
      };
    })
    .sort((a, b) => b.heat - a.heat)
    .slice(0, 10);
}

function analyzeNews(rawItems) {
  const analyzed = dedupe(rawItems)
    .map(analyzeItem)
    .sort((a, b) => (b.time || '').localeCompare(a.time || ''));
  const summary = buildSummary(analyzed);
  summary.hotSectors = buildHotSectors(analyzed);
  summary.hotCount = analyzed.filter((i) => i.hot).length;
  return { items: analyzed, summary };
}

module.exports = { analyzeNews };
