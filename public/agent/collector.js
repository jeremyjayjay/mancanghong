'use strict';

// 全市场 1 分钟行情采集器（本机运行，零依赖，Node 20+）
// 每分钟拉取一轮全 A 快照，用累计成交量/额做差得到该分钟的量额，按日分区追加落盘：
//   <data-dir>/2026-12-19/min.ndjson   格式：HHMM,code,price,vol(手),amt(元)
// 15:05（收盘后 5 分钟）补采最后一分钟并压缩为 min.ndjson.gz、写 done.json 固化标记，之后删除明文。
// 周末与休市日自动待机，不做任何采集。
// 用法：
//   node collector.js --data-dir "E:\quant-data"                 常驻采集（双击直接启动）
//   node collector.js --data-dir "E:\quant-data" --verify        体检最近 10 个交易日落盘情况（适合周末跑）
//   node collector.js --data-dir "E:\quant-data" --finalize      手动固化当天已有数据（补归档 + 写标记）

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const argv = process.argv.slice(2);
const argOf = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
};
const DATA_DIR = path.resolve(argOf('data-dir', process.env.QUANT_DATA_DIR || path.join(__dirname, 'data')));
const BATCH = Math.max(10, Math.min(80, Number(argOf('batch', 40)) || 40));
const CONC = Math.max(1, Math.min(6, Number(argOf('concurrency', 3)) || 3));
const PAUSE = Math.max(0, Number(argOf('pause', 60)) || 60);
// 15:00 之后再等 N 分钟做收盘固化，留出收盘集合竞价的结算时间
const FINALIZE_DELAY = Math.max(1, Math.min(30, Number(argOf('finalize-delay', 5)) || 5));
const FINALIZE_MIN = 900 + FINALIZE_DELAY;
const UNIVERSE_FILE = path.join(DATA_DIR, 'universe.json');
const LOG_DIR = path.join(DATA_DIR, 'logs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const bjNow = () => new Date(Date.now() + 8 * 3600 * 1000);

function log(msg) {
  const d = bjNow();
  const line = `${d.toISOString().slice(0, 19).replace('T', ' ')} ${msg}`;
  console.log(line);
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(path.join(LOG_DIR, `${d.toISOString().slice(0, 10)}.log`), `${line}\n`);
  } catch (err) { /* 日志失败不影响采集 */ }
}

function dayDir(date) {
  const dir = path.join(DATA_DIR, date);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function writeHealth(obj) {
  try { fs.writeFileSync(path.join(DATA_DIR, 'health.json'), JSON.stringify(obj, null, 2)); } catch (err) {}
}

// 沪深京全 A 列表（新浪分页接口），每天刷新一次
async function fetchUniverse() {
  const out = [];
  for (let page = 1; page <= 80; page++) {
    const url = `https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=${page}&num=100&sort=symbol&asc=1&node=hs_a`;
    let arr = null;
    try {
      const r = await fetch(url, { headers: { Referer: 'https://finance.sina.com.cn' } });
      const text = await r.text();
      arr = JSON.parse(text);
    } catch (err) {
      if (page === 1) throw new Error(`全市场代码表获取失败：${err.message}`);
      break;
    }
    if (!Array.isArray(arr) || !arr.length) break;
    for (const it of arr) {
      if (!it.symbol || !it.name) continue;
      out.push({ code: String(it.symbol).toLowerCase(), name: String(it.name) });
    }
    if (arr.length < 100) break;
  }
  if (!out.length) throw new Error('全市场代码表为空');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(UNIVERSE_FILE, JSON.stringify({ at: new Date().toISOString(), count: out.length, items: out }));
  return out;
}

async function universe() {
  try {
    const j = JSON.parse(fs.readFileSync(UNIVERSE_FILE, 'utf8'));
    if (Array.isArray(j.items) && j.items.length && Date.now() - Date.parse(j.at) < 24 * 3600 * 1000) return j.items;
  } catch (err) {}
  const items = await fetchUniverse();
  log(`全市场代码表已更新：${items.length} 只`);
  return items;
}

// 腾讯批量快照（GBK）：价格 / 累计量(手) / 累计额(万元)
async function fetchBatch(codes) {
  const r = await fetch(`https://qt.gtimg.cn/q=${codes.join(',')}`, { headers: { Referer: 'https://gu.qq.com/' } });
  const buf = Buffer.from(await r.arrayBuffer());
  const text = new TextDecoder('gbk').decode(buf);
  const out = new Map();
  for (const line of text.split(';')) {
    const m = line.match(/v_(\w+)="([^"]*)"/);
    if (!m) continue;
    const f = m[2].split('~');
    if (f.length < 39 || !f[3]) continue;
    const price = Number(f[3]);
    const vol = Number(f[36]);          // 手，当日累计
    const amt = Number(f[37]) * 10000;  // 元，当日累计
    if (!(price > 0) || !(vol >= 0)) continue;
    out.set(m[1].toLowerCase(), { price, vol, amt });
  }
  return out;
}

const prev = new Map();     // code -> { date, vol, amt }
const noTradeDate = new Set(); // 已判定休市（全市场零成交）的日期
let curDate = null;
let dateCodes = 0;

function minuteTag(now = bjNow()) {
  return `${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}`;
}

async function round(codes, forceTag) {
  const now = bjNow();
  const date = now.toISOString().slice(0, 10);
  const tag = forceTag || minuteTag(now);
  if (date !== curDate) { prev.clear(); curDate = date; }
  const started = Date.now();
  const lines = [];
  let totalDv = 0;
  let ok = 0;
  let fail = 0;

  for (let i = 0; i < codes.length; i += BATCH * CONC) {
    const group = [];
    for (let k = 0; k < CONC; k++) {
      const part = codes.slice(i + k * BATCH, i + (k + 1) * BATCH);
      if (part.length) group.push(part);
    }
    const results = await Promise.all(group.map((part) => fetchBatch(part).catch(() => null)));
    for (const m of results) {
      if (!m) { fail++; continue; }
      for (const [code, q] of m) {
        const p = prev.get(code);
        if (p && p.date === date) {
          const dv = Math.max(0, q.vol - p.vol);
          const da = Math.max(0, q.amt - p.amt);
          if (dv > 0 || q.price > 0) lines.push(`${tag},${code},${q.price},${dv},${Math.round(da)}`);
          totalDv += dv;
        }
        prev.set(code, { date, vol: q.vol, amt: q.amt });
        ok++;
      }
    }
    await sleep(PAUSE);
  }

  // 全市场零成交说明不是交易日（节假日休市），不落盘，避免写出整天零量的脏数据
  if (lines.length && totalDv > 0) {
    const file = path.join(dayDir(date), 'min.ndjson');
    fs.appendFileSync(file, `${lines.join('\n')}\n`);
  } else if (lines.length && !noTradeDate.has(date)) {
    noTradeDate.add(date);
    log(`${date} 全市场无成交，判定为休市，本轮不落盘`);
  }
  dateCodes = ok;
  writeHealth({
    updatedAt: new Date().toISOString(),
    date,
    minute: tag,
    stocks: ok,
    batchesFailed: fail,
    rows: totalDv > 0 ? lines.length : 0,
    roundMs: Date.now() - started,
    universe: codes.length
  });
  if (fail) log(`本轮部分批次失败：${fail} 组`);
}

// 收盘后归档：当日明文压缩为 .gz（保留压缩包，删除明文）
function archive(date) {
  const dir = path.join(DATA_DIR, date);
  const plain = path.join(dir, 'min.ndjson');
  if (!fs.existsSync(plain)) return;
  const gz = path.join(dir, 'min.ndjson.gz');
  try {
    fs.writeFileSync(gz, zlib.gzipSync(fs.readFileSync(plain), { level: 9 }));
    fs.unlinkSync(plain);
    log(`已归档 ${date}/min.ndjson → min.ndjson.gz（${(fs.statSync(gz).size / 1048576).toFixed(2)} MB）`);
  } catch (err) {
    log(`归档失败：${err.message}`);
  }
}

// 收盘固化：统计当日行数/股票数/末分钟，写 done.json 作为"这天数据已完整落盘"的凭据
function writeDone(date) {
  const dir = path.join(DATA_DIR, date);
  const plain = path.join(dir, 'min.ndjson');
  const gz = path.join(dir, 'min.ndjson.gz');
  const src = fs.existsSync(plain) ? plain : fs.existsSync(gz) ? gz : null;
  if (!src) return null;
  let raw = '';
  try {
    raw = src.endsWith('.gz') ? zlib.gunzipSync(fs.readFileSync(src)).toString('utf8') : fs.readFileSync(src, 'utf8');
  } catch (err) {
    log(`固化读取失败：${err.message}`);
    return null;
  }
  let rows = 0;
  let lastTag = '';
  const codes = new Set();
  for (const line of raw.split('\n')) {
    if (!line) continue;
    const parts = line.split(',');
    if (!parts[0] || !parts[1]) continue;
    rows++;
    lastTag = parts[0];
    codes.add(parts[1]);
  }
  const done = {
    date,
    rows,
    stocks: codes.size,
    lastTag,
    complete: rows > 0 && lastTag === '1500',
    bytes: fs.statSync(src).size,
    archivedAt: new Date().toISOString()
  };
  fs.writeFileSync(path.join(dir, 'done.json'), JSON.stringify(done, null, 2));
  log(`收盘固化 ${date}：${rows} 行 / ${codes.size} 只 / 末分钟 ${lastTag || '无'} / ${(done.bytes / 1048576).toFixed(2)} MB${done.complete ? '' : '（末分钟不是 15:00，当日数据不完整）'}`);
  return done;
}

// 补采最后一分钟（含收盘集合竞价）→ 归档 → 写固化标记
async function finalizeDay(codes, date) {
  log(`开始收盘固化 ${date}`);
  try { await round(codes, '1500'); } catch (err) { log(`收盘补采失败：${err.message}`); }
  archive(date);
  return writeDone(date);
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { return null; }
}

// 体检：列出最近若干日期的落盘与固化状态（周末/节假日适合跑一次）
function verify(days) {
  let names = [];
  try { names = fs.readdirSync(DATA_DIR).filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n)).sort(); } catch (err) {}
  if (!names.length) return log(`数据目录 ${DATA_DIR} 下还没有任何采集记录`);
  const recent = names.slice(-days);
  let bad = 0;
  for (const d of recent) {
    const dir = path.join(DATA_DIR, d);
    const done = readJson(path.join(dir, 'done.json'));
    const plain = fs.existsSync(path.join(dir, 'min.ndjson'));
    const gz = fs.existsSync(path.join(dir, 'min.ndjson.gz'));
    let state;
    if (done && done.complete) {
      state = `已固化  ${done.rows} 行 / ${done.stocks} 只 / ${(done.bytes / 1048576).toFixed(2)} MB`;
    } else if (done) {
      state = `固化不完整  末分钟 ${done.lastTag || '无'}，${done.rows} 行`;
      bad++;
    } else if (plain) {
      state = '采集中（未固化）';
    } else if (gz) {
      state = '有压缩包但缺 done.json';
      bad++;
    } else {
      state = '无数据';
      bad++;
    }
    log(`  ${d}  ${state}`);
  }
  log(`体检完成：最近 ${recent.length} 个日期，异常 ${bad} 个`);
}

let stop = false;
process.on('SIGINT', () => { stop = true; log('收到退出信号，保存后退出'); });
process.on('SIGTERM', () => { stop = true; });

(async () => {
  if (argv.includes('--verify')) return verify(Number(argOf('verify-days', 10)) || 10);
  if (argv.includes('--finalize')) {
    const d = argOf('date', bjNow().toISOString().slice(0, 10));
    archive(d);
    if (!writeDone(d)) log(`${d} 没有数据文件，无需固化`);
    return;
  }
  log(`采集器启动：数据目录 ${DATA_DIR}，每轮并发 ${CONC}×${BATCH} 只，收盘后 ${FINALIZE_DELAY} 分钟固化`);
  let codes = (await universe()).map((x) => x.code);
  if (argv.includes('--once')) {
    // 诊断用：立即跑一轮（忽略交易时段），打印本轮结果后退出
    await round(codes);
    log(`--once 完成：${dateCodes} 只，写入 ${path.join(DATA_DIR, curDate || '', 'min.ndjson')}`);
    return;
  }

  let lastUniverseAt = Date.now();
  let doneDate = '';
  let lastPhase = '';

  while (!stop) {
    const now = bjNow();
    const date = now.toISOString().slice(0, 10);
    const dow = now.getUTCDay();
    const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
    const weekend = dow === 0 || dow === 6;
    const phase = weekend ? '周末休市（待机，无需关闭）'
      : mins < 570 ? '盘前（待机）'
        : mins < 690 ? '早盘采集中'
          : mins < 780 ? '午间休市（待机）'
            : mins < 900 ? '午盘采集中'
              : mins < FINALIZE_MIN ? '收盘等待固化'
                : '已收盘（今日已固化，等待下一交易日）';
    if (phase !== lastPhase) { log(`当前阶段：${phase}`); lastPhase = phase; }

    if (Date.now() - lastUniverseAt > 24 * 3600 * 1000) {
      try { codes = (await universe()).map((x) => x.code); lastUniverseAt = Date.now(); } catch (err) { log(`代码表刷新失败：${err.message}`); }
    }

    if (!weekend && mins >= 570 && mins < 900) {
      try { await round(codes); } catch (err) { log(`采集异常：${err.message}`); }
      // 对齐到下一个整分钟，避免漂移
      await sleep(60000 - (Date.now() % 60000) + 300);
      continue;
    }

    if (!weekend && doneDate !== date && mins >= FINALIZE_MIN) {
      await finalizeDay(codes, date);
      doneDate = date;
    }

    writeHealth({ updatedAt: new Date().toISOString(), date, phase, universe: codes.length, stocks: dateCodes });
    await sleep(20000);
  }
})();
