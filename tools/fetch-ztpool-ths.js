'use strict';
// 同花顺涨停池抓取（支持最近约 1 年历史）：补齐首次封板时间 / 炸板次数
const fs = require('fs');
const OUT = process.argv[2] || '/workspace/.cache/ztpool-ths.json';
const FROM = process.argv[3] || '20251201';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const FIELDS = '199112,10,9001,330323,330324,330325,9002,330329,133971,133970,1968584,3475914,9003,9004';

function sealTime(ts) {
  if (!ts) return null;
  const t = new Date(Number(ts) * 1000 + 8 * 3600 * 1000);
  return `${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}${pad(t.getUTCSeconds())}`;
}

async function fetchDay(date) {
  const out = [];
  for (let page = 1; page <= 5; page++) {
    const url = `https://data.10jqka.com.cn/dataapi/limit_up/limit_up_pool?page=${page}&limit=100&field=${FIELDS}&filter=HS,GEM2STAR&order_field=330324&order_type=0&date=${date}`;
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://data.10jqka.com.cn/' }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    const info = (j.data && j.data.info) || [];
    for (const it of info) {
      out.push({
        code: `${String(it.code).startsWith('6') ? 'sh' : 'sz'}${it.code}`,
        name: it.name || '',
        chg: Number(it.change_rate) || 0,
        firstSeal: sealTime(it.first_limit_up_time),
        lastSeal: sealTime(it.last_limit_up_time),
        openBoards: Number(it.open_num) || 0,
        type: it.limit_up_type || '',
        orderVolume: Number(it.order_volume) || 0,
        amount: Number(it.order_amount) || 0,
        turnover: Number(it.turnover_rate) || 0,
        fund: Number(it.currency_value) || 0
      });
    }
    const total = Number((j.data && j.data.page && j.data.page.total) || 0);
    if (!info.length || out.length >= total) break;
    await sleep(400);
  }
  return out;
}

(async () => {
  const kl = JSON.parse(fs.readFileSync('/workspace/.cache/bt-klines-3y.json', 'utf8'));
  const dates = (kl.hs300 || []).map((r) => r.date.replace(/-/g, '')).filter((d) => d >= FROM);
  const store = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {};
  console.log(`待抓 ${dates.length} 个交易日（${FROM} 起）`);
  let ok = 0, empty = 0, fail = 0;
  for (let i = 0; i < dates.length; i++) {
    const d = dates[i];
    if (store[d] && store[d].length) { ok++; continue; }
    let items = null;
    for (let k = 0; k < 2 && items == null; k++) {
      try { items = await fetchDay(d); } catch (e) { await sleep(1500); }
    }
    if (items == null) { fail++; continue; }
    store[d] = items;
    if (items.length) ok++; else empty++;
    if ((i + 1) % 20 === 0) {
      fs.writeFileSync(OUT, JSON.stringify(store));
      console.log(`进度 ${i + 1}/${dates.length}，有效 ${ok}，空 ${empty}，失败 ${fail}`);
    }
    await sleep(900);
  }
  fs.writeFileSync(OUT, JSON.stringify(store));
  const days = Object.keys(store).filter((k) => store[k] && store[k].length);
  const all = days.flatMap((k) => store[k]);
  const am = all.filter((x) => x.firstSeal && Number(x.firstSeal) <= 120000).length;
  console.log(`完成：${days.length} 天有效，${all.length} 条记录，失败 ${fail} 天`);
  console.log(`12 点前封板 ${am} 条（${((am / Math.max(1, all.length)) * 100).toFixed(1)}%）`);
})();
