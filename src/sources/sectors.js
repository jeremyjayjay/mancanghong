'use strict';

const { SOURCES } = require('../config');
const { fetchText } = require('../http');

// 新浪行业板块：行业名称、平均涨跌幅、成交额、领涨股
async function fetchSectors() {
  const text = await fetchText(SOURCES.sectors, { encoding: 'gbk' });
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < 0) throw new Error('板块数据格式异常');
  const raw = JSON.parse(text.slice(start, end + 1));
  const list = Object.values(raw)
    .map((line) => {
      const f = String(line).split(',');
      if (f.length < 13) return null;
      return {
        code: f[0],
        name: f[1],
        count: Number(f[2]) || 0,
        changePct: Number(f[5]) || 0,
        amount: Number(f[6]) || 0,
        marketCap: Number(f[7]) || 0,
        leaderCode: f[8],
        leaderPrice: Number(f[9]) || 0,
        leaderChangePct: Number(f[11]) || 0,
        leaderName: f[12]
      };
    })
    .filter((s) => s && s.name)
    .sort((a, b) => b.changePct - a.changePct);
  if (!list.length) throw new Error('板块数据为空');
  return list;
}

module.exports = { fetchSectors };
