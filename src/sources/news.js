'use strict';

const { SOURCES } = require('../config');
const { fetchText } = require('../http');

const pad = (n) => String(n).padStart(2, '0');
const toTime = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

// 只保留可能与金融市场相关的政务文件，过滤党务、人事等无关条目
const ECON_WORDS = ['经济', '金融', '财政', '货币', '资本市场', '证券', '银行', '保险', '产业', '制造', '消费', '投资', '外贸', '关税', '科技', '创新', '能源', '房地产', '就业', '税收', '减税', '民营', '中小企业', '数据', '人工智能', '价格', '市场', '改革', '开放', '补贴', '专项债', '国债', '基金', '监管', '风险', '国企', '央企', '平台', '贸易', '物流', '农业', '粮食', '医药', '汽车', '光伏', '算力'];

// 国务院最新政策文件（官方发布）
async function fetchPolicy() {
  const raw = await fetchText(SOURCES.policy);
  const list = JSON.parse(raw);
  if (!Array.isArray(list)) throw new Error('政策数据格式异常');
  const cutoff = Date.now() - 120 * 86400000;
  return list
    .filter((it) => it.TITLE && it.URL)
    .filter((it) => ECON_WORDS.some((w) => `${it.TITLE}${it.SUB_TITLE || ''}`.includes(w)))
    .filter((it) => {
      const t = Date.parse(`${it.DOCRELPUBTIME}T00:00:00+08:00`);
      return !Number.isFinite(t) || t >= cutoff;
    })
    .slice(0, 30)
    .map((it) => ({
      id: it.URL,
      title: it.TITLE,
      digest: it.SUB_TITLE || '',
      url: it.URL,
      time: `${it.DOCRELPUBTIME} 00:00`,
      source: '中国政府网',
      rawSource: 'gov.cn'
    }));
}

// 东方财富 7×24 快讯
async function fetchEastmoneyNews() {
  const text = await fetchText(SOURCES.emNews, { referer: 'https://kuaixun.eastmoney.com/' });
  const json = JSON.parse(text.replace(/^\s*var\s+ajaxResult\s*=\s*/, '').replace(/;\s*$/, ''));
  const list = (json && json.LivesList) || [];
  return list
    .filter((it) => it.title)
    .map((it) => ({
      id: it.newsid || it.url_w,
      title: it.title,
      digest: (it.digest || '').replace(/\s+/g, ' ').slice(0, 160),
      url: it.url_w || it.url_m,
      time: it.showtime || '',
      source: '东方财富快讯',
      rawSource: 'eastmoney'
    }));
}

// 东方财富热点财经（人工/算法推荐位，热度高于普通快讯）
async function fetchEastmoneyHotNews() {
  const text = await fetchText(SOURCES.emHot, { referer: 'https://finance.eastmoney.com/' });
  const json = JSON.parse(text);
  const list = (json && json.data && json.data.list) || [];
  return list
    .filter((it) => it.title)
    .map((it) => ({
      id: it.code || it.uniqueUrl,
      title: it.title,
      digest: (it.summary || '').replace(/\s+/g, ' ').slice(0, 160),
      url: it.url || it.uniqueUrl,
      time: (it.showTime || '').slice(0, 16),
      source: '东方财富热点',
      rawSource: 'em-hot',
      hot: true
    }));
}

// 新浪财经滚动新闻
async function fetchSinaNews() {
  const text = await fetchText(SOURCES.sinaNews);
  const json = JSON.parse(text);
  const list = (json && json.result && json.result.data) || [];
  return list
    .filter((it) => it.title)
    .map((it) => ({
      id: it.docid || it.url,
      title: it.title,
      digest: (it.intro || it.summary || '').replace(/\s+/g, ' ').slice(0, 160),
      url: it.url || it.wapurl,
      time: it.ctime ? toTime(new Date(Number(it.ctime) * 1000)) : '',
      source: it.media_name || '新浪财经',
      rawSource: 'sina'
    }));
}

module.exports = { fetchPolicy, fetchEastmoneyNews, fetchEastmoneyHotNews, fetchSinaNews };
