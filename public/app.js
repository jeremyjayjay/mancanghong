'use strict';

const NAV = [
  { id: 'overview', label: '市场总览', icon: 'layout-dashboard' },
  { id: 'sentiment', label: '情绪周期', icon: 'gauge' },
  { id: 'dragon', label: '龙头池', icon: 'crown' },
  { id: 'strategy', label: '战法中心', icon: 'crosshair' },
  { id: 'live', label: '实盘记录', icon: 'target' },
  { id: 'dca', label: '长期定投', icon: 'layers' },
  { id: 'trades', label: '模拟交易', icon: 'wallet' },
  { id: 'intel', label: '情报中心', icon: 'newspaper' },
  { id: 'capital', label: '资金板块', icon: 'bar-chart-3' },
  { id: 'pipeline', label: '数据链路', icon: 'workflow' }
];

/* 手机端底部导航只保留 5 个高频入口，其余仍可从总览页跳转 */
const MOBILE_NAV = { overview: '总览', strategy: '战法', live: '实盘', trades: '模拟', intel: '情报' };

const S = {
  meta: null, market: null, sectors: [], news: null, strategies: [], signals: [], sentiment: null, sentimentSeries: [], dragonPool: null, dragonTheme: null,
  view: 'overview', tier: 'ALL', dir: 'ALL', region: 'ALL', q: '', poolFocus: null, onlyHot: false, trades: null,
  poolTab: 'action', poolPage: 1, poolPageSize: 12, miniCache: new Map(), rulesOpen: new Set(),
  tradeRange: 'all', tradeStrategy: 'all', tradeSort: {},
  tradeTab: 'detail', trevPeriod: 'week', trevDate: null, trev: null, trevLoading: false, trevAi: null, trevAiLoading: false,
  live: null, liveTab: 'positions', liveOpsStrategy: '涨停回调战法', liveOpsPage: 1, liveOpsPageSize: 10, orderPadStrategy: '涨停回调战法', reviewPeriod: 'week', reviewStrategy: 'all', review: null, reviewLoading: false,
  aiReview: null, aiLoading: false,
  dca: null, dcaTab: 'book', dcaPeriod: 'weekly', dcaReport: null, dcaLoading: false, dcaReportLoading: false, dcaDraft: null, dcaPieMode: 'category',
  lastUpdated: null, signalsUpdatedAt: null, loading: false
};

const $ = (s, p = document) => p.querySelector(s);
const $$ = (s, p = document) => [...p.querySelectorAll(s)];
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n2 = (v) => Number(v || 0).toFixed(2);
const pctTxt = (v) => `${v >= 0 ? '+' : ''}${n2(v)}%`;
const cls = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat');
const cny = (v) => {
  const n = Number(v) || 0;
  if (n >= 1e12) return `${(n / 1e12).toFixed(2)} 万亿`;
  if (n >= 1e8) return `${(n / 1e8).toFixed(0)} 亿`;
  if (n >= 1e4) return `${(n / 1e4).toFixed(0)} 万`;
  return String(n);
};
const hhmm = (iso) => {
  if (!iso) return '--:--';
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const LUCIDE = window.LUCIDE_ICONS || {};
const icon = (name) => {
  const body = LUCIDE[name];
  if (!body) return '';
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
};
const toast = (msg) => {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(window.__toast);
  window.__toast = setTimeout(() => el.classList.remove('show'), 3000);
};

async function api(path, options) {
  const res = await fetch(path, options);
  if (!res.ok) throw new Error(`接口 ${path} 返回 ${res.status}`);
  return res.json();
}

function renderNav() {
  $('#nav').innerHTML = NAV.map((n) => `<button class="nav-item ${S.view === n.id ? 'active' : ''}" data-nav="${n.id}">${icon(n.icon)}<span>${n.label}</span>${n.id === 'strategy' ? `<i class="nav-dot">${S.signals.length || 0}</i>` : ''}</button>`).join('');
  $('#mobileNav').innerHTML = NAV.filter((n) => MOBILE_NAV[n.id]).map((n) => `<button class="mnav ${S.view === n.id ? 'active' : ''}" data-nav="${n.id}">${icon(n.icon)}<span>${MOBILE_NAV[n.id]}</span></button>`).join('');
  const cur = NAV.find((n) => n.id === S.view);
  $('#topTitle').textContent = cur ? cur.label : '投研终端';
}

function renderTop() {
  const m = S.meta || {};
  const phase = (m.phase && m.phase.phase) || '--';
  const open = m.phase && m.phase.open;
  $('#phaseChip').className = `chip ${open ? 'ok' : ''}`;
  $('#phaseChip').innerHTML = `<i class="dot ${open ? 'live-dot' : ''}"></i>${esc(phase)}`;
  $('#updateChip').textContent = m.updatedAt ? `更新 ${hhmm(m.updatedAt)}` : '等待首次采集';
  const okCount = (m.sources || []).filter((s) => s.ok).length;
  const total = (m.sources || []).length;
  const chip = $('#sourceChip');
  chip.className = `chip ${m.offline ? 'warn' : okCount === total && total ? 'ok' : 'warn'}`;
  chip.innerHTML = `<i class="dot"></i>${m.offline ? '离线快照' : `数据源 ${okCount}/${total}`}`;
  $('#sideStatus').innerHTML = m.updatedAt
    ? `最近采集 <b>${hhmm(m.updatedAt)}</b><br>周期 ${Math.round((m.intervalMs || 600000) / 60000)} 分钟 · 已运行 ${(m.pipeline && m.pipeline.cycles) || 0} 轮`
    : '正在建立数据链路…';
  renderEmoBar();
  renderMarketStrip();
}

// 顶栏关键数据：涨跌家数 / 涨停跌停 / 两市成交额
function renderMarketStrip() {
  const p = (S.sentiment && S.sentiment.panel) || {};
  const ser = Array.isArray(S.sentimentSeries) ? S.sentimentSeries[S.sentimentSeries.length - 1] : null;
  const b = S.pulseBreadth || p.marketBreadth || (ser && ser.up != null ? ser : null); // 优先用全市场涨跌分布
  const set = (id, v) => { const el = $('#' + id); if (el) el.textContent = v == null ? '--' : v; };
  set('msUp', b ? b.up : null);
  set('msDown', b ? b.down : null);
  set('msZt', p.zt);
  set('msDt', p.dt);
  const amt = S.pulseAmount;
  const el = $('#msAmt');
  const tag = $('#msAmtTag');
  const st = S.pulseAmountStatus;
  const ratio = S.pulseAmountRatio;
  if (el) {
    if (!(amt > 0)) el.textContent = '--';
    else el.textContent = Math.round(amt / 1e8) + ' 亿'; // 统一按「亿」展示，写清具体多少个亿
    el.title = amt > 0 ? `两市今日累计成交额 ${Math.round(amt / 1e8)} 亿${ratio != null ? `，量能较近 5 日同期 ${ratio} 倍` : ''}${st ? `（${st}）` : ''}` : '两市今日累计成交额';
  }
  if (tag) {
    if (amt > 0 && st) {
      tag.hidden = false;
      tag.textContent = st;
      tag.className = `ms-tag ${st === '放量' ? 'rd' : st === '缩量' ? 'gn' : 'am'}`;
      tag.title = `较近 5 日同期均量${ratio != null ? ` ${ratio} 倍` : ''} → ${st}`;
    } else {
      tag.hidden = true;
      tag.textContent = '';
    }
  }
}

// 全局情绪周期头部（固定在主 header 下方）：阶段 / 趋势 / 结论 / 情绪指数 / 建议仓位
function renderEmoBar() {
  const s = S.sentiment;
  const bar = $('#emoBar');
  if (!bar || !s) return;
  const tone = s.stage === '高潮' || s.stage === '主升' ? 'rd' : s.stage === '退潮' || s.stage === '冰点' ? 'gn' : 'am';
  bar.className = `emo-bar clickable ${tone}`;
  $('#emoDate').textContent = String(s.date || '--').replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  $('#emoPhase').textContent = (s.macro && s.macro.stage) || s.stage || '--';
  const trend = $('#emoTrend');
  trend.className = `tag ${tone}`;
  trend.textContent = `${s.stage || '--'} · ${s.trend || '--'}`;
  $('#emoDesc').textContent = s.conclusion || s.stageDesc || '';
  // 顶部操作建议（情绪周期规则直出）：空仓类红色高亮闪烁 / 防守类橙色慢闪 / 进攻类常亮，细则走悬停
  const call = $('#emoCall');
  const callText = $('#emoCallText');
  const act = (s.operation && s.operation.action) || '';
  if (call && callText && act) {
    const op = s.operation || {};
    callText.textContent = act;
    call.className = `emo-call ${/空仓|清仓/.test(act) ? 'risk' : /防守|兑现|减仓|轻仓|试错/.test(act) ? 'warn' : 'ok'}`;
    call.hidden = false;
    call.title = [
      `情绪周期阶段：${s.stage || '--'}`,
      op.position ? `建议仓位：${op.position}` : '',
      op.buy ? `买入：${op.buy}` : '',
      op.sell ? `卖出：${op.sell}` : '',
      op.confirm ? `确认信号：${op.confirm}` : '',
      op.invalid ? `失效条件：${op.invalid}` : '',
    ].filter(Boolean).join('\n');
  } else if (call) {
    call.hidden = true;
  }
  $('#emoIndex').textContent = n2(s.index);
  $('#emoAdvice').textContent = s.advice || '--';
}

function countdown() {
  const el = $('#countdownChip');
  if (!S.meta || !S.meta.nextRefreshAt) { el.textContent = '下次刷新 --:--'; return; }
  if (S.meta.refreshing) { el.innerHTML = '<i class="dot live-dot"></i>采集中…'; return; }
  const diff = Math.max(0, new Date(S.meta.nextRefreshAt) - Date.now());
  const mm = String(Math.floor(diff / 60000)).padStart(2, '0');
  const ss = String(Math.floor((diff % 60000) / 1000)).padStart(2, '0');
  el.textContent = `下次刷新 ${mm}:${ss}`;
}

function banner() {
  const m = S.meta || {};
  if (m.refreshing) return `<div class="banner">↻ 正在采集最新行情与资讯，页面将在完成后自动更新…</div>`;
  if (m.offline) return `<div class="banner warn">⚠ 实时数据源暂不可达，当前展示最近一次成功快照（${esc((m.seedAt || m.updatedAt || '').slice(0, 16).replace('T', ' '))}）。系统每 10 分钟自动重试。</div>`;
  if (m.lastError) return `<div class="banner warn">⚠ 上一轮采集异常：${esc(m.lastError)}。已保留上一份有效数据。</div>`;
  return '';
}

function sparkline(values, w = 600, h = 236) {
  if (!values || values.length < 2) return '<div class="empty">暂无历史数据</div>';
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => ({
    x: 14 + (i * (w - 30)) / (values.length - 1),
    y: 16 + ((max - v) / span) * (h - 52)
  }));
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const area = `${line} L${pts[pts.length - 1].x.toFixed(1)} ${h - 26} L${pts[0].x.toFixed(1)} ${h - 26} Z`;
  const last = pts[pts.length - 1];
  const grid = [0, 1, 2, 3].map((i) => {
    const y = 16 + (i * (h - 52)) / 3;
    return `<line x1="14" y1="${y}" x2="${w - 16}" y2="${y}" stroke="#16233a" stroke-dasharray="3 5"/>`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    <defs><linearGradient id="fillGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#22d3ee" stop-opacity=".26"/><stop offset="1" stop-color="#22d3ee" stop-opacity="0"/>
    </linearGradient></defs>
    ${grid}<path d="${area}" fill="url(#fillGrad)"/>
    <path d="${line}" fill="none" stroke="#22d3ee" stroke-width="2.2" stroke-linejoin="round"/>
    <circle cx="${last.x}" cy="${last.y}" r="4" fill="#060a12" stroke="#22d3ee" stroke-width="2.5"/>
  </svg>`;
}

function tempInfo(t) {
  const score = t ? t.score : 50;
  return {
    score,
    label: t ? t.label : '中性',
    color: score >= 81 ? '#ef4444' : score >= 61 ? '#f97316' : score >= 41 ? '#f5a524' : score >= 21 ? '#38bdf8' : '#10b981',
    cls: score >= 61 ? 'rd' : score <= 40 ? 'gn' : 'am'
  };
}

function tempBar(t, label, big) {
  const info = tempInfo(t);
  return `<div class="temp ${big ? 'big' : ''}">
    <div class="temp-head">
      <span>${esc(label)}</span>
      <b class="num" style="color:${info.color}">${info.score}<small>°</small></b>
      <span class="tag ${info.cls}">${esc(info.label)}</span>
    </div>
    <div class="temp-track"><div class="temp-mark" style="left:${info.score}%;background:${info.color};box-shadow:0 0 10px ${info.color}"></div></div>
    <div class="temp-scale"><span>冰点</span><span>偏冷</span><span>中性</span><span>偏热</span><span>沸点</span></div>
    ${t ? `<div class="temp-note">${t.count} 条资讯参与计算</div>` : ''}
  </div>`;
}

function gauge(score) {
  const r = 45, c = 2 * Math.PI * r;
  const color = score >= 60 ? '#f43f5e' : score <= 40 ? '#10b981' : '#f5a524';
  return `<div class="gauge"><svg viewBox="0 0 104 104">
    <circle cx="52" cy="52" r="${r}" fill="none" stroke="#16233a" stroke-width="8"/>
    <circle cx="52" cy="52" r="${r}" fill="none" stroke="${color}" stroke-width="8" stroke-linecap="round"
      stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - score / 100)}" style="transition:stroke-dashoffset .6s"/>
  </svg><div><b>${score}</b><small>情绪指数</small></div></div>`;
}

function overview() {
  const m = S.market || { indices: [], stocks: [] };
  const sum = (S.news && S.news.summary) || {};
  const history = (m.history || []).map((h) => h.close);
  const topStocks = [...(m.stocks || [])].slice(0, 8);
  const topNews = [...((S.news && S.news.items) || [])].sort((a, b) => (b.tier === 'A') - (a.tier === 'A')).slice(0, 4);
  const sig = S.signals.slice(0, 4);

  const idxCards = (m.indices || []).map((i, n) => `
    <div class="idx${n === 0 ? ' idx-hero' : ''}">
      <div class="idx-name">${esc(i.name)}</div>
      <div class="idx-price num">${n2(i.price)}</div>
      <div class="idx-pct num ${cls(i.changePct)}">${pctTxt(i.changePct)}</div>
    </div>`).join('') || '<div class="empty">行情等待采集中</div>';

  return `
  ${banner()}
  <div class="idx-row">${idxCards}</div>
  <div class="hero">
    <div class="card">
      <div class="card-h"><div><div class="card-t">沪深300 · 近 60 个交易日</div><div class="card-s">数据源：腾讯行情日线 · 自动刷新</div></div>
        <span class="chip ok"><i class="dot"></i>实时</span></div>
      <div class="chart-box">${sparkline(history)}</div>
      <div class="chart-legend"><span>收盘 ${history.length ? n2(history[history.length - 1]) : '--'}</span><span>区间 ${history.length ? `${pctTxt(((history[history.length - 1] / history[0]) - 1) * 100)}` : '--'}</span><span>样本 ${history.length} 日</span></div>
    </div>
    <div class="card">
      <div class="card-h"><div><div class="card-t">资讯温度与资金面</div><div class="card-s">政策 / 新闻加权推演</div></div>
        <span class="tag ${sum.sentimentIndex >= 55 ? 'rd' : sum.sentimentIndex <= 45 ? 'gn' : 'am'}">${esc(sum.mood || '—')}</span></div>
      <div class="sent-panel">
        ${gauge(sum.sentimentIndex || 50)}
        <div>
          <div class="sent-mood">${esc(sum.liquidity ? `资金面${sum.liquidity.label}` : '资金面待评估')}</div>
          <div class="sent-line">${esc(sum.narrative || '等待资讯采集完成后生成推演结论。')}</div>
        </div>
      </div>
      <div style="padding:0 18px 6px">${tempBar(sum.temperature && sum.temperature.overall, '综合资讯温度')}</div>
      <div class="kv">
        <div class="kv-item"><small>高等级政策</small><b class="num">${sum.policyCount || 0}</b></div>
        <div class="kv-item"><small>利好 / 利空</small><b class="num"><span class="up">${(sum.counts && sum.counts.positive) || 0}</span> / <span class="down">${(sum.counts && sum.counts.negative) || 0}</span></b></div>
        <div class="kv-item"><small>两市成交额</small><b class="num">${cny((m.amount || 0))}</b></div>
      </div>
    </div>
  </div>
  <div class="grid g2 mt">
    <div class="card">
      <div class="card-h"><div><div class="card-t">观察池强势个股</div><div class="card-s">按当日涨跌幅排序 · ${(m.stocks || []).length} 只</div></div>
        <button class="btn sm" data-go="strategy">看战法 →</button></div>
      <div class="list">
        ${topStocks.map((s) => `<div class="row clickable" data-stock="${esc(s.code)}" data-name="${esc(s.name)}">
          <div style="flex:1;min-width:0">
            <div class="row-name">${esc(s.name)} <span class="tag">${esc(s.sector)}</span></div>
            <div class="row-sub">${esc(s.code.toUpperCase())} · 换手 ${n2(s.turnover)}% · 量比 ${n2(s.volRatio)}</div>
          </div>
          <div class="row-val"><div class="num">${n2(s.price)}</div><div class="num ${cls(s.changePct)}">${pctTxt(s.changePct)}</div></div>
        </div>`).join('') || '<div class="empty">暂无数据</div>'}
      </div>
    </div>
    <div class="card">
      <div class="card-h"><div><div class="card-t">最新战法信号</div><div class="card-s">默认参数扫描 · 共 ${S.signals.length} 条</div></div>
        <button class="btn sm" data-go="strategy">全部 →</button></div>
      <div class="list">
        ${sig.length ? sig.map((x) => `<div class="sig clickable" data-stock="${esc(x.code)}" data-name="${esc(x.name)}">
          <div class="sig-score">${x.score}</div>
          <div class="sig-main">
            <div class="sig-title">${esc(x.name)} <span class="tag vi">${esc(x.strategyName)}</span><span class="tag ${x.stage === 'action' ? 'rd' : 'cy'}">${esc(x.stageLabel || '出手')}</span></div>
            <div class="sig-reason">${esc(x.reason[0])}</div>
          </div>
          <div class="row-val"><div class="num ${cls(x.changePct)}">${pctTxt(x.changePct)}</div><div class="row-sub">${n2(x.price)}</div></div>
        </div>`).join('') : '<div class="empty">当前无满足条件的信号</div>'}
      </div>
    </div>
  </div>
  ${hotSectorBoard(sum, true)}
  <div class="grid g2 mt">
    <div class="card">
      <div class="card-h"><div><div class="card-t">高等级情报</div><div class="card-s">官方政策优先 · A 级可信度</div></div>
        <button class="btn sm" data-go="intel">情报中心 →</button></div>
      <div class="list">
        ${topNews.map((n) => `<div class="row">
          <span class="tier-badge tier-${n.tier}">${n.tier}</span>
          <div style="flex:1;min-width:0"><div class="row-name" style="font-weight:500">${esc(n.title)}</div>
          <div class="row-sub">${esc(n.source)} · ${esc((n.time || '').slice(5, 16))}</div></div>
          <span class="tag ${n.sentiment.direction === 'positive' ? 'rd' : n.sentiment.direction === 'negative' ? 'gn' : ''}">${esc(n.sentiment.label)}</span>
        </div>`).join('') || '<div class="empty">暂无资讯</div>'}
      </div>
    </div>
    <div class="card">
      <div class="card-h"><div><div class="card-t">板块强度</div><div class="card-s">新浪行业板块 · 真实涨跌幅</div></div>
        <button class="btn sm" data-go="capital">资金板块 →</button></div>
      <div class="list">
        ${(S.sectors || []).slice(0, 5).map((s) => sectorBar(s)).join('')}
        ${(S.sectors || []).slice(-2).reverse().map((s) => sectorBar(s)).join('')}
      </div>
    </div>
  </div>`;
}

function sectorBar(s) {
  const v = Number(s.changePct) || 0;
  const w = Math.min(100, Math.abs(v) * 12 + 6);
  return `<div class="bar-row">
    <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(s.name)}</span>
    <div class="bar-track"><div class="bar-fill ${v < 0 ? 'dn' : ''}" style="width:${w}%"></div></div>
    <span class="num ${cls(v)}" style="text-align:right">${pctTxt(v)}</span>
  </div>`;
}

function hotSectorBoard(sum, compact) {
  const list = (sum && sum.hotSectors) || [];
  if (!list.length) return '';
  const rows = (compact ? list.slice(0, 5) : list).map((h, i) => {
    const tone = h.direction === 'positive' ? 'up' : h.direction === 'negative' ? 'down' : 'flat';
    return `<div class="hs-row">
      <span class="hs-rank ${i < 3 ? 'top' : ''}">${i + 1}</span>
      <div class="hs-main">
        <div class="hs-t">${esc(h.sector)}
          <span class="tag ${h.direction === 'positive' ? 'rd' : h.direction === 'negative' ? 'gn' : ''}">${esc(h.label)}</span>
          ${h.hotCount ? `<span class="tag hot">热点 ${h.hotCount}</span>` : ''}
          <span class="hs-c">${h.count} 条</span></div>
        <div class="hs-meter"><div class="hs-bar"><i class="${tone}" style="width:${h.heat}%"></i></div><b>${h.heat}</b></div>
        ${compact ? '' : `<a class="hs-lead" href="${esc((h.lead && h.lead.url) || '#')}" target="_blank" rel="noopener">${esc((h.lead && h.lead.title) || '')}</a>`}
      </div>
    </div>`;
  }).join('');
  return `<div class="card hs-card${compact ? ' compact' : ''}">
    <div class="card-h">
      <div><div class="card-t">热门板块 · 新闻映射 <span class="tag hot">东财热点</span></div>
        <div class="card-s">最新热点资讯 → 板块热度（来源权重 × 时效，东财热点推荐位加权）</div></div>
      ${compact ? '<button class="btn sm" data-go="intel">情报中心 →</button>' : `<span class="chip"><i class="dot"></i>热点 ${(sum && sum.hotCount) || 0} 条</span>`}
    </div>
    <div class="hs-list">${rows}</div>
  </div>`;
}

function newsList() {
  const data = S.news || { items: [] };
  const sum = data.summary || {};
  const all = data.items || [];
  const items = S.onlyHot ? all.filter((i) => i.hot) : all;
  const chip = (key, label, val, group) => `<button class="f-chip ${S[group] === val ? 'on' : ''}" data-filter="${group}" data-val="${val}">${label}</button>`;
  return `
  ${banner()}
  ${hotSectorBoard(sum)}
  <div class="grid g3" style="margin-bottom:14px">
    <div class="card" style="padding:14px 16px">
      ${tempBar(sum.temperature && sum.temperature.overall, '综合资讯温度（利好↔利空）', true)}
      <div style="display:flex;gap:10px;margin-top:10px">
        <div style="flex:1">${tempBar(sum.temperature && sum.temperature.policy, '政策温度')}</div>
        <div style="flex:1">${tempBar(sum.temperature && sum.temperature.intl, '国际温度')}</div>
      </div>
    </div>
    <div class="card" style="padding:14px 16px"><div class="card-s">资讯多空分布</div>
      <div style="display:flex;align-items:baseline;gap:14px;margin-top:6px">
        <span class="up num" style="font-size:22px">${(sum.counts && sum.counts.positive) || 0}</span>
        <span class="flat num" style="font-size:18px">${(sum.counts && sum.counts.neutral) || 0}</span>
        <span class="down num" style="font-size:22px">${(sum.counts && sum.counts.negative) || 0}</span></div>
      <div class="card-s" style="margin-top:5px">利好 / 中性 / 利空（共 ${items.length} 条）</div></div>
    <div class="card" style="padding:14px 16px"><div class="card-s">资金面信号</div>
      <div style="margin-top:7px"><b style="font-size:18px">${esc((sum.liquidity && sum.liquidity.label) || '中性')}</b></div>
      <div class="card-s" style="margin-top:5px">宽松信号 ${(sum.liquidity && sum.liquidity.easy) || 0} · 收紧信号 ${(sum.liquidity && sum.liquidity.tight) || 0}</div></div>
  </div>
  <div class="toolbar">
    <div class="chips">${chip('tier', '全部等级', 'ALL', 'tier')}${chip('tier', 'A 官方', 'A', 'tier')}${chip('tier', 'B 财经', 'B', 'tier')}${chip('tier', 'C 综合', 'C', 'tier')}</div>
    <div class="chips"><button class="f-chip ${S.onlyHot ? 'on' : ''}" data-hot-only="1">仅看东财热点</button>${chip('dir', '全部方向', 'ALL', 'dir')}${chip('dir', '利好', 'positive', 'dir')}${chip('dir', '利空', 'negative', 'dir')}${chip('dir', '中性', 'neutral', 'dir')}</div>
    <div class="chips">${chip('region', '全部地区', 'ALL', 'region')}${chip('region', '国内', '国内', 'region')}${chip('region', '国际', '国际', 'region')}</div>
    <label class="search">⌕<input id="newsSearch" placeholder="搜索政策、公司、板块关键词" value="${esc(S.q)}"></label>
  </div>
  <div class="news-grid">
    ${items.length ? items.map(newsCard).join('') : '<div class="empty">没有匹配的资讯，试试调整筛选条件</div>'}
  </div>`;
}

function newsCard(n) {
  const sent = n.sentiment || {};
  const sentCls = sent.direction === 'positive' ? 'rd' : sent.direction === 'negative' ? 'gn' : '';
  return `<a class="news ${n.tier}" href="${esc(n.url)}" target="_blank" rel="noopener">
    <div class="news-h">
      <span class="tier-badge tier-${n.tier}">${n.tier} ${esc(n.tierLabel)}</span>
      ${n.hot ? '<span class="tier-badge hot">热点</span>' : ''}
      <span class="tag">${esc(n.category)}</span>
      ${n.region === '国际' ? '<span class="tag vi">国际</span>' : ''}
      <span class="news-src">${esc((n.time || '').slice(5, 16))}</span>
    </div>
    <h3 class="news-title">${esc(n.title)}</h3>
    ${n.digest ? `<p class="news-digest">${esc(n.digest)}</p>` : ''}
    <div class="news-f">
      <span class="tag ${sentCls}">${esc(sent.label || '中性')}${sent.strength !== '—' ? ` · ${esc(sent.strength)}` : ''}</span>
      ${(n.sectors || []).slice(0, 3).map((s) => `<span class="tag cy">${esc(s)}</span>`).join('')}
      ${n.liquidity ? `<span class="tag am">资金${esc(n.liquidity.label)}</span>` : ''}
      <span class="news-src">${esc(n.source)}</span>
      <span class="news-src" style="color:#67e8f9;margin-left:6px">查看原文 ↗</span>
    </div>
  </a>`;
}

/*PART2*/
