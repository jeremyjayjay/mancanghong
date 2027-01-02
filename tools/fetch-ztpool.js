'use strict';
// 抓取历史涨停池（东财），补齐「首次封板时间 / 炸板次数 / 换手率 / 连板数」等日 K 拿不到的字段
// 用法：node tools/fetch-ztpool.js [起始日期 YYYYMMDD] [结束日期 YYYYMMDD]
// 输出：.cache/ztpool.json（按交易日聚合，可断点续跑；已抓过的日期自动跳过）
const fs = require('fs');
const path = require('path');
const https = require('https');
const { fetchKlineWithFallback } = require('../src/sources/market');

const OUT = path.join(__dirname, '..', '.cache', 'ztpool.json');
const START = process.argv[2] || '20240101';
const END = process.argv[3] || new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10).replace(/-/g, '');
const RETRY = 3;
const UA = { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36', Referer: 'https://quote.eastmoney.com/' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fetchPool(date) {
  const url = `https://push2ex.eastmoney.com/getTopicZTPool?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=600&sort=fbt:asc&date=${date}`;
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: UA, timeout: 10000 }, (res) => {
      let b = '';
      res.on('data', (d) => (b += d));
      res.on('end', () => {
        try {
          const j = JSON.parse(b);
          const pool = (j.data || {}).pool || [];
          resolve(pool.map((it) => ({
            code: `${it.m === 1 ? 'sh' : 'sz'}${it.c}`,
            name: it.n,
            price: (Number(it.p) || 0) / 1000,
            chg: Number(it.zdp) || 0,
            amount: Number(it.amount) || 0,
            turnover: Number(it.hs) || 0,          // 换手率
            boards: Number(it.lbc) || 1,           // 连板数
            openBoards: Number(it.zbc) || 0,       // 炸板次数
            firstSeal: it.fbt ? String(it.fbt).padStart(6, '0') : null,  // 首次封板 HHMMSS
            lastSeal: it.lbt ? String(it.lbt).padStart(6, '0') : null,   // 最后封板 HHMMSS
            fund: Number(it.fund) || 0,            // 封单额
            sector: it.hybk || ''
          })));
        } catch (e) { reject(new Error(`解析失败: ${b.slice(0, 60)}`)); }
      });
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('超时')); });
    req.on('error', reject);
  });
}

(async () => {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  const store = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};
  console.log(`缓存文件：${OUT}（已有 ${Object.keys(store).length} 个交易日）`);
  let hs = [];
  try {
    hs = await fetchKlineWithFallback('sh000300', 900);
  } catch (e) {
    console.error('取交易日历失败：', e.message);
    process.exit(1);
  }
  const dates = hs.map((r) => r.date.replace(/-/g, '')).filter((d) => d >= START && d <= END);
  console.log(`待处理交易日 ${dates.length} 个（${START} ~ ${END}）`);
  let added = 0, fail = 0;
  for (let i = 0; i < dates.length; i++) {
    const d = dates[i];
    if (store[d] && store[d].length) continue;
    let items = null;
    for (let k = 0; k < RETRY && items == null; k++) {
      try { items = await fetchPool(d); }
      catch (e) { console.log(`  ${d} 第 ${k + 1} 次失败：${e.message}`); await sleep(2000); }
    }
    if (items == null) { fail++; continue; }
    store[d] = items;
    added++;
    if (added % 10 === 0) fs.writeFileSync(OUT, JSON.stringify(store));
    if ((i + 1) % 25 === 0) console.log(`进度 ${i + 1}/${dates.length}，新增 ${added} 天，失败 ${fail} 天`);
    await sleep(800 + Math.random() * 400);
  }
  fs.writeFileSync(OUT, JSON.stringify(store));
  const all = Object.values(store).flat();
  const early = all.filter((x) => x.firstSeal && Number(x.firstSeal) <= 100000).length;
  const clean = all.filter((x) => x.openBoards === 0).length;
  console.log(`\n完成：${Object.keys(store).length} 个交易日，${all.length} 条涨停记录，失败 ${fail} 天`);
  console.log(`早盘封板(≤10:00) ${early} 条（${((early / Math.max(1, all.length)) * 100).toFixed(1)}%）｜零炸板 ${clean} 条（${((clean / Math.max(1, all.length)) * 100).toFixed(1)}%）`);
})();
