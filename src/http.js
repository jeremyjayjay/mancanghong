'use strict';

const { UA, REQUEST_TIMEOUT_MS } = require('./config');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchRaw(url, options = {}) {
  const { encoding = 'utf-8', timeout = REQUEST_TIMEOUT_MS, retries = 1 } = options;
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const started = Date.now();
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);
      const res = await fetch(url, {
        headers: { ...UA, Referer: options.referer || 'https://finance.sina.com.cn' },
        signal: controller.signal,
        redirect: 'follow'
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      const text = new TextDecoder(encoding).decode(buf);
      return { text, latency: Date.now() - started, bytes: buf.length };
    } catch (err) {
      lastError = err;
      if (attempt < retries) await sleep(400 * (attempt + 1));
    }
  }
  throw lastError;
}

async function fetchText(url, options) {
  const r = await fetchRaw(url, options);
  return r.text;
}

async function fetchJson(url, options) {
  const text = await fetchText(url, options);
  return JSON.parse(text);
}

// 按并发上限执行任务，避免瞬时打爆数据源
async function pool(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      try {
        results[index] = { ok: true, value: await worker(items[index], index) };
      } catch (err) {
        results[index] = { ok: false, error: err.message };
      }
    }
  });
  await Promise.all(runners);
  return results;
}

module.exports = { fetchText, fetchJson, fetchRaw, pool, sleep };
