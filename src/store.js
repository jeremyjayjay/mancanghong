'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

// 数据持久化：统一放 <项目>/data（可用 DATA_DIR 覆盖），与实盘账本同目录，整目录拷走即备份；
// 目录不可写时（部署包只读）退回临时目录，避免启动失败。
function resolveDataDir() {
  const dir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return dir;
  } catch (err) {
    if (process.env.DATA_DIR) return dir;
    return path.join(process.env.TMPDIR || os.tmpdir(), 'quantum-ai');
  }
}
const DATA_DIR = resolveDataDir();
const SNAPSHOT_FILE = path.join(DATA_DIR, 'state.json');
const SEED_FILE = path.join(__dirname, 'data', 'seed.json');

const state = {
  startedAt: new Date().toISOString(),
  updatedAt: null,
  nextRefreshAt: null,
  refreshing: false,
  lastError: null,
  pipeline: { cycles: 0, failures: 0, stages: [] },
  market: null,
  sectors: [],
  news: { items: [], summary: null },
  strategies: [],
  signals: [],
  strategyStats: {},
  sentiment: null,
  sentimentSeries: [],
  sentimentSeriesAt: null,
  breadthSeries: [],
  breadthSeriesAt: null,
  dragonPool: null,
  sources: [],
  kline: {},
  meta: {
    refreshIntervalMs: 600000,
    offline: false,
    seedAt: null
  }
};

function loadSeed() {
  try {
    if (!fs.existsSync(SEED_FILE)) return false;
    const seed = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
    Object.assign(state, seed);
    state.meta = { ...state.meta, seedAt: seed.updatedAt || null, offline: true };
    state.refreshing = false;
    return true;
  } catch (err) {
    return false;
  }
}

function loadSnapshot() {
  try {
    if (!fs.existsSync(SNAPSHOT_FILE)) return false;
    const saved = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8'));
    if (!saved.updatedAt) return false;
    Object.assign(state, saved);
    state.refreshing = false;
    state.meta = { ...state.meta, ...(saved.meta || {}), offline: false };
    return true;
  } catch (err) {
    return false;
  }
}

function saveSnapshot() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const payload = { ...state, refreshing: false };
    fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify(payload));
  } catch (err) {
    // 快照失败不影响主流程（临时目录可能不可写）
  }
}

module.exports = { state, loadSeed, loadSnapshot, saveSnapshot, SNAPSHOT_FILE };
