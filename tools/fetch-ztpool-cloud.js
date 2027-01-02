'use strict';
// 通过云服务中转抓取历史涨停池（东财在国内出口可达）
const fs = require('fs');
const BASE = process.env.ZT_BASE || 'https://37mc9difzdo22d5wdlv.traesite.cn';
const KEY = process.env.ZT_KEY || 'zpfetch2027';
const OUT = '/workspace/.cache/ztpool.json';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const kl = JSON.parse(fs.readFileSync('/workspace/.cache/bt-klines-3y.json', 'utf8'));
  const dates = (kl.hs300 || []).map((r) => r.date.replace(/-/g, '')).filter((d) => d >= '20240101');
  const store = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};
  console.log(`交易日 ${dates.length} 个，已有 ${Object.keys(store).filter((k) => store[k] && store[k].length).length} 天有效数据`);
  let ok = 0, empty = 0, fail = 0;
  for (let i = 0; i < dates.length; i++) {
    const d = dates[i];
    if (store[d] && store[d].length) continue;
    let obj = null;
    for (let k = 0; k < 2 && obj == null; k++) {
      try {
        const r = await fetch(`${BASE}/api/_ztpool?date=${d}&k=${KEY}`, { signal: AbortSignal.timeout(25000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        obj = await r.json();
      } catch (e) { await sleep(1200); }
    }
    if (obj == null) { fail++; continue; }
    store[d] = obj.items || [];
    if (store[d].length) ok++; else empty++;
    if ((i + 1) % 20 === 0) {
      fs.writeFileSync(OUT, JSON.stringify(store));
      console.log(`进度 ${i + 1}/${dates.length}，有效 ${ok}，空 ${empty}，失败 ${fail}`);
    }
    await sleep(300);
  }
  fs.writeFileSync(OUT, JSON.stringify(store));
  const all = Object.values(store).flat();
  console.log(`完成：${Object.keys(store).filter((k) => store[k] && store[k].length).length} 天有效，${all.length} 条记录，失败 ${fail} 天`);
})();
