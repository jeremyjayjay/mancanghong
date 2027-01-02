'use strict';

function signalRow(x) {
  const action = x.stage === 'action';
  const sanyin = x.strategyId === 'sanyin';
  return `<div class="sig clickable" data-stock="${esc(x.code)}" data-name="${esc(x.name)}">
    <div class="sig-score ${action ? 'act' : ''}">${x.score}</div>
    <div class="sig-main">
      <div class="sig-title">${esc(x.name)} <span style="color:#7b8da4;font-size:12px">${esc(String(x.code).toUpperCase())}</span>
        <span class="tag vi">${esc(x.strategyName)}</span>
        ${x.isStrongRec ? '<span class="tag rd" style="background:linear-gradient(120deg,rgba(244,63,94,.22),rgba(245,165,36,.16));color:#fda4af">强烈推荐</span>' : ''}
        ${action && sanyin && x.actionDate ? `<span class="tag gn">击球区出手 ${esc(x.actionDate)}</span>` : ''}
        ${x.pendingConfirm ? `<span class="tag am">${esc(x.pendingLabel || '进入击球区 · 待成交')}</span>` : ''}${sigGradeTag(x)}${zoneTags(x)}${boughtTag(x)}
        <span class="tag ${action ? 'rd' : 'cy'}">${esc(x.stageLabel || '出手')}</span>
        ${x.isMainTheme ? '<span class="tag rd">主流题材</span>' : ''}
        <span class="tag">${esc(x.sector)}</span></div>
      <div class="sig-reason">${(x.reason || []).map(esc).join('；')}</div>
      ${signalBuyReasonHtml(x)}
      <div class="sig-reason" style="margin-top:5px">${(x.tags || []).map((t) => `<span class="tag cy" style="margin-right:4px">${esc(t)}</span>`).join('')}
        ${sanyin && x.zonePx ? `<span style="color:#93a4bb">击球区 ${x.zonePx}${x.zoneDistPct != null && x.stage !== 'action' ? `（距 ${x.zoneDistPct}%）` : ''} · 防守 ${x.defense}（大阳最低价）</span>` : (x.defense ? `<span style="color:#93a4bb">防守线 ${x.defense}</span>` : '')}
        <span style="color:#6f8199"> · 信号日 ${esc(x.date)}</span></div>
    </div>
    <div class="row-val"><div class="num">${n2(x.price)}</div><div class="num ${cls(x.changePct)}">${pctTxt(x.changePct)}</div><div class="row-sub">查看K线 ›</div></div>
  </div>`;
}

const isSanYin = (st) => st.id === 'sanyin';
// 三阴战法已取消强弱分级（仓位统一满仓），不再显示强弱标签
const sigGradeTag = () => '';
// 击球区标签：击球区价 / 距击球区距离 / 当日信号顺序
const zoneTags = (x) => {
  if (x.strategyId !== 'sanyin') return '';
  const out = [];
  if (x.zoneHit) out.push(`<span class="tag gn">击球区已触及 ${x.zonePx}</span>`);
  else if (x.zonePx) out.push(`<span class="tag cy">击球区 ${x.zonePx}${x.zoneDistPct != null ? `（距 ${x.zoneDistPct}%）` : ''}</span>`);
  if (x.stage === 'action' && x.dayRank) {
    out.push(`<span class="tag cy">达标第 ${x.dayRank}/${x.dayTotal || x.dayRank}</span>`);
  }
  return out.join('');
};
const isFastPool = (st) => st && (st.id === 'sanyin' || st.id === 'limitdown');
// —— 挂单提醒：把「今晚挂什么单」和「明天 9:25 怎么做」变成可执行清单 ——
const todayStr = () => (S.sanyinDayLimit && S.sanyinDayLimit.date) || new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const bjToday = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10); // 北京日期（不受本机时区影响）
const bjClock = () => { const bj = new Date(Date.now() + 8 * 3600000); return { day: bj.getUTCDay(), mins: bj.getUTCHours() * 60 + bj.getUTCMinutes() }; };
const bjHm = (iso) => { const d = new Date(iso); if (!(d.getTime() > 0)) return ''; const b = new Date(d.getTime() + 8 * 3600000); const p = (n) => String(n).padStart(2, '0'); return `${p(b.getUTCHours())}:${p(b.getUTCMinutes())}`; };
// 提醒时间统一显示为北京时间（ISO 时间串转 MM-DD HH:MM；纯日期/已格式化串原样截取）
const fmtAlertTime = (t) => {
  const s = String(t || '');
  if (/Z$|[+-]\d{2}:\d{2}$/.test(s)) {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) {
      const b = new Date(d.getTime() + 8 * 3600000);
      const p = (n) => String(n).padStart(2, '0');
      return `${p(b.getUTCMonth() + 1)}-${p(b.getUTCDate())} ${p(b.getUTCHours())}:${p(b.getUTCMinutes())}`;
    }
  }
  return s.slice(5, 16).replace('T', ' ');
};
const normCode = (c) => String(c || '').toLowerCase().replace(/[^0-9]/g, '');
// 买入成交方式：open=开盘即成交（开盘价已在击球区下方/开盘价买入） zone=挂条件单、回落触及击球区触发 close=收盘价成交
const BUY_MODE_LABEL = { open: '开盘价成交', zone: '条件单·回落触发', close: '收盘价成交' };
const buyModeText = (m) => BUY_MODE_LABEL[m] || '';
const buyModeTag = (x) => {
  const m = x && x.buyMode;
  if (!m || !BUY_MODE_LABEL[m]) return '';
  const cls = m === 'zone' ? 'am' : m === 'open' ? 'gn' : '';
  return `<span class="tag ${cls}" style="margin-left:5px">${BUY_MODE_LABEL[m]}</span>`;
};
// 战法池与模拟交易一致性：以模拟账户实际持仓/成交为准（execState 由后端 annotateExecStatus 统一标注）
// 成交状态（已买入 / 满足条件未成交）统一返回结构化文案，供标签与信号点复用
function boughtSig(x) {
  const t = S.trades || {};
  const d = todayStr();
  const c = normCode(x.code);
  if (!c) return null;
  if (x.execState === 'bought') {
    const px = x.execPrice != null ? x.execPrice : x.buyPrice;
    return { cls: 'gn', text: `已买入${px != null ? ` ${n2(px)}` : ''}${x.execShares ? ` · ${x.execShares}股` : ''}${x.execMode ? ` · ${buyModeText(x.execMode)}` : ''}` };
  }
  if (x.execState === 'unfilled') {
    return { cls: 'am', text: `满足条件未成交${x.execReason ? ` · ${x.execReason}` : ''}` };
  }
  // 兜底（旧数据/非出手池）：只认模拟账户真实持仓，不再用全量信号回放误标
  for (const a of (t.accounts || [])) {
    for (const h of (a.holdings || [])) {
      if (normCode(h.code) === c && h.buyDate === d) {
        return { cls: 'gn', text: `已买入 ${n2(h.buyPrice)}${h.shares ? ` · ${h.shares}股` : ''}${h.buyMode ? ` · ${buyModeText(h.buyMode)}` : ''}` };
      }
    }
  }
  return null;
}
function boughtTag(x) {
  const s = boughtSig(x);
  return s ? `<span class="tag ${s.cls}">${esc(s.text)}</span>` : '';
}
// 标的单元格辅助标识收拢：只保留名称/代码，其余状态收成右上角小信号点，悬停看完整说明
function padSigHtml(items) {
  const list = (items || []).filter((it) => it && it.text);
  if (!list.length) return '';
  const tip = list.map((it) => it.text).join('\n');
  const hasAm = list.some((it) => it.cls === 'rd' || it.cls === 'am');
  const hasCy = list.some((it) => it.cls === 'cy');
  const cls = hasAm ? 'am' : hasCy ? 'cy' : list.some((it) => it.cls === 'gn') ? 'gn' : '';
  return `<span class="og-sig ${cls}" tabindex="0" role="note" data-sig="${esc(tip)}" aria-label="${esc(tip)}">${list.length}</span>`;
}
// —— 买卖理由统一口径：高亮显示「买入/卖出理由：由xxx条件触发，触发价xx」 ——
const BUY_COND_NAME = {
  sanyin: '击球区回落',
  nshape: 'N 字形再板突破',
  limitdown: '跌停后首阳',
  dragonweak: '龙头弱转强',
  yaogu: '启动涨停突破'
};
function buyCondName(x) {
  const id = (x && x.strategyId) || 'sanyin';
  return BUY_COND_NAME[id] || (x && x.strategyName) || '买入信号';
}
function sellCondName(exit, exitText) {
  const map = exitText || (S.trades && S.trades.exitText) || {};
  return (exit && map[exit]) || exit || '止盈止损';
}
function tradeReasonHtml(side, cond, price, detail, compact) {
  const isBuy = side === 'B';
  const color = isBuy ? '#fb7185' : '#34d399';
  const px = price != null && Number(price) > 0 ? n2(price) : '--';
  return `<div class="trade-reason-box${compact ? ' compact' : ''}" style="--trc:${color}">
    <div class="trade-reason-head"><b>${isBuy ? '买入理由' : '卖出理由'}</b>：由 <b>${esc(cond)}</b> 条件触发，触发价 <b class="num">${px}</b></div>
    ${detail ? `<div class="trade-reason-detail">${esc(detail)}</div>` : ''}
  </div>`;
}
function tradeReasonText(side, cond, price, detail) {
  const isBuy = side === 'B';
  const px = price != null && Number(price) > 0 ? n2(price) : '--';
  return `${isBuy ? '买入理由' : '卖出理由'}：由${cond}条件触发，触发价${px}${detail ? `｜${detail}` : ''}`;
}
function signalTriggerPx(x) {
  if (x.zonePx != null && Number(x.zonePx) > 0) return Number(x.zonePx);
  if (x.actionClose != null && Number(x.actionClose) > 0) return Number(x.actionClose);
  if (x.price != null && Number(x.price) > 0) return Number(x.price);
  if (x.buyPrice != null && Number(x.buyPrice) > 0) return Number(x.buyPrice);
  return null;
}
// 需求区判定：现价不低于击球区下方 3%（与观察池「距击球区 ≤3%」口径对称）→ 标的仍在需求区内
const DEMAND_BAND_PCT = 3;
function inDemandZone(cur, zone) {
  if (!(cur > 0) || !(zone > 0)) return true;
  return cur >= zone * (1 - DEMAND_BAND_PCT / 100) - 0.001;
}
// 买入挂单价：现价低于击球区（仍在需求区内）时同步下调为现价，避免高价委托
function buyOrderPx(zone, cur) {
  return cur > 0 && zone > 0 && cur < zone ? +cur.toFixed(2) : zone;
}
function signalBuyReasonHtml(x, detail) {
  const px = signalTriggerPx(x);
  return `<div class="trade-reason-box compact" style="--trc:#fb7185"><div class="trade-reason-head"><b>买入理由</b>：由 <b>${esc(buyCondName(x))}</b> 条件触发，触发价 <b class="num">${px != null ? n2(px) : '--'}</b></div>${detail ? `<div class="trade-reason-detail">${esc(detail)}</div>` : ''}</div>`;
}
// 长说明折叠：默认收起，展开状态记在 S.fold，轮询重渲染不丢
function foldNote(key, label, html) {
  if (!S.fold) S.fold = {};
  return `<details class="fold-note" data-fold="${esc(key)}"${S.fold[key] ? ' open' : ''}>
    <summary>${esc(label)}</summary>
    <div class="fold-body">${html}</div>
  </details>`;
}
// 挂单提醒双片区：买入挂单（明日条件单）+ 卖出挂单（持仓明日防守单）
// 挂单提醒的数据源：实盘页「今日操作提示」复用同一份数据，保证两处口径完全一致
function orderPadData() {
  const s = S.signals || [];
  const t = S.trades || {};
  // 9:25 集合竞价结果快照（后端每日采集一次）：用于标注买入挂单在竞价后的状态
  const auc = S.sanyinAuction && S.sanyinAuction.date === bjToday() ? S.sanyinAuction : null;
  const aucByCode = new Map(((auc && auc.items) || []).map((it) => [normCode(it.code), it]));
  const liveByCode = new Map(s.map((x) => [normCode(x.code), x]));
  // 买入挂单：与实盘「今日操作提示」同源 —— ① 出手池达标（今日触发、未成交）② 观察池距击球区 ≤3%
  const orderPxOf = (x) => buyOrderPx(Number(x.zonePx) || 0, Number(x.price) || 0);
  const buyList = s
    .filter((x) => x.strategyId === 'sanyin' && x.stage === 'watch' && x.zonePx > 0 && x.zoneDistPct != null && x.zoneDistPct >= 0 && x.zoneDistPct <= 3)
    .sort((a, b) => a.zoneDistPct - b.zoneDistPct)
    .map((x) => ({ ...x, stage: 'watch', orderPx: orderPxOf(x) }));
  // 出手池达标（今日触发、尚未成交）并回买入挂单，保证两张表口径一致
  const haveAct = new Set(buyList.map((x) => normCode(x.code)));
  for (const x of s) {
    if (x.strategyId !== 'sanyin' || x.stage !== 'action') continue;
    if ((x.actionDate || x.date) !== bjToday()) continue;
    if (x.execState === 'bought') continue;
    const c = normCode(x.code);
    if (haveAct.has(c)) continue;
    const zp = Number(x.zonePx) || 0;
    if (!(zp > 0)) continue;
    haveAct.add(c);
    const cur = Number(x.price) > 0 ? Number(x.price) : null;
    if (!inDemandZone(cur, zp)) continue; // 现价已跌出需求区（击球区下方 3%）→ 不再挂单
    buyList.push({
      ...x, stage: 'action', zonePx: zp,
      zoneDistPct: cur != null ? +(((cur - zp) / zp) * 100).toFixed(2) : (x.zoneDistPct != null ? Number(x.zoneDistPct) : null),
      orderPx: orderPxOf({ ...x, zonePx: zp })
    });
  }
  buyList.sort((a, b) => (a.zoneDistPct == null ? 99 : a.zoneDistPct) - (b.zoneDistPct == null ? 99 : b.zoneDistPct));
  // 竞价快照里的标的若已因开盘触发/破位移出观察池，仍并回表格，保证竞价结果可回看
  if (auc) {
    const have = new Set(buyList.map((x) => normCode(x.code)));
    for (const it of auc.items || []) {
      if (have.has(normCode(it.code))) continue;
      have.add(normCode(it.code));
      const live = liveByCode.get(normCode(it.code));
      buyList.push({
        code: it.code, name: it.name, strategyId: 'sanyin', strategyName: '涨停回调战法',
        price: live && live.price > 0 ? live.price : it.open,
        changePct: live ? live.changePct : null,
        zonePx: it.zonePx, defense: it.defense,
        zoneDistPct: live && live.zoneDistPct != null ? live.zoneDistPct : it.zoneDistPct,
        orderPx: orderPxOf({ zonePx: it.zonePx, price: live && live.price > 0 ? live.price : it.open }),
        bigDate: it.bigDate || null, __auction: true
      });
    }
    buyList.sort((a, b) => (a.zoneDistPct == null ? 99 : a.zoneDistPct) - (b.zoneDistPct == null ? 99 : b.zoneDistPct));
  }
  // 卖出挂单 = 模拟账户各战法「当前真实持仓」（holdings，受 maxPos 限制），非全部历史信号 open
  const sellList = (t.accounts || []).flatMap((a) => (a.holdings || []).map((x) => {
    const trail = x.trailLine != null && x.trailLine > 0 ? x.trailLine : null;
    const line = trail != null ? trail : (x.actionLow != null && x.actionLow > 0 ? x.actionLow : null);
    const mode = trail != null ? 'trail' : 'break';
    return { x, line, mode, strategyName: a.name || x.strategyName };
  }));
  return { s, t, auc, aucByCode, liveByCode, buyList, sellList };
}

function orderPadView() {
  const { s, t, auc, aucByCode, liveByCode, buyList, sellList } = orderPadData();
  // 战法筛选：默认只看「涨停回调战法」；切换后同时作用于买入挂单与卖出挂单
  const STRAT_NAME_BY_ID = { sanyin: '涨停回调战法', nshape: 'N 字形战法', limitdown: '连续跌停战法', dragonweak: '龙头弱转强', yaogu: '短线抓妖' };
  const padStratName = (x) => (x && (x.strategyName || STRAT_NAME_BY_ID[x.strategyId])) || '';
  const stratNames = [...new Set([
    ...systemStrategyNames(),
    ...buyList.map((x) => padStratName(x)),
    ...sellList.map((it) => it.strategyName || padStratName(it.x))
  ].filter(Boolean))];
  const wantStrat = S.orderPadStrategy || '涨停回调战法';
  const padStrat = wantStrat === 'all' ? 'all' : (stratNames.includes(wantStrat) ? wantStrat : 'all');
  const inStrat = (n) => padStrat === 'all' || n === padStrat;
  const buyFiltered = buyList.filter((x) => inStrat(padStratName(x)));
  const sellFiltered = sellList.filter((it) => inStrat(it.strategyName || padStratName(it.x)));
  const buyHover = (x) => JSON.stringify({
    code: x.code,
    title: `${x.name} · 买入挂单`,
    lines: [
      { price: Number(x.zonePx), color: '#22d3ee', label: '买入·击球区', reason: '价格回落触及击球区（大阳线最低价 +2%）→ 挂单买入' },
      { price: Number(x.defense || x.bigLow || x.actionLow || x.zonePx), color: '#fb7185', label: '防守·破位止损', reason: '盘中跌破大阳线最低价超过 7% → 条件单当场卖出；未达 7% 则收盘跌破且未收回 → 卖出' }
    ],
    reasons: [
      { side: 'B', cond: buyCondName(x), price: Number(x.zonePx), detail: (x.reason || []).map(String).join('；') || '价格回落触及击球区（大阳线最低价 +2%）→ 挂单买入' }
    ],
    reason: ''
  });
  const sellHover = (x, line, mode) => {
    const cond = mode === 'trail' ? '移动止盈' : '破位止损';
    const detail = mode === 'trail'
      ? `最高理论浮盈 +${x.peakPct != null ? x.peakPct : '--'}% → 动态止盈线（越涨越紧：浮盈 <10% 回吐 15%、10~30% 回吐 8%、>30% 回吐 2%，随峰值只升不降）；盘中跌破该线且收盘未收复 → 卖出锁利`
      : `大阳线最低价 ${n2(x.actionLow)} 作为防守位：盘中跌破该线超过 7%（即跌破 ${n2((Number(x.actionLow) || 0) * 0.93)}）→ 条件单当场卖出；未达 7% 则收盘跌破且未收回 → 买入手法被证伪，卖出止损（不是击球区价）`;
    return JSON.stringify({
      code: x.code,
      title: `${x.name} · 卖出挂单`,
      lines: [
        { price: Number(x.buyPrice), color: '#22d3ee', label: '买入价', reason: x.buyMode === 'zone' ? '挂条件单：盘中回落触及击球区触发成交' : x.buyMode === 'open' ? '开盘价已在击球区下方，开盘即成交' : x.buyMode === 'close' ? '按收盘价买入' : '' },
        ...(line != null ? [{
          price: Number(line),
          color: mode === 'trail' ? '#fbbf24' : '#fb7185',
          label: mode === 'trail' ? '移动止盈·卖出' : '破位止损·卖出',
          reason: detail
        }] : [])
      ],
      reasons: [
        { side: 'S', cond, price: line != null ? Number(line) : (x.actionLow != null ? Number(x.actionLow) : null), detail: line != null ? detail : '盘中跌破防守位超过 7% → 当场卖出；未达 7% 收盘跌破且未收回 → 次日开盘卖出' },
        { side: 'B', cond: buyCondName(x), price: Number(x.buyPrice), detail: '' }
      ],
      reason: ''
    });
  };
  // 两侧同页大小分页：避免长短不一，页面高度由左右面板自动对齐
  const PAD_PAGE_SIZE = 10;
  if (!S.orderPage) S.orderPage = { buy: 1, sell: 1 };
  const pageOf = (key, total) => {
    const pages = Math.max(1, Math.ceil(total / PAD_PAGE_SIZE));
    const page = Math.min(Math.max(1, Number(S.orderPage[key]) || 1), pages);
    S.orderPage[key] = page;
    return { key, page, pages, start: (page - 1) * PAD_PAGE_SIZE };
  };
  const orderPager = (p, total) => `<div class="order-pager">
    <span>共 ${total} 只${p.pages > 1 ? ` · 第 ${p.page}/${p.pages} 页` : ''}</span>
    ${p.pages > 1 ? `<button data-order-page="${p.key}" data-order-nav="prev" ${p.page <= 1 ? 'disabled' : ''}>‹ 上一页</button>
    <button data-order-page="${p.key}" data-order-nav="next" ${p.page >= p.pages ? 'disabled' : ''}>下一页 ›</button>` : ''}
  </div>`;
  // 9:25 竞价状态：撤单（跌破防守价）/ 已触发（开盘击穿击球区、按开盘价成交）/ 等待（仍在击球区上方）
  const aucCell = (x) => {
    const a = aucByCode.get(normCode(x.code));
    if (!a) return '<td class="num auc-cell"><span class="auc-none">--</span></td>';
    const tag = a.status === 'cancel' ? '<span class="tag rd">撤单</span>'
      : a.status === 'hit' ? '<span class="tag am">已触发</span>' : '<span class="tag">等待</span>';
    return `<td class="num auc-cell"><span class="auc-open">开 ${n2(a.open)}</span> ${tag}</td>`;
  };
  const aucRowCls = (x) => {
    const a = aucByCode.get(normCode(x.code));
    return a && a.status === 'cancel' ? ' order-cancel' : a && a.status === 'hit' ? ' order-hit' : '';
  };
  const buyReasonShort = (x) => {
    const a = aucByCode.get(normCode(x.code));
    const def = Number(x.defense || x.bigLow || x.actionLow || 0) || null;
    if (a && a.status === 'cancel') return `开盘 ${n2(a.open)} 跌破防守价 ${n2(a.defense)} → 撤单不接`;
    const op = x.orderPx != null ? Number(x.orderPx) : Number(x.zonePx);
    if (a && a.status === 'hit') return `开盘 ${n2(a.open)} 击穿 ${n2(op)} → 按开盘价 ${n2(a.open)} 成交`;
    const cut = x.orderPx != null && op < Number(x.zonePx) - 0.001 ? `（原击球区 ${n2(x.zonePx)}，现价更低已同步下调）` : '';
    return `${x.stage === 'action' ? '出手池达标' : '临近击球区'} · 挂单 ${n2(op)} 买入${cut}${def != null ? `；开盘跌破防守 ${n2(def)} 撤单` : ''}`;
  };
  const sellDistPct = (x, line) => (line > 0 && x.marketPrice > 0 ? +(((x.marketPrice - line) / line) * 100).toFixed(2) : null);
  const sellReasonShort = (x, line, mode) => (line == null
    ? '收盘跌破防守位且未收回 → 次日开盘卖出'
    : mode === 'trail'
      ? `移动止盈：峰值 +${n2(x.peakPct)}% → 止盈线 ${n2(line)}，跌破且未收复卖出`
      : `破位止损：收盘跌破大阳线最低价 ${n2(line)} 未收回卖出`);
  // 表头点击排序（S.orderSort = { buy / sell: { key, dir } }）：未指定时保持默认顺序（买入按距离近→远，卖出按持仓顺序）
  if (!S.orderSort) S.orderSort = {};
  const sortable = (list, side, cols) => {
    const s = S.orderSort[side];
    const get = s && cols[s.key];
    if (!get) return list;
    const dir = s.dir === -1 ? -1 : 1;
    return [...list].sort((x, y) => {
      const a = get(x); const b = get(y);
      if (a == null || b == null) return a === b ? 0 : (a == null ? 1 : -1); // 空值恒排最后
      if (typeof a === 'number' && typeof b === 'number') return (a - b) * dir;
      return String(a).localeCompare(String(b), 'zh') * dir;
    });
  };
  const BUY_ORDER_COLS = {
    name: (x) => x.name, price: (x) => x.price, zone: (x) => (x.orderPx != null ? x.orderPx : x.zonePx), dist: (x) => x.zoneDistPct,
    reason: (x) => buyReasonShort(x),
    auc: (x) => { const a = aucByCode.get(normCode(x.code)); return a ? a.open : null; },
    defense: (x) => Number(x.defense || x.bigLow || x.actionLow || 0) || null,
    shares: (x) => Math.max(100, Math.floor(10000 / ((x.orderPx || x.zonePx) || 1) / 100) * 100)
  };
  const SELL_ORDER_COLS = {
    name: (x) => x.x.name, price: (x) => x.x.marketPrice,
    line: (x) => (x.line != null ? x.line : (x.x.actionLow != null ? x.x.actionLow : null)),
    dist: (x) => sellDistPct(x.x, x.line),
    reason: (x) => sellReasonShort(x.x, x.line != null ? x.line : x.x.actionLow, x.mode),
    buy: (x) => x.x.buyPrice, bdate: (x) => x.x.buyDate, pnl: (x) => x.x.pnlPct
  };
  const buySorted = sortable(buyFiltered, 'buy', BUY_ORDER_COLS);
  const sellSorted = sortable(sellFiltered, 'sell', SELL_ORDER_COLS);
  const buyP = pageOf('buy', buySorted.length);
  const sellP = pageOf('sell', sellSorted.length);
  const buyShown = buySorted.slice(buyP.start, buyP.start + PAD_PAGE_SIZE);
  const sellShown = sellSorted.slice(sellP.start, sellP.start + PAD_PAGE_SIZE);
  const oh = (side, key, label) => {
    const s = S.orderSort[side];
    const on = !!(s && s.key === key);
    return `<th data-os="${side}:${key}" title="点击排序，再点切换升/降序">${label}<i class="si${on ? ' on' : ''}">${on ? (s.dir === 1 ? '▲' : '▼') : '↕'}</i></th>`;
  };
  const buyRows = buyShown.map((x) => `<tr class="clickable${aucRowCls(x)}" data-stock="${esc(x.code)}" data-name="${esc(x.name)}" data-big-date="${esc(bigDateFor(x.code, x.bigDate) || '')}" data-strategy="${esc(x.strategyName || '')}" data-trade-marks="1" data-hover="${esc(buyHover(x))}" data-stop="${esc(JSON.stringify(stopLinesFrom(x) || []))}">
      <td class="og-name"><span class="og-name-t"><b>${esc(x.name)}</b><span class="og-code">${esc(String(x.code).toUpperCase())}</span></span>${padSigHtml([
        { cls: '', text: `战法 · ${padStratName(x) || '--'}` },
        x.stage === 'action'
          ? { cls: 'rd', text: '出手池 · 今日达标已进入出手池，按击球区挂买入单' }
          : { cls: 'cy', text: '观察池 · 距击球区 ≤3%，等价格回落触及击球区' },
        (() => { const sig = boughtSig(x); return sig ? { cls: sig.cls, text: sig.text } : null; })()
      ])}</td>
      <td class="num ${cls(x.changePct)}">${n2(x.price)}</td>
      <td class="num up">${n2(x.orderPx != null ? x.orderPx : x.zonePx)}</td>
      <td class="num">${x.zoneDistPct != null ? `${n2(x.zoneDistPct)}%` : '--'}</td>
      <td class="og-reason"><div class="reason-mini buy">${buyReasonShort(x)}</div></td>
      ${aucCell(x)}
      <td class="num">${n2(x.defense || x.bigLow || x.actionLow || x.zonePx)}</td>
      <td class="num">${Math.max(100, Math.floor(10000 / ((x.orderPx || x.zonePx) || 1) / 100) * 100)}</td>
    </tr>`).join('');
  const sellRows = sellShown.map(({ x, line, mode, strategyName }) => {
    const d = sellDistPct(x, line);
    const linePx = line != null ? line : (x.actionLow != null ? x.actionLow : null);
    return `<tr class="clickable ${sellLineChanged(normCode(x.code)) ? 'order-updated' : ''}" data-stock="${esc(x.code)}" data-name="${esc(x.name)}" data-big-date="${esc(bigDateFor(x.code, x.bigDate) || '')}" data-strategy="${esc(x.strategyName || '')}" data-trade-marks="1" data-hover="${esc(sellHover(x, line, mode))}" data-stop="${esc(JSON.stringify(stopLinesFrom(x) || []))}">
      <td class="og-name"><span class="og-name-t"><b>${esc(x.name)}</b><span class="og-code">${esc(String(x.code).toUpperCase())}</span></span>${padSigHtml([
        { cls: '', text: `战法 · ${strategyName || padStratName(x) || '--'}` },
        { cls: '', text: `防守单 · ${mode === 'trail' ? '移动止盈' : '破位止损'}${linePx != null ? `，挂单价 ${n2(linePx)}` : ''}` }
      ])}</td>
      <td class="num ${x.pnlPct >= 0 ? 'up' : 'down'}">${n2(x.marketPrice)}</td>
      <td class="num ${mode === 'trail' ? 'up' : 'down'}">${linePx != null ? n2(linePx) : '--'}</td>
      <td class="num ${d != null && d <= 0 ? 'down' : ''}">${d == null ? '--' : `${d >= 0 ? '+' : ''}${n2(d)}%`}</td>
      <td class="og-reason"><div class="reason-mini sell">${sellReasonShort(x, linePx, mode)}</div></td>
      <td class="num">${n2(x.buyPrice)}${buyModeTag(x)}</td>
      <td class="num">${esc(x.buyDate || '--')}</td>
      <td class="num ${x.pnlPct >= 0 ? 'up' : 'down'}">${pctTxt(x.pnlPct)}</td>
    </tr>`;
  }).join('');
  const aucNote = auc
    ? ` · <span style="color:#fb7185">撤单 ${auc.count.cancel}</span> / <span style="color:#fbbf24">已触发 ${auc.count.hit}</span> / 等待 ${auc.count.wait}`
    : '';
  const lastScan = s.reduce((m, x) => (x.scannedAt && x.scannedAt > m ? x.scannedAt : m), '');
  const liveNow = (() => { const { day, mins } = bjClock(); return day >= 1 && day <= 5 && ((mins >= 570 && mins <= 690) || (mins >= 780 && mins <= 900)); })();
  return `<div class="card" id="orderPad">
    <div class="card-h"><div><div class="card-t">挂单提醒 <span class="tag rd">${buyFiltered.length + sellFiltered.length}</span></div>
      <div class="card-s">${auc ? `9:25 竞价已刷新（${esc(bjHm(auc.at))}）· 跌破防守价撤单不接 · 击穿击球区按开盘价成交` : '今晚挂好条件单 → 明天 9:25 集合竞价看开盘价，跌破防守价立即撤单'}</div></div>
      <div class="order-pad-h">
        <select class="trade-sel" data-order-strat aria-label="按战法筛选挂单">
          <option value="all"${padStrat === 'all' ? ' selected' : ''}>全部战法</option>
          ${stratNames.map((nm) => `<option value="${esc(nm)}"${padStrat === nm ? ' selected' : ''}>${esc(nm)}</option>`).join('')}
        </select>
        <span class="chip ${liveNow ? 'ok' : ''}"><i class="dot ${liveNow ? 'live-dot' : ''}"></i>盘中 1 分钟刷新${lastScan ? ` · 更新 ${esc(bjHm(lastScan))}` : ''}</span>
      </div></div>
    <div class="grid g2" style="padding:0 12px 12px">
      <div class="order-pane">
        <div class="card-s" style="margin:0 0 8px"><b style="color:#22d3ee">买入挂单</b> · 观察池距击球区 ≤3% 与出手池达标标的（全量列出，默认按距离由近到远；现价低于挂单价时挂单价同步下调为现价；点击表头可排序）${aucNote}</div>
        ${buyFiltered.length ? `<div class="st-table-wrap"><table class="st-table"><thead><tr>${oh('buy', 'name', '标的')}${oh('buy', 'price', '当前最新价')}${oh('buy', 'zone', '挂单价（击球区）')}${oh('buy', 'dist', '距离')}${oh('buy', 'reason', '挂单理由')}${oh('buy', 'auc', '9:25 竞价')}${oh('buy', 'defense', '防守价')}${oh('buy', 'shares', '建议股数')}</tr></thead><tbody>${buyRows}</tbody></table></div>${orderPager(buyP, buyFiltered.length)}`
          : `<div class="empty">${buyList.length ? `当前战法（${esc(padStrat === 'all' ? '全部战法' : padStrat)}）下暂无买入挂单` : '今日暂无距击球区 ≤3% 的标的，无需挂买入单'}</div>`}
      </div>
      <div class="order-pane">
        <div class="card-s" style="margin:0 0 8px"><b style="color:#f43f5e">卖出挂单</b> · 当前持仓的次日防守单（跌破防守价或收盘破位次日开盘卖；点击表头可排序）</div>
        ${sellFiltered.length ? `<div class="st-table-wrap"><table class="st-table"><thead><tr>${oh('sell', 'name', '标的')}${oh('sell', 'price', '当前最新价')}${oh('sell', 'line', '挂单价')}${oh('sell', 'dist', '距离')}${oh('sell', 'reason', '挂单理由')}${oh('sell', 'buy', '买入价')}${oh('sell', 'bdate', '买入日')}${oh('sell', 'pnl', '浮动')}</tr></thead><tbody>${sellRows}</tbody></table></div>${orderPager(sellP, sellFiltered.length)}`
          : `<div class="empty">${sellList.length ? `当前战法（${esc(padStrat === 'all' ? '全部战法' : padStrat)}）下暂无卖出挂单` : '当前无持仓，无需挂卖出单'}</div>`}
      </div>
    </div>
    <div style="padding:0 12px 12px">${foldNote('orderRules', '挂单规则与股数口径', '买入单＝价格 ≤ 挂单价（击球区价）买入；9:25 集合竞价结束后按开盘价刷新：开盘跌破防守价（大阳线最低价）→ 击球区失守，撤单不接；开盘在防守价与击球区之间 → 已击穿挂单买入价，条件单按开盘价成交；开盘高于击球区 → 挂单继续有效，等盘中回落。卖出单＝价格 ≤ 挂单价卖出，或收盘确认破位后次日开盘卖出。建议股数按「单笔 1 万元」模拟口径计算，实盘按你自己仓位调整。')}</div>
  </div>`;
}
const poolRefreshTip = (st, pool) => st && st.id === 'sanyin' ? '盘中 1 分钟' : isFastPool(st) ? '盘中 2.5 分钟' : (pool === 'action' ? '盘中 1 分钟' : '盘中 5 分钟');

// —— 挂单行 hover 浮窗：鼠标移上去显示 mini K 线 + 买卖点线 + 理由 ——
let hoverCard = null;
let hoverAnchor = null;
let hoverTimer = null; // 延迟弹出计时器（避免指针扫过就弹窗挡住 K 线）
let hoverSuppressed = null; // 用户点 × 关闭后，指针离开该行前不再弹出
function hideHoverCard() { clearTimeout(hoverTimer); if (hoverCard) { hoverCard.remove(); hoverCard = null; } hoverAnchor = null; }
async function showHoverCard(anchor, cfg, mx, my) {
  hideHoverCard();
  hoverAnchor = anchor;
  const rect = anchor.getBoundingClientRect();
  const card = document.createElement('div');
  card.style.cssText = 'position:fixed;z-index:9997;width:330px;background:#1b2a44;border:1px solid #4a648c;border-radius:12px;box-shadow:0 0 0 2px rgba(8,13,24,.92),0 18px 44px rgba(0,0,0,.78);padding:12px;pointer-events:none';
  card.innerHTML = `<button class="hover-close" type="button" aria-label="关闭">×</button><div style="font-size:13px;font-weight:700;color:#f1f5f9;margin-bottom:6px;padding-bottom:6px;border-bottom:1px solid #2f415f">${esc(cfg.title)}</div><div style="color:#7b8aa5;font-size:12px">加载 K 线…</div>`;
  document.body.appendChild(card);
  hoverCard = card;
  card.querySelector('.hover-close').addEventListener('click', () => {
    hoverSuppressed = anchor;
    hideHoverCard();
  });
  const cw = 330, ch = 340;
  const place = () => {
    const h = card.offsetHeight || ch;
    let left = (mx != null ? mx : rect.right) + 14;   // 紧贴鼠标右侧
    if (left + cw > window.innerWidth - 6) left = (mx != null ? mx : rect.left) - cw - 14; // 放不下则移到左侧
    if (left < 6) left = 6;
    let top = (my != null ? my : rect.top) - 16;
    if (top + h > window.innerHeight - 6) top = window.innerHeight - h - 6;
    if (top < 6) top = 6;
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
  };
  place();
  let rows = S.miniCache && S.miniCache.get(cfg.code) ? S.miniCache.get(cfg.code).rows : null;
  if (!rows || !rows.length) {
    try {
      const d = await api(`/api/mini-kline?codes=${cfg.code}&days=${MINI_DAYS}`);
      rows = (d.items && d.items[cfg.code]) || [];
      if (!S.miniCache) S.miniCache = new Map();
      S.miniCache.set(cfg.code, { at: Date.now(), rows });
    } catch (err) { rows = []; }
  }
  if (hoverCard !== card) return; // 期间已移开/换行
  const linesHtml = (cfg.lines || []).map((L) => `<div style="display:flex;gap:6px;align-items:baseline;font-size:11px;color:#cbd5e1;margin-top:4px;line-height:1.5"><i style="width:10px;height:2px;background:${L.color};display:inline-block;flex:0 0 auto;transform:translateY(-2px)"></i><span><b>${esc(L.label)} ${n2(L.price)}</b>${L.reason ? ` <span style="color:#94a3b8">· ${esc(L.reason)}</span>` : ''}</span></div>`).join('');
  const reasonsHtml = (cfg.reasons || []).map((r) => tradeReasonHtml(r.side, r.cond, r.price, r.detail, true)).join('');
  card.innerHTML = `<button class="hover-close" type="button" aria-label="关闭">×</button><div style="font-size:13px;font-weight:700;color:#e2e8f0;margin-bottom:4px">${esc(cfg.title)}</div>`
    + miniCandleSvg(rows, cfg.lines)
    + reasonsHtml
    + linesHtml
    + (cfg.reason ? `<div style="font-size:11px;color:#94a3b8;margin-top:6px;line-height:1.6;border-top:1px solid #263652;padding-top:6px">${esc(cfg.reason)}</div>` : '');
  card.querySelector('.hover-close').addEventListener('click', () => {
    hoverSuppressed = anchor;
    hideHoverCard();
  });
  place();
}

// —— 标的信息信号点：把「出手池/观察池、战法、成交状态」收进右上角小圆点，悬停看完整提示 ——
let sigTip = null;
let sigAnchor = null;
function hideSigTip() { if (sigTip) { sigTip.remove(); sigTip = null; } sigAnchor = null; }
function showSigTip(el) {
  const txt = el.dataset.sig || '';
  if (!txt) return;
  hideSigTip();
  hideHoverCard(); // 信号提示优先，避免与行内 K 线卡叠加
  sigAnchor = el;
  const card = document.createElement('div');
  card.className = 'og-tip-card';
  card.innerHTML = txt.split('\n').map((line) => `<div class="og-tip-line">${esc(line)}</div>`).join('');
  document.body.appendChild(card);
  sigTip = card;
  const r = el.getBoundingClientRect();
  const w = card.offsetWidth || 220;
  const h = card.offsetHeight || 90;
  let left = r.left - 6;
  if (left + w > window.innerWidth - 8) left = window.innerWidth - w - 8;
  if (left < 8) left = 8;
  let top = r.bottom + 6;
  if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
}
document.addEventListener('mouseover', (e) => {
  const sig = e.target.closest('[data-sig]');
  if (sig) { if (sig !== sigAnchor) showSigTip(sig); return; }
  if (sigTip && !sigTip.contains(e.target)) hideSigTip();
});
document.addEventListener('mouseout', (e) => {
  const sig = e.target.closest('[data-sig]');
  if (sig && !sig.contains(e.relatedTarget)) hideSigTip();
});
document.addEventListener('focusin', (e) => {
  const sig = e.target.closest('[data-sig]');
  if (sig) showSigTip(sig);
  else hideSigTip();
});
document.addEventListener('focusout', hideSigTip);
window.addEventListener('scroll', hideSigTip, true);

// 挂单行 hover 事件委托（mouseover 冒泡）：停留 320ms 才弹出，触屏设备不弹
document.addEventListener('mouseover', (e) => {
  const el = e.target.closest('[data-hover]');
  if (!el) return;
  if (e.target.closest('[data-sig]')) return; // 悬停标的格信号点时不弹 K 线卡（由信号提示接管）
  if (hoverAnchor === el) return;
  if (hoverSuppressed === el) return;
  if (window.matchMedia('(hover: none)').matches) return; // 触屏：避免弹窗盖住 K 线
  clearTimeout(hoverTimer);
  hoverTimer = setTimeout(() => {
    if (hoverAnchor === el || hoverSuppressed === el) return;
    try { showHoverCard(el, JSON.parse(el.dataset.hover), null, null); } catch (err) { /* 忽略解析失败 */ }
  }, 320);
});
document.addEventListener('mouseout', (e) => {
  const el = e.target.closest('[data-hover]');
  if (!el) return;
  if (el.contains(e.relatedTarget)) return;
  if (hoverAnchor === el) hideHoverCard();
  else clearTimeout(hoverTimer);
  if (hoverSuppressed === el) hoverSuppressed = null;
});

// —— 移动止盈线盘中上移：只升不降的止盈线会随「买入后已收盘K线的最高价」刷新而抬高 ——
// 上移后的价位与盘前预设计的价位不同，必须及时告知，否则券商条件单还挂在旧价位上形同虚设。
// 判定：同一笔持仓（code + buyDate）止盈线高于「已提醒过的最高值」才提醒，回落后再涨不重复提醒。
const TRAIL_SEEN_KEY = 'qai_trail_seen_v1';   // 各持仓已提醒到的最新止盈线
const TRAIL_EVENT_KEY = 'qai_trail_events_v1'; // 上移事件流水（进右上角消息中心，已读沿用 alert read）

function readStore(key, fallback) {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (err) { return fallback; }
}
function writeStore(key, v) {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch (err) { /* 本地存储不可用时忽略 */ }
}
function trailEvents() { return readStore(TRAIL_EVENT_KEY, []); }

// 当前持仓的止盈线快照（同一标的可能出现在多个时间档账户，取止盈线最高的那条）
function trailHoldings() {
  const m = new Map();
  for (const a of ((S.trades && S.trades.accounts) || [])) {
    for (const x of (a.holdings || [])) {
      const line = x.trailLine != null && Number(x.trailLine) > 0 ? Number(x.trailLine) : null;
      const code = normCode(x.code);
      const prev = m.get(code);
      if (!prev || (line != null && (prev.trailLine == null || line > prev.trailLine))) {
        m.set(code, {
          code,
          name: x.name,
          buyDate: x.buyDate || '',
          trailLine: line,
          peakPct: Number(x.peakPct) || 0,
          marketPrice: x.marketPrice != null ? Number(x.marketPrice) : null,
          pnlPct: x.pnlPct != null ? Number(x.pnlPct) : null,
          strategyName: a.name || x.strategyName || ''
        });
      }
    }
  }
  return [...m.values()];
}

function sellLineChanged(code) { return !!(S.sellChanged && S.sellChanged.has(code)); }

function syncTrailLine() {
  const list = trailHoldings();
  const seen = readStore(TRAIL_SEEN_KEY, {});
  const fresh = [];
  const now = new Date().toISOString();
  for (const h of list) {
    if (h.trailLine == null) continue;
    const rec = seen[h.code];
    // 新持仓 / 换过股：只记基准，不提醒（避免首次加载刷屏）
    if (!rec || rec.buyDate !== h.buyDate) { seen[h.code] = { buyDate: h.buyDate, line: h.trailLine }; continue; }
    if (h.trailLine > rec.line + 0.004) {
      fresh.push({
        id: `trail:${h.code}:${h.buyDate}:${n2(h.trailLine)}`,
        time: now,
        code: h.code,
        name: h.name,
        from: rec.line,
        to: h.trailLine,
        peakPct: h.peakPct,
        price: h.marketPrice,
        pnlPct: h.pnlPct,
        strategyName: h.strategyName
      });
      seen[h.code] = { buyDate: h.buyDate, line: h.trailLine };
    }
  }
  const live = new Set(list.map((h) => h.code));
  for (const code of Object.keys(seen)) if (!live.has(code)) delete seen[code];
  writeStore(TRAIL_SEEN_KEY, seen);
  if (!fresh.length) return false;
  const events = trailEvents();
  const known = new Set(events.map((e) => e.id));
  for (const e of fresh) if (!known.has(e.id)) events.push(e);
  events.sort((a, b) => String(b.time).localeCompare(String(a.time)));
  writeStore(TRAIL_EVENT_KEY, events.slice(0, 60));
  S.sellChanged = new Set(fresh.map((e) => e.code));
  toast(`移动止盈线上移：${fresh.map((e) => `${e.name} ${n2(e.from)}→${n2(e.to)}`).join('、')}`);
  popupTrailChange(fresh);
  return true;
}

// 止盈线上移弹窗：明确告诉用户新价位，方便同步改券商条件单
function popupTrailChange(events) {
  if (document.getElementById('sigModal')) return; // 已有弹窗时先让位，消息中心仍留有记录
  const rows = events.map((e) => `<div style="display:flex;justify-content:space-between;gap:12px;padding:9px 0;border-bottom:1px solid #1e293b">
      <div style="min-width:0">
        <div style="font-weight:600;color:#e2e8f0">${esc(e.name)} <span style="font-size:11px;color:#94a3b8">${esc(String(e.code).toUpperCase())}</span></div>
        <div style="font-size:12px;color:#94a3b8">理论浮盈峰值 +${n2(e.peakPct)}% · 现价 ${e.price != null ? n2(e.price) : '--'}${e.pnlPct != null ? `（${pctTxt(e.pnlPct)}）` : ''}</div>
      </div>
      <div style="text-align:right;white-space:nowrap">
        <span class="tag am" style="margin:0">上移</span>
        <div class="num" style="font-size:13px;color:#cbd5e1">${n2(e.from)} → <b style="color:#fbbf24">${n2(e.to)}</b></div>
      </div>
    </div>`).join('');
  const mask = document.createElement('div');
  mask.id = 'sigModal';
  mask.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(8,12,20,.72);display:flex;align-items:center;justify-content:center';
  mask.innerHTML = `<div style="width:min(92vw,440px);background:#0f172a;border:1px solid #1e293b;border-radius:16px;box-shadow:0 24px 60px rgba(0,0,0,.5);overflow:hidden">
    <div style="padding:14px 18px;background:linear-gradient(90deg,#4c1d95,#6d28d9);color:#ede9fe;font-weight:700">移动止盈线上移</div>
    <div style="padding:16px 18px;max-height:54vh;overflow:auto">
      <div style="font-size:12px;color:#cbd5e1;line-height:1.7;margin-bottom:4px">持仓盘中走强、理论浮盈峰值刷新，<b style="color:#fbbf24">止盈线已自动抬高</b>（随峰值只升不降）。请把券商盯盘条件单/卖出挂单改到新价位，否则保护位仍停留在旧价：</div>
      ${rows}
    </div>
    <div style="padding:0 18px 18px"><button id="sigModalOk" style="width:100%;padding:11px;border:0;border-radius:10px;background:#8b5cf6;color:#fff;font-weight:700;font-size:14px;cursor:pointer">知道了</button></div>
  </div>`;
  document.body.appendChild(mask);
  document.getElementById('sigModalOk').onclick = () => { mask.remove(); S.sellChanged = null; };
}

const MINI_DAYS = 40;
const MINI_TTL = 120 * 1000;

// 预览卡片里的迷你K线（最近 30 根，红涨绿跌）；lines 为水平参考线 [{price,color,label}]
function miniCandleSvg(rows, lines) {
  if (!rows || rows.length < 2) return '<div class="mini-empty">暂无K线</div>';
  const data = rows.slice(-30);
  const W = 240, H = 72, pad = 5;
  const prices = [...data.map((r) => r[4]), ...data.map((r) => r[3]), ...((lines || []).map((l) => l.price))];
  const hi = Math.max(...prices);
  const lo = Math.min(...prices);
  const span = hi - lo || 1;
  const step = (W - pad * 2) / data.length;
  const bw = Math.max(1.5, step * 0.62);
  const y = (v) => pad + ((hi - v) / span) * (H - pad * 2);
  const bars = data.map((r, i) => {
    const o = r[1], c = r[2], l = r[3], h = r[4];
    const color = c >= o ? '#f43f5e' : '#10b981';
    const cx = pad + step * (i + 0.5);
    const top = y(Math.max(o, c));
    const bh = Math.max(1, y(Math.min(o, c)) - top);
    return `<line x1="${cx.toFixed(1)}" y1="${y(h).toFixed(1)}" x2="${cx.toFixed(1)}" y2="${y(l).toFixed(1)}" stroke="${color}" stroke-width="1"/>`
      + `<rect x="${(cx - bw / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" fill="${color}"/>`;
  }).join('');
  const lineSvgs = (lines || []).map((L) => `<line x1="${pad}" y1="${y(L.price).toFixed(1)}" x2="${W - pad}" y2="${y(L.price).toFixed(1)}" stroke="${L.color}" stroke-width="1.2" stroke-dasharray="3 2"/>`).join('');
  return `<svg class="mini-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${bars}${lineSvgs}</svg>`;
}

// 为当前页卡片拉取迷你K线（带缓存，翻页/轮询不重复请求）
async function loadMiniCharts() {
  const nodes = [...document.querySelectorAll('[data-mini]')];
  if (!nodes.length) return;
  const codes = [...new Set(nodes.map((n) => n.dataset.mini))];
  const need = codes.filter((c) => {
    const hit = S.miniCache.get(c);
    return !hit || Date.now() - hit.at > MINI_TTL;
  });
  if (need.length) {
    try {
      const d = await api(`/api/mini-kline?codes=${need.join(',')}&days=${MINI_DAYS}`);
      for (const c of need) S.miniCache.set(c, { at: Date.now(), rows: (d.items && d.items[c]) || [] });
    } catch {
      for (const c of need) S.miniCache.set(c, { at: Date.now(), rows: [] });
    }
  }
  for (const n of nodes) {
    if (!n.isConnected) continue;
    const hit = S.miniCache.get(n.dataset.mini);
    n.innerHTML = miniCandleSvg(hit ? hit.rows : []);
  }
}

function poolCard(x) {
  const action = x.stage === 'action';
  const stops = action && x.strategyId === 'sanyin' ? stopLinesFrom(x) : null;
  return `<article class="pcard clickable" data-stock="${esc(x.code)}" data-name="${esc(x.name)}" data-big-date="${esc(x.bigDate || '')}" data-strategy="${esc(x.strategyName || '')}" data-trade-marks="1"${stops ? ` data-stop="${esc(JSON.stringify(stops))}"` : ''}>
    <div class="pcard-h">
      <div class="pcard-name">${esc(x.name)}<span>${esc(String(x.code).toUpperCase())}</span></div>
      <div class="pcard-score ${action ? 'act' : ''}">${x.score}</div>
    </div>
    <div class="pcard-chart" data-mini="${esc(x.code)}"><div class="mini-empty">K线加载中…</div></div>
    <div class="pcard-quote"><b class="num">${n2(x.price)}</b><span class="num ${cls(x.changePct)}">${pctTxt(x.changePct)}</span></div>
    <div class="pcard-tags">
      ${x.isStrongRec ? '<span class="tag rd" style="background:linear-gradient(120deg,rgba(244,63,94,.22),rgba(245,165,36,.16));color:#fda4af">强烈推荐</span>' : ''}
      ${x.stage === 'action' && x.strategyId === 'sanyin' && x.actionDate ? `<span class="tag gn">击球区出手 ${esc(x.actionDate)}</span>` : ''}
      ${x.pendingConfirm ? `<span class="tag am">${esc(x.pendingLabel || '进入击球区 · 待成交')}</span>` : ''}${sigGradeTag(x)}${zoneTags(x)}${boughtTag(x)}
      ${x.isMainTheme ? '<span class="tag rd">主流题材</span>' : ''}
      <span class="tag vi">${esc(x.strategyName)}</span>
      ${(x.tags || []).slice(0, 4).map((t) => `<span class="tag cy">${esc(t)}</span>`).join('')}
    </div>
    ${signalBuyReasonHtml(x, (x.reason || [])[0] || '')}
    <div class="pcard-foot">${x.strategyId === 'sanyin' && x.zonePx ? `击球区 ${x.zonePx} · 防守 ${x.defense}` : (x.defense ? `防守线 ${x.defense}` : '')}<span>信号日 ${esc(x.date || '')}</span></div>
  </article>`;
}

const POOL_PAGE_SIZES = [12, 24, 48, 96];
const poolPageSize = () => (POOL_PAGE_SIZES.includes(Number(S.poolPageSize)) ? Number(S.poolPageSize) : 12);

function poolPager(total, page, size) {
  const pages = Math.max(1, Math.ceil(total / size));
  const sizeOpts = POOL_PAGE_SIZES.map((n) => `<option value="${n}" ${n === size ? 'selected' : ''}>${n} 只/页</option>`).join('');
  return `<div class="pager" data-pages="${pages}" data-total="${total}">
    <div class="pager-left">
      <select class="pager-select" data-pool-size aria-label="每页显示数量">${sizeOpts}</select>
    </div>
    <div class="pager-mid">
      <button class="btn sm" data-pool-page="first" ${page <= 1 ? 'disabled' : ''}>« 首页</button>
      <button class="btn sm" data-pool-page="prev" ${page <= 1 ? 'disabled' : ''}>‹ 上一页</button>
      <span class="pager-info">第 <b>${page}</b> / ${pages} 页 · 共 ${total} 只</span>
      <button class="btn sm" data-pool-page="next" ${page >= pages ? 'disabled' : ''}>下一页 ›</button>
      <button class="btn sm" data-pool-page="last" ${page >= pages ? 'disabled' : ''}>尾页 »</button>
    </div>
    <div class="pager-right">
      跳至 <input class="pager-jump" id="poolJump" type="number" min="1" max="${pages}" value="${page}" aria-label="跳转页码"> 页
      <button class="btn sm" data-pool-jump="1">跳转</button>
    </div>
  </div>`;
}

// 今日达标标的：战法板块下的独立展示区（全部达标信号 + 模拟成交状态）
function todayActionsView(items) {
  const bought = items.filter((x) => x.execState === 'bought').length;
  const unfilled = items.filter((x) => x.execState === 'unfilled').length;
  const rows = items.slice().sort((a, b) => ((a.dayRank || 99) - (b.dayRank || 99)) || b.score - a.score).map((x) => {
    const stops = x.strategyId === 'sanyin' ? stopLinesFrom(x) : null;
    return `<div class="ta-row clickable ${x.execState === 'unfilled' ? 'unfilled' : ''}" data-stock="${esc(x.code)}" data-name="${esc(x.name)}" data-big-date="${esc(x.bigDate || '')}" data-strategy="${esc(x.strategyName || '')}" data-trade-marks="1"${stops ? ` data-stop="${esc(JSON.stringify(stops))}"` : ''}>
      <div class="ta-main">
        <div class="ta-name">${esc(x.name)}<span>${esc(String(x.code).toUpperCase())}</span>
          <span class="tag vi">${esc(x.strategyName)}</span>
          ${x.pendingConfirm ? `<span class="tag am">${esc(x.pendingLabel || '待成交')}</span>` : ''}${sigGradeTag(x)}${zoneTags(x)}${boughtTag(x)}
          ${x.isMainTheme ? '<span class="tag rd">主流题材</span>' : ''}</div>
        <div class="ta-reason">${esc((x.reason || [])[0] || '')}</div>
        ${signalBuyReasonHtml(x)}
      </div>
      <div class="ta-val"><b class="num">${n2(x.price)}</b><span class="num ${cls(x.changePct)}">${pctTxt(x.changePct)}</span></div>
      <div class="ta-score ${x.stage === 'action' ? 'act' : ''}">${x.score}</div>
    </div>`;
  }).join('');
  return `<div class="card today-actions" id="todayActions">
    <div class="card-h"><div><div class="card-t">今日达标标的 <span class="tag rd">${items.length}</span>
      ${bought ? `<span class="tag gn" style="margin-left:4px">已买入 ${bought}</span>` : ''}
      ${unfilled ? `<span class="tag am" style="margin-left:4px">满足条件未成交 ${unfilled}</span>` : ''}</div>
      <div class="card-s">击球区（大阳线最低价 +2%）被触及即达标 · 每日最多 10 笔 · 当日信号数 ≤15 才开仓 · 先触及先买 · 已买入按模拟账户真实持仓校验（名额/仓位/资金）标注；未成交仅记录，不进挂单与胜率，次日移出、不回流观察池</div></div>
      <span class="chip ${items.length ? 'ok' : ''}"><i class="dot ${items.length ? 'live-dot' : ''}"></i>${items.length ? '盘中 1 分钟刷新' : '等待信号'}</span></div>
    ${items.length ? `<div class="ta-list">${rows}</div>` : '<div class="empty">今日暂无击球区达标标的，等待价格回落进入击球区</div>'}
  </div>`;
}

// 三阴击球区·今日达标面板：全部达标信号 + 模拟成交状态（已买入 / 满足条件未成交及原因）
function zoneDayBanner() {
  const d = S.sanyinDayLimit;
  if (!d) return '';
  const picks = d.picks || [];
  const list = picks.length
    ? picks.map((x, i) => {
      const bought = x.execState === 'bought';
      const unfilled = x.execState === 'unfilled';
      const cls = bought ? 'gn' : unfilled ? 'am' : '';
      const status = bought
        ? `已买入 ${n2(x.execPrice != null ? x.execPrice : x.price)}${x.execMode ? ` · ${buyModeText(x.execMode)}` : ''}`
        : unfilled ? `未成交${x.execReason ? ` · ${x.execReason}` : ''}` : '待成交';
      return `<span class="tag ${cls}">#${x.dayRank || i + 1} ${esc(x.name)} ${n2(x.price)} · 击球区 ${x.zonePx} · 防守 ${x.defense} · ${esc(status)}</span>`;
    }).join(' ')
    : '<span style="color:#93a4bb">今日暂未出现击球区达标信号</span>';
  return `<div class="banner">🎯 击球区今日达标（${esc(d.date)}）：击球区 = 大阳线最低价 ×1.02，价格回落触及即达标，先触及先买，每日最多 ${d.perDay} 笔。今日达标 <b>${d.total}</b> 个 · 已买入 <b>${d.boughtCount != null ? d.boughtCount : '--'}</b> · 未成交 <b>${d.unfilledCount != null ? d.unfilledCount : '--'}</b>
    ${d.greenDay ? '<span class="tag am">大盘开盘绿盘（沪深300 开盘跌 ≥0.2%）→ 今日不开仓</span>' : ''}
    <div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap">${list}</div></div>`;
}

function strategiesView() {
  const list = S.strategies || [];
  const focus = S.poolFocus;
  const focusSid = focus ? focus.sid : null;
  const chip = (label, on, attrs) => `<button class="f-chip ${on ? 'on' : ''}" ${attrs}>${label}</button>`;
  const scan = (S.meta && S.meta.strategyScan) || {};
  const scanNote = scan.deltaAt
    ? `上次扫描 ${hhmm(scan.deltaAt)}${scan.trading ? '（盘中 1 分钟轮询中）' : ''}`
    : '等待首次扫描';

  // 两个池子拆成两个 Tab 子页面；卖出只代表单笔交易结束，标的仍可再次进入观察池 / 出手池
  const tab = S.poolTab === 'watch' ? 'watch' : 'action';
  const all = S.signals || [];
  const scoped = focusSid ? all.filter((x) => x.strategyId === focusSid) : all;
  const actionItems = scoped.filter((x) => x.stage === 'action');
  const watchItems = scoped.filter((x) => x.stage === 'watch');
  const actTotal = actionItems.length;
  const watTotal = watchItems.length;
  const boughtCount = actionItems.filter((x) => x.execState === 'bought').length;
  const unfilledCount = actionItems.filter((x) => x.execState === 'unfilled').length;
  const execFilter = S.poolExecFilter === 'bought' || S.poolExecFilter === 'unfilled' ? S.poolExecFilter : 'all';
  const actionShown = execFilter === 'all' ? actionItems : actionItems.filter((x) => x.execState === execFilter);
  const focusSanyin = !!(focusSid && isSanYin(list.find((s) => s.id === focusSid)));
  const items = (tab === 'action' ? actionShown : watchItems)
    .slice()
    .sort((a, b) => {
      if (tab === 'action' && focusSanyin && a.dayRank != null && b.dayRank != null) return a.dayRank - b.dayRank;
      return (b.isStrongRec === true) - (a.isStrongRec === true) || b.score - a.score;
    });
  const actionBySid = {};
  for (const x of all) if (x.stage === 'action') actionBySid[x.strategyId] = (actionBySid[x.strategyId] || 0) + 1;
  const size = poolPageSize();
  const pages = Math.max(1, Math.ceil(items.length / size));
  const page = Math.min(Math.max(1, S.poolPage || 1), pages);
  if (S.poolPage !== page) S.poolPage = page;
  const pageItems = items.slice((page - 1) * size, page * size);
  const tabTip = tab === 'action'
    ? (focusSanyin ? '击球区 = 大阳线最低价 ×1.02，价格回落触及即达标（不等确认阳线）；每日最多 10 笔、先触及先买（名额排序与模拟交易同源）；当日全市场信号数 > 15 视为情绪过热、当日不开新仓；模拟账户再校验可用仓位与持仓数上限：实际成交标【已买入 价格·股数】，名额已满/信号数超阈/仓位已满/资金不足等标【满足条件未成交 · 原因】；未成交仅记录、不进挂单与胜率，次日随出手池移出、不回流观察池（出现新结构再重新入池）' : (focusSid ? '该战法结构条件全部成立即进入出手池；是否模拟成交以模拟账户真实持仓为准（仓位/资金/名额限制会标未成交原因）' : '涨停回调战法看击球区，其余战法看结构条件；出手池展示全部达标信号及模拟成交状态'))
    : (focusSanyin ? '涨停大阳后缩量回调中（允许夹阳线），现价距击球区 ≤ 8% → 观察池（击球区预警），等价格回落到击球区即出手；股价高于 50 元的标的直接排除' : (focusSid ? '结构尚未满足出手条件' : '结构尚未达到出手条件'));
  return `
  ${banner()}
  ${zoneDayBanner()}
  ${orderPadView()}
  <div class="banner">⚙ N 字战法（凤凰 N 字口径）：<b>仅沪深主板、排除 ST</b>；低位强势首板（前 20 日涨幅 < 15%、排除一字板）→ 2 连板 → 断板后缩量洗盘 3~9 日（收盘不破首板最低价、无放量大跌、MA5 > MA10 且站上 10 日线）。<b>出手池 = 缩量调整完毕后再次涨停，收盘突破断板日收盘平台（进场信号，尾盘 14:45 确认）</b>；洗盘中未启动者单列为观察池。</div>
  <div class="grid g2">
    ${list.map((st) => `<div class="card strategy">
      <div class="st-head">
        <div class="st-icon">${esc(st.short)}</div>
        <div style="flex:1;min-width:0"><div class="card-t">${esc(st.name)}</div>
          <div class="card-s">${st.enabled ? '运行中' : '已暂停'} · 扫描 ${st.scanned} 只</div></div>
        <button class="switch ${st.enabled ? 'on' : ''}" data-toggle-strategy="${st.id}" aria-label="启停"></button>
      </div>
      <details class="st-rules" data-rules="${esc(st.id)}" ${S.rulesOpen.has(st.id) ? 'open' : ''}>
        <summary>查看规则细则（${st.rules.length} 条）</summary>
        <div class="st-desc">${esc(st.desc)}</div>
        <ul class="rules">${st.rules.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
      </details>
      <div class="st-stats">
        <button class="pool-btn act" data-pool="action" data-sid="${st.id}">出手池<b class="num">${actionBySid[st.id] || 0}</b><i>${poolRefreshTip(st, 'action')} ›</i></button>
        <button class="pool-btn watch" data-pool="watch" data-sid="${st.id}">观察池<b class="num">${st.watch || 0}</b><i>${poolRefreshTip(st, 'watch')} ›</i></button>
        <div class="pool-scan">扫描标的<b class="num">${st.scanned || 0}</b></div>
        ${st.stats ? `<div class="pool-scan winrate${st.stats.rate != null && st.stats.rate >= 50 ? ' good' : ''}" title="全量历史信号事件胜率（含超名额/未模拟成交信号，仅供参考）；模拟账户实际成交胜率见「模拟交易」页">信号胜率<b class="num">${st.stats.rate == null ? '--' : `${st.stats.rate}%`}</b><i>胜${st.stats.win} 负${st.stats.loss}${st.stats.pending ? ` · 跟踪${st.stats.pending}` : ''}</i></div>` : ''}
      </div>
      <div class="params">${Object.entries(st.params).map(([k, v]) => `${k}=${v}`).join('  ')}</div>
    </div>`).join('') || '<div class="empty">战法模块加载中…</div>'}
  </div>
  ${todayActionsView(actionItems)}
  <div class="pool-head" id="poolSection">
    <div>
      <div class="card-t">战法池 ${focusSid ? `· ${esc((list.find((s) => s.id === focusSid) || {}).name || '')}` : ''}</div>
      <div class="card-s">涨停回调战法（击球区口径）：股价 ≤ 50 元（高于 50 元直接排除，不进观察池也不出手）；击球区 = 大阳线最低价 ×1.02，价格回落触及即达标（不等确认阳线）；前提 = 缩量回调已完成（回调段 ≥ 2 根阴线，最近一根阴线量能非回调段最高）+ 未连续两日收盘跌破大阳线最低价（假破位容忍）；观察池 = 结构成立且现价距击球区 ≤ 8%（击球区预警）；出手池 = 当日全部达标信号（不再只显示前 5）：模拟账户校验每日 10 笔名额、当日信号数 ≤15 门槛（>15 视为情绪过热当日不开新仓）与可用仓位/持仓数上限，已买入按真实持仓标【已买入 价格·股数】，名额已满/信号数超阈/仓位已满/资金不足等标【满足条件未成交 · 原因】，未成交不进挂单与胜率、次日移出且不回流观察池；大盘绿盘当日不买；卖出只代表单笔交易结束，标的仍可再次进池；信号胜率为全量历史事件口径（含未成交，参考）：收盘涨过买入价 = 兑现计胜，收盘跌破大阳线最低价未收回 = 破位计负（模拟账户实际成交胜率见模拟交易页）；大阳线超过 10 个交易日自动移出观察池。其余战法（N 字形 / 连续跌停 / 龙头弱转强 / 短线抓妖）按各自结构条件进出池，并同样按模拟账户持仓标注已买入/未成交。涨停回调战法：盘中每 1 分钟刷新 · 盘后每 2 小时复核；连续跌停：盘中每 2.5 分钟 · 盘后每 2 小时；N 字战法：出手池盘中 1 分钟 / 观察池盘中 5 分钟 · ${scanNote}</div>
    </div>
    <div class="chips">
      ${chip('全部战法', !focusSid, 'data-pool-clear="1"')}
      ${list.map((st) => chip(esc(st.name), focusSid === st.id, `data-pool-sid="${st.id}"`)).join('')}
      ${focusSid ? '<button class="f-chip on" data-pool-clear="1">清除筛选 ✕</button>' : ''}
    </div>
  </div>
  <div class="pool-tabs" role="tablist">
    <button class="pool-tab act ${tab === 'action' ? 'on' : ''}" role="tab" aria-selected="${tab === 'action'}" data-pool-tab="action">出手池<b>${actTotal}</b></button>
    <button class="pool-tab watch ${tab === 'watch' ? 'on' : ''}" role="tab" aria-selected="${tab === 'watch'}" data-pool-tab="watch">观察池<b>${watTotal}</b></button>
    <span class="pool-tab-tip">${esc(tabTip)}</span>
  </div>
  ${tab === 'action' && actTotal > 0 ? `<div class="pool-subfilters">
    <button class="f-chip ${execFilter === 'all' ? 'on' : ''}" data-exec-filter="all">全部达标 ${actTotal}</button>
    <button class="f-chip ${execFilter === 'bought' ? 'on' : ''}" data-exec-filter="bought">已买入 ${boughtCount}</button>
    <button class="f-chip ${execFilter === 'unfilled' ? 'on' : ''}" data-exec-filter="unfilled">满足条件未成交 ${unfilledCount}</button>
    <span class="pool-sub-tip">模拟账户校验每日名额 + 可用仓位/持仓数上限；未成交仅记录、次日归档（不回流观察池）</span>
  </div>` : ''}
  ${pageItems.length
    ? `<div class="pool-grid" data-stock-list>${pageItems.map(poolCard).join('')}</div>${poolPager(items.length, page, size)}`
    : `<div class="card"><div class="empty">${tab === 'action'
      ? (actTotal > 0 ? '当前筛选条件下暂无标的（切换上方「全部达标 / 已买入 / 满足条件未成交」查看）' : (focusSanyin ? '当前没有击球区达标标的（出手池只保留当日信号）；观察池标的盘中价格回落到击球区后会自动进入' : '当前没有满足出手条件的标的'))
      : (focusSanyin ? '当前没有接近击球区的标的（现价距击球区 ≤ 8% 才进观察池）' : '当前没有进入观察池的标的')}</div></div>`}`;
}

const clamp100 = (v) => Math.max(0, Math.min(100, Number(v) || 0));

function radarChart({ title, subtitle, factors, total, color, glow }) {
  const W = 400, H = 330, cx = 200, cy = 158, R = 92;
  const gid = `rg-${title === '情绪因子' ? 'emo' : 'risk'}`;
  const n = factors.length;
  const nodes = factors.map((f, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    const s = f.score == null ? 0 : clamp100(f.score);
    return { a, s, ...f, x: cx + Math.cos(a) * (R * s) / 100, y: cy + Math.sin(a) * (R * s) / 100 };
  });
  const rings = [0.25, 0.5, 0.75, 1].map((k) => {
    const pts = nodes.map((p) => `${(cx + Math.cos(p.a) * R * k).toFixed(1)},${(cy + Math.sin(p.a) * R * k).toFixed(1)}`).join(' ');
    return `<polygon points="${pts}" fill="none" stroke="#1b2740" stroke-width="1"/>`;
  }).join('');
  const axes = nodes.map((p) => `<line x1="${cx}" y1="${cy}" x2="${(cx + Math.cos(p.a) * R).toFixed(1)}" y2="${(cy + Math.sin(p.a) * R).toFixed(1)}" stroke="#1b2740" stroke-width="1"/>`).join('');
  const area = nodes.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const dots = nodes.map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.5" fill="#08101c" stroke="${color}" stroke-width="2"/>`).join('');
  const labels = nodes.map((p) => {
    const lx = cx + Math.cos(p.a) * (R + 34);
    const ly = cy + Math.sin(p.a) * (R + 24);
    const anchor = Math.cos(p.a) > 0.25 ? 'start' : Math.cos(p.a) < -0.25 ? 'end' : 'middle';
    return `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${anchor}" fill="#a8bacf" font-size="12">${esc(p.label)}</text>
      <text x="${lx.toFixed(1)}" y="${(ly + 15).toFixed(1)}" text-anchor="${anchor}" fill="${color}" font-size="13" font-weight="600">${esc(p.value)}</text>`;
  }).join('');
  return `<div class="radar-card">
    <div class="radar-head"><span>${esc(title)}</span><b style="color:${color}">${esc(subtitle)}</b></div>
    <svg viewBox="0 0 ${W} ${H}" class="radar-svg">
      <defs><radialGradient id="${gid}" cx="50%" cy="50%" r="50%">
        <stop offset="0" stop-color="${color}" stop-opacity=".34"/><stop offset="1" stop-color="${color}" stop-opacity=".06"/>
      </radialGradient></defs>
      ${rings}${axes}
      <polygon points="${area}" fill="url(#${gid})" stroke="${color}" stroke-width="2"/>
      ${dots}
      <circle cx="${cx}" cy="${cy}" r="52" fill="#0a1421" stroke="${color}" stroke-width="2"${glow ? ` filter="drop-shadow(0 0 6px ${color})"` : ''}/>
      <text x="${cx}" y="${cy + 4}" text-anchor="middle" fill="#e6edf7" font-size="26" font-weight="700">${total == null ? '--' : total}</text>
      <text x="${cx}" y="${cy + 22}" text-anchor="middle" fill="#8497b0" font-size="11">${esc(subtitle)}</text>
      ${labels}
    </svg>
  </div>`;
}

const DIM_VALUE = (s, key) => {
  const p = s.panel || {};
  return {
    space: `${p.maxBoard || 0} 板`,
    premium: p.premium == null ? '--' : `${p.premium > 0 ? '+' : ''}${p.premium}%`,
    lianban: p.lbRate == null ? '--' : `${p.lbRate}%`,
    first: p.fbRate == null ? '--' : `${p.fbRate}%`,
    zb: p.zbRate == null ? '--' : `${p.zbRate}%`,
    dt: p.dt == null ? '--' : `${p.dt} 家`
  }[key];
};

const CYCLE_STAGES = ['冰点', '试错', '主升', '高潮', '分歧', '退潮'];
const CYCLE_COLORS = { 冰点: '#38bdf8', 试错: '#22d3ee', 主升: '#f43f5e', 高潮: '#f97316', 分歧: '#f5a524', 退潮: '#10b981' };
const fmtSeriesDate = (d) => String(d || '').slice(4).replace(/^(\d{2})(\d{2})$/, '$1-$2');

const MACRO_COLORS = { 冰点期: '#38bdf8', 发酵期: '#f43f5e', 高潮期: '#f97316', 退潮期: '#10b981' };
const MACRO_FALLBACK = { 冰点: '冰点期', 试错: '发酵期', 主升: '发酵期', 高潮: '高潮期', 分歧: '退潮期', 退潮: '退潮期' };

// 近一个月情绪周期走势：四阶段主周期条 + 六阶段轨迹 + 周期分 + 成交量（量比）
function sentimentTrendChart(series) {
  const data = (series || []).filter((d) => CYCLE_STAGES.includes(d.stage)).slice(-22);
  if (data.length < 2) return '<div class="empty">近一个月情绪历史积累中，随每日刷新自动回溯补齐…</div>';
  const W = 920, H = 500, L = 70, R = 88;
  const macroY = 2, macroH = 12;
  const stageT = 34, stageB = 262, scoreT = 296, scoreB = 368, volumeT = 392, volumeB = 452, xLabelY = 482;
  const iw = W - L - R, ih = stageB - stageT, sh = scoreB - scoreT, vh = volumeB - volumeT;
  const xOf = (i) => L + (data.length === 1 ? iw / 2 : (i * iw) / (data.length - 1));
  const yOf = (stage) => stageB - (Math.max(0, CYCLE_STAGES.indexOf(stage)) / (CYCLE_STAGES.length - 1)) * ih;
  const yScore = (v) => scoreB - (Math.max(0, Math.min(100, Number(v) || 0)) / 100) * sh;
  const last = data[data.length - 1];
  const lastColor = CYCLE_COLORS[last.stage] || '#22d3ee';
  const laneH = ih / (CYCLE_STAGES.length - 1);

  // 四阶段主周期色带
  const macroOf = (d) => d.macroStage || MACRO_FALLBACK[d.stage] || '';
  const macroSegs = [];
  const stepX = data.length > 1 ? iw / (data.length - 1) : iw;
  for (let i = 0; i < data.length;) {
    const m = macroOf(data[i]);
    let j = i;
    while (j + 1 < data.length && macroOf(data[j + 1]) === m) j++;
    const x1 = Math.max(L, xOf(i) - stepX / 2);
    const x2 = Math.min(L + iw, xOf(j) + stepX / 2);
    const w = Math.max(3, x2 - x1);
    macroSegs.push(`<rect x="${x1.toFixed(1)}" y="${macroY}" width="${w.toFixed(1)}" height="${macroH}" fill="${MACRO_COLORS[m] || '#22d3ee'}" opacity=".8" rx="2"/>`);
    if (w > 24) macroSegs.push(`<text x="${((x1 + x2) / 2).toFixed(1)}" y="${macroY + 9}" fill="#06101f" font-size="9.5" text-anchor="middle" font-weight="700">${esc(m)}</text>`);
    i = j + 1;
  }

  const lanes = CYCLE_STAGES.map((st) => {
    const y = yOf(st);
    const top = Math.max(stageT, y - laneH / 2);
    const h = Math.min(stageB, y + laneH / 2) - top;
    return `<rect x="${L}" y="${top.toFixed(1)}" width="${iw}" height="${h.toFixed(1)}" fill="${CYCLE_COLORS[st]}" opacity="${st === last.stage ? '.10' : '.028'}"/>`;
  }).join('');
  const stageGrid = CYCLE_STAGES.map((st) => {
    const y = yOf(st);
    return `<line x1="${L}" y1="${y.toFixed(1)}" x2="${L + iw}" y2="${y.toFixed(1)}" stroke="#16233a" stroke-dasharray="3 6"/>`
      + `<text x="${L - 12}" y="${(y + 4).toFixed(1)}" fill="${CYCLE_COLORS[st]}" font-size="12.5" text-anchor="end">${st}</text>`;
  }).join('');

  const scoreGrid = [0, 50, 100].map((v) => {
    const y = yScore(v);
    return `<line x1="${L}" y1="${y.toFixed(1)}" x2="${L + iw}" y2="${y.toFixed(1)}" stroke="#16233a" stroke-dasharray="2 6" opacity=".8"/>`
      + `<text x="${L - 12}" y="${(y + 4).toFixed(1)}" fill="#5f7390" font-size="10.5" text-anchor="end">${v}</text>`;
  }).join('');
  const scoreLine = data.map((d, i) => `${i ? 'L' : 'M'}${xOf(i).toFixed(1)} ${yScore(d.score).toFixed(1)}`).join(' ');
  const scoreArea = `${scoreLine} L${xOf(data.length - 1).toFixed(1)} ${scoreB} L${xOf(0).toFixed(1)} ${scoreB} Z`;
  const scoreDots = data.map((d, i) => `<circle cx="${xOf(i).toFixed(1)}" cy="${yScore(d.score).toFixed(1)}" r="2.2" fill="#22d3ee" opacity=".75"/>`).join('');

  // 成交量（量比）副图
  const maxVR = Math.max(1.6, ...data.map((d) => d.volumeRatio || 0));
  const yVol = (v) => volumeB - (Math.min(maxVR, Math.max(0, Number(v) || 0)) / maxVR) * vh;
  const bw = Math.max(2, (iw / data.length) * 0.55);
  const volBars = data.map((d, i) => {
    if (d.volumeRatio == null) return '';
    const h = (Math.min(maxVR, d.volumeRatio) / maxVR) * vh;
    return `<rect x="${(xOf(i) - bw / 2).toFixed(1)}" y="${(volumeB - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" fill="#22d3ee" opacity="${i === data.length - 1 ? '.75' : '.42'}" rx="1"><title>${fmtSeriesDate(d.date)} 量比 ${n2(d.volumeRatio)}</title></rect>`;
  }).join('');
  const volGrid = [0.5, 1, 1.5, 2].filter((v) => v <= maxVR).map((v) => {
    const y = yVol(v);
    return `<line x1="${L}" y1="${y.toFixed(1)}" x2="${L + iw}" y2="${y.toFixed(1)}" stroke="#16233a" stroke-dasharray="2 6" opacity=".7"/>`
      + `<text x="${L - 12}" y="${(y + 4).toFixed(1)}" fill="#5f7390" font-size="10" text-anchor="end">${v}</text>`;
  }).join('');

  const segs = data.slice(1).map((d, i) => {
    const a = data[i];
    const color = CYCLE_COLORS[d.stage] || '#22d3ee';
    return `<line x1="${xOf(i).toFixed(1)}" y1="${yOf(a.stage).toFixed(1)}" x2="${xOf(i + 1).toFixed(1)}" y2="${yOf(d.stage).toFixed(1)}" stroke="${color}" stroke-width="2.6" stroke-linecap="round" opacity=".9"/>`;
  }).join('');
  const rings = data.map((d, i) => {
    if (i === 0 || d.stage === data[i - 1].stage) return '';
    return `<circle cx="${xOf(i).toFixed(1)}" cy="${yOf(d.stage).toFixed(1)}" r="7.5" fill="none" stroke="${CYCLE_COLORS[d.stage] || '#22d3ee'}" stroke-width="1.4" opacity=".35"/>`;
  }).join('');
  const dots = data.map((d, i) => {
    const color = CYCLE_COLORS[d.stage] || '#22d3ee';
    const pctOf = (v, sign) => (v == null ? '--' : `${sign && v > 0 ? '+' : ''}${n2(v)}%`);
    const tip = [
      fmtSeriesDate(d.date), d.stage,
      d.macroStage ? `主周期 ${d.macroStage}` : null,
      `周期分 ${n2(d.score)}`,
      `涨停 ${d.zt == null ? '--' : d.zt} 家`, `跌停 ${d.dt == null ? '--' : d.dt} 家`,
      `连板高度 ${d.maxBoard == null ? '--' : d.maxBoard} 板`,
      `连板晋级 ${pctOf(d.lbRate)}`, `首板晋级 ${pctOf(d.fbRate)}`,
      `昨涨停溢价 ${pctOf(d.premium, true)}`, `炸板率 ${pctOf(d.zbRate)}`,
      d.down == null ? null : `下跌 ${d.down} 家（${d.downRatio}%）`,
      d.bigLossRate == null ? null : `大面率 ${n2(d.bigLossRate)}%`,
      d.volumeRatio == null ? null : `量比 ${n2(d.volumeRatio)}`
    ].filter(Boolean).join(' · ');
    return `<circle cx="${xOf(i).toFixed(1)}" cy="${yOf(d.stage).toFixed(1)}" r="4.2" fill="#060a12" stroke="${color}" stroke-width="2.4"><title>${esc(tip)}</title></circle>`;
  }).join('');

  const step = Math.ceil(data.length / 8);
  const xlabels = data.map((d, i) => (i % step === 0 || i === data.length - 1)
    ? `<text x="${xOf(i).toFixed(1)}" y="${xLabelY}" fill="#7b8da4" font-size="11.5" text-anchor="middle">${fmtSeriesDate(d.date)}</text>`
    : '').join('');
  const lastX = xOf(data.length - 1);

  return `<div class="sent-trend">
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="近一个月情绪周期走势、周期分与成交量">
      <defs><linearGradient id="sentScoreGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#22d3ee" stop-opacity=".28"/><stop offset="1" stop-color="#22d3ee" stop-opacity="0"/>
      </linearGradient></defs>
      ${macroSegs.join('')}
      ${lanes}
      <text x="${L}" y="${stageT - 4}" fill="#7b8da4" font-size="11">阶段轨迹（六子阶段）</text>
      ${stageGrid}${segs}${rings}${dots}
      <line x1="${lastX.toFixed(1)}" y1="${stageT}" x2="${lastX.toFixed(1)}" y2="${volumeB}" stroke="${lastColor}" stroke-width="1" stroke-dasharray="4 5" opacity=".35"/>
      <text x="${lastX.toFixed(1)}" y="${stageT - 4}" fill="${lastColor}" font-size="11.5" text-anchor="end">当前 ${esc(last.stage)}</text>
      <text x="${L}" y="${scoreT - 6}" fill="#7b8da4" font-size="11">周期分（0~100 温度）</text>
      <rect x="${L}" y="${scoreT}" width="${iw}" height="${sh}" fill="rgba(34,211,238,.025)"/>
      ${scoreGrid}
      <path d="${scoreArea}" fill="url(#sentScoreGrad)"/>
      <path d="${scoreLine}" fill="none" stroke="#22d3ee" stroke-width="1.8" opacity=".85"/>
      ${scoreDots}
      <text x="${(lastX + 8).toFixed(1)}" y="${(yScore(last.score) + 4).toFixed(1)}" fill="#22d3ee" font-size="11.5">${n2(last.score)}</text>
      <text x="${L}" y="${volumeT - 6}" fill="#7b8da4" font-size="11">成交量（量比 · 前 5 日均量=1）</text>
      ${volGrid}${volBars}
      ${xlabels}
    </svg>
  </div>`;
}

const STAGE_KEYS = ['zt', 'dt', 'maxBoard', 'lbRate', 'fbRate', 'premium', 'zbRate', 'downRatio', 'bigLossRate'];

function stageMatrix(rules, active) {
  if (!rules) return '';
  const rows = STAGE_KEYS.map((key) => {
    const cells = CYCLE_STAGES.map((st) => {
      const r = ((rules[st] && rules[st].rules) || []).find((x) => x.key === key);
      return `<td class="${st === active ? 'on' : ''}">${r ? esc(r.text) : '—'}</td>`;
    }).join('');
    const label = CYCLE_STAGES.map((st) => ((rules[st] && rules[st].rules) || []).find((x) => x.key === key))
      .find(Boolean)?.label || key;
    return `<tr><th>${esc(label)}</th>${cells}</tr>`;
  }).join('');
  return `<div class="stage-matrix-wrap"><table class="stage-matrix">
    <thead><tr><th>量化指标</th>${CYCLE_STAGES.map((st) => `<th class="${st === active ? 'on' : ''}">${st}</th>`).join('')}</tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

function stageMatchBars(scores, active) {
  if (!scores) return '';
  return `<div class="stage-match">${CYCLE_STAGES.map((st) => {
    const v = Math.max(0, Math.min(100, Number(scores[st]) || 0));
    return `<div class="sm-item ${st === active ? 'on' : ''}">
      <span>${st}</span>
      <div class="sm-bar"><i style="width:${v}%;background:${CYCLE_COLORS[st]}"></i></div>
      <b>${v.toFixed(0)}</b>
    </div>`;
  }).join('')}</div>`;
}

function stageEvidenceTable(rows) {
  if (!rows || !rows.length) return '';
  return `<div class="ev-table">
    <div class="ev-head"><span>指标</span><span>当前值</span><span>阶段阈值</span><span>匹配</span></div>
    ${rows.map((r) => `<div class="ev-row ${r.hit ? 'hit' : ''}">
      <span>${esc(r.label)}</span><b>${esc(r.value)}</b><span>${esc(r.rule)}</span>
      <i class="${r.hit ? 'ok' : 'no'}">${r.match == null ? '--' : `${r.match}%`}</i>
    </div>`).join('')}
  </div>`;
}

function mainThemeCard(th) {
  const items = (th && th.mainThemes) || [];
  if (!items.length) return '';
  return `<div class="card theme-top-card">
    <div class="card-h">
      <div><div class="card-t">当前主流板块 · Top3 <span class="tag">MAIN THEME</span></div>
        <div class="card-s">按今日涨停池聚类：涨停家数 + 最高连板加权；同一科技链已归并（如国产算力）。当前主线 <b>${esc(items[0].name)}</b></div></div>
      <div class="sent-score"><small>主线</small><b>${esc(items[0].name)}</b></div>
    </div>
    <div class="theme-top-grid">
      ${items.map((t, i) => `<div class="theme-top-item clickable ${i === 0 ? 'top' : ''}" data-theme="${esc(t.name)}" title="点击查看 ${esc(t.name)} 板块涨停个股">
        <div class="tt-rank">${i + 1}</div>
        <div class="tt-main">
          <div class="tt-name">${esc(t.name)}</div>
          <div class="tt-sub">${esc((t.industries || []).slice(0, 5).join(' / '))}</div>
          <div class="tt-meta">涨停 <b>${t.count}</b> 家 · 最高 <b>${t.maxBoards}</b> 板 · 龙头 <b>${esc(t.leader || '--')}</b>${t.leaderBoards ? `（${t.leaderBoards}板）` : ''}</div>
          ${(t.stocks || []).length ? `<div class="tt-stocks">${t.stocks.slice(0, 6).map((s) => `${esc(s.name)}${s.boards > 1 ? `(${s.boards}板)` : ''}`).join(' / ')}${(t.stocks || []).length > 6 ? ' …' : ''}</div>` : ''}
        </div>
        <div class="tt-score"><b>${t.strength}</b><small>强度</small></div>
      </div>`).join('')}
    </div>
  </div>`;
}

function sentimentView() {
  const s = S.sentiment;
  if (!s) return `${banner()}<div class="card"><div class="empty">情绪周期数据采集中，稍后自动刷新…</div></div>`;
  const p = s.panel || {};
  const op = s.operation || {};
  const nb = s.node || {};
  const macro = s.macro || {};
  const th4 = s.thermometer4 || {};
  const rules = s.stageRules || null;
  const scores = s.stageScores || null;
  const mb = p.marketBreadth || null;
  const tone = s.stage === '高潮' || s.stage === '主升' ? 'rd' : s.stage === '退潮' || s.stage === '冰点' ? 'gn' : 'am';
  const emotionFactors = (s.emotionFactors || []).map((f) => ({ ...f, value: String(f.value) }));
  const riskFactors = (s.riskFactors || []).map((f) => ({ ...f, score: f.risk == null ? null : 100 - f.risk }));
  return `
  ${banner()}
  <div class="card op-card ${tone}">
    <div class="card-h">
      <div>
        <div class="card-t">今日操作指导 <span class="tag">ACTION GUIDE</span></div>
        <div class="card-s">${esc(s.date || '')} · ${esc(macro.stage || s.stage)} / ${esc(s.stage)} · ${esc(s.trend)}${op.note ? ` · ${esc(op.note)}` : ''}${s.stageGate ? ` · 判定修正：${esc(s.stageGate)}` : ''}</div>
      </div>
      <div class="op-action">${esc(op.action || '--')}</div>
    </div>
    <div class="op-grid">
      <div><small>是否买入</small><b>${esc(op.buy || '--')}</b></div>
      <div><small>是否卖出</small><b>${esc(op.sell || '--')}</b></div>
      <div><small>建议仓位</small><b class="hl">${esc(op.position || s.advice || '--')}</b></div>
      <div><small>持仓状态</small><b>${esc(op.holding || '--')}</b></div>
    </div>
    ${op.plan ? `<div class="pos-ladder">
      ${(op.plan.tiers || []).map((t, i) => `${i ? '<em>→</em>' : ''}<span class="pos-step ${i === op.plan.activeIndex ? 'on' : ''} ${i < op.plan.activeIndex ? 'done' : ''}"><b>${esc(t.label)}</b><i>${esc(t.range)}</i></span>`).join('')}
    </div>
    <div class="heavy-note ${op.plan.tier === 'heavy' ? 'ok' : ''}">
      <span>仓位节点：<b>${esc(op.plan.status)}</b>（${esc(op.plan.range)} · ${esc(op.plan.holding)}）</span>
      <span>${esc(op.plan.note || '')}</span>
      <span class="conds">重仓条件 ${op.plan.met}/${op.plan.total}：${(op.plan.conds || []).map((c) => `<i class="${c.ok ? 'ok' : 'no'}">${c.ok ? '✓' : '○'} ${esc(c.label)}</i>`).join('')}</span>
    </div>` : ''}
    <div class="op-foot">
      <span>买入确认：${esc(op.confirm || '--')}</span>
      <span>失效条件：${esc(op.invalid || '--')}</span>
    </div>
  </div>

  <div class="card macro-card ${macro.tone || tone}">
    <div class="card-h">
      <div>
        <div class="card-t">四阶段主周期 · ${esc(macro.stage || '--')} <span class="tag">${esc(macro.phase || '--')}</span></div>
        <div class="card-s">${esc(macro.desc || '')}</div>
      </div>
      <div class="macro-temp"><small>情绪温度计</small><b class="num">${th4.score == null ? '--' : n2(th4.score)}</b></div>
    </div>
    <div class="thermo4-grid">
      ${(th4.items || []).map((x) => `<div class="thermo4-item">
        <div class="t4-h"><span>${esc(x.label)}</span><b>${esc(x.value)}</b></div>
        <div class="t4-bar"><i style="width:${clamp100(x.score || 0)}%"></i></div>
        <div class="t4-note">${esc(x.note || '')}</div>
      </div>`).join('')}
    </div>
    <div class="op-foot" style="padding-top:0">
      <span>操作：${esc(macro.action || '--')}</span>
      <span>确认：${(macro.confirm || []).map(esc).join('；')}</span>
      <span>风险：${(macro.risk || []).map(esc).join('；')}</span>
    </div>
  </div>

  ${mainThemeCard(S.dragonTheme)}

  <div class="card mt">
    <div class="card-h">
      <div><div class="card-t">情绪周期走势 · 近一个月 <span class="tag">PHASE TREND</span></div>
        <div class="card-s">X 轴 = 交易日 · Y 轴 = 六阶段（冰点 → 试错 → 主升 → 高潮 → 分歧 → 退潮）· 共 ${(S.sentimentSeries || []).length} 个交易日 · 已纳入全市场涨跌家数</div></div>
      <div class="sent-score"><small>当前阶段</small><b>${esc(s.stage)}</b></div>
    </div>
    ${sentimentTrendChart(S.sentimentSeries)}
  </div>

  <div class="card mt">
    <div class="card-h">
      <div><div class="card-t">情绪周期六阶段 · 量化定义 <span class="tag">STAGE RULES</span></div>
        <div class="card-s">六子阶段 → 四主周期：冰点→冰点期；试错/主升→发酵期；高潮→高潮期；分歧/退潮→退潮期。区间内满分、越界线性衰减；蓝列为当前阶段。硬规则：下跌占比 ≥70% 且涨停 &lt;120 → 冰点；≥60% → 最多退潮；跌停 ≥50 且涨停 &lt;55 → 冰点。</div></div>
    </div>
    ${stageMatrix(rules, s.stage)}
  </div>

  <div class="card mt">
    <div class="card-h">
      <div><div class="card-t">连板情绪周期 · 六维 <span class="tag">SIX DIMENSIONS</span></div>
        <div class="card-s">盘面数据 · ${esc(s.date || '')} · 六维权重 ${s.weights || 100}%</div></div>
      <div class="sent-score"><small>周期分</small><b class="num">${n2(s.score)}</b></div>
    </div>
    <div class="panel-strip">
      <div><small>总涨停（家）</small><b class="num">${p.zt == null ? '--' : p.zt}</b><span>昨日 ${p.prevZt == null ? '--' : p.prevZt}</span></div>
      <div><small>最高连板（板）</small><b class="num up">${p.maxBoard || 0}</b><span>${esc((p.leader && p.leader.name) || '--')}</span></div>
      <div><small>炸板率</small><b class="num">${p.zbRate == null ? '--' : `${p.zbRate}%`}</b><span>炸板 ${p.zbCount == null ? '--' : p.zbCount} 家</span></div>
      <div><small>昨涨停溢价</small><b class="num ${p.premium > 0 ? 'up' : 'down'}">${p.premium == null ? '--' : `${p.premium > 0 ? '+' : ''}${p.premium}%`}</b><span>跌停 ${p.dt == null ? '--' : p.dt} 家</span></div>
    </div>
    <div class="sub-strip">
      <span>连板家数 <b class="num">${p.consecutive == null ? '--' : p.consecutive}</b> 家</span>
      <span>断板 <b class="num">${p.broken == null ? '--' : p.broken}</b> 家</span>
      <span>首板 <b class="num">${p.firstBoard == null ? '--' : p.firstBoard}</b> 家</span>
      <span>涨停股均换手 <b class="num">${p.turnoverAvg == null ? '--' : `${p.turnoverAvg}%`}</b></span>
      ${mb ? `<span>上涨 <b class="num up">${mb.up}</b> 家</span><span>下跌 <b class="num down">${mb.down}</b> 家（${mb.downRatio}%）</span>` : ''}
      <span class="adv">建议仓位 <b>${esc(s.advice)}</b></span>
    </div>
    <div class="six-grid">
      ${(s.dims || []).map((d) => `<div class="dim-card">
        <div class="dim-h"><span>${esc(d.label)}</span><small>${d.weight}%</small></div>
        <div class="dim-v">${esc(DIM_VALUE(s, d.key))}</div>
        <div class="dim-f">分数 ${d.score == null ? '--' : d.score} · ${esc(d.strength)}</div>
        <div class="dim-bar"><i style="width:${d.score == null ? 0 : clamp100(d.score)}%"></i></div>
      </div>`).join('')}
    </div>
  </div>

  <div class="grid g2 mt">
    ${radarChart({ title: '情绪因子', subtitle: '周期分', factors: emotionFactors, total: s.score, color: '#ff5a5f', glow: s.score >= 70 })}
    ${radarChart({ title: '风险因子', subtitle: (s.risk && s.risk.label) || '待评估', factors: riskFactors, total: s.risk && s.risk.score != null ? s.risk.score : null, color: '#20d39a', glow: s.risk && s.risk.score < 35 })}
  </div>

  <div class="card mt">
    <div class="card-h">
      <div><div class="card-t">情绪状态与节点判断 <span class="tag">SENTIMENT &amp; NODE</span></div>
        <div class="card-s">阶段 ${Math.max(1, (s.stages || []).findIndex((x) => x.active) + 1)} / ${(s.stages || []).length}</div></div>
      <div class="node-score"><small>情绪指数</small><b class="num">${n2(s.index)}</b><span>/10</span></div>
    </div>
    <div class="node-stage">
      <div class="ns-main">
        <div class="ns-title"><i class="dot"></i>${esc(s.stage)}</div>
        <div class="ns-desc">空间高度 ${p.maxBoard || 0} 板 · 昨涨停溢价 ${p.premium == null ? '--' : `${p.premium > 0 ? '+' : ''}${p.premium}%`} · 连板晋级 ${p.lbRate == null ? '--' : `${p.lbRate}%`}</div>
        <div class="ns-bar"><i style="width:${clamp100(s.score)}%"></i></div>
      </div>
    </div>
    <div class="caliber">口径：判定基于历史数据 + 游资/机构经验规则，是概率性先验，不是结论；连续冰点、政策/黑天鹅等极端行情会失效，最终以盘面（量能、高低切）为准。</div>

    <div class="node-box ${nb.tone === 'rd' ? 'hot' : ''}">
      <div class="nb-head"><b>当前节点 · ${esc(nb.name || '--')}</b>
        <span class="tag ${esc(nb.tone || '')}">${esc(nb.status || '--')}</span>
        <span class="nb-note">${esc(s.stage)}</span></div>
      <div class="nb-body">${esc(nb.desc || '')}</div>
      ${(nb.confirm || []).length ? `<div class="nb-ev">确认信号：${nb.confirm.map(esc).join('；')}</div>` : ''}
      <div class="nb-risk">失效/风险：${(nb.risk || []).map(esc).join('；') || '--'}</div>
    </div>

    <div class="node-box ${s.rotation && s.rotation.active ? 'hot' : ''}">
      <div class="nb-head"><b>${esc((s.rotation && s.rotation.title) || '高低切')}</b>
        <span class="tag ${s.rotation && s.rotation.active ? 'rd' : ''}">${s.rotation && s.rotation.active ? '事件驱动' : '未触发'}</span>
        <span class="nb-note">置信 ${s.rotation && s.rotation.active ? 70 : 40}</span></div>
      <div class="nb-body">${esc((s.rotation && s.rotation.desc) || '')}</div>
      ${(s.rotation && s.rotation.evidence || []).length ? `<div class="nb-ev">依据：${(s.rotation.evidence || []).map(esc).join('；')}</div>` : ''}
      <div class="nb-risk">风险：${esc((s.rotation && s.rotation.risk) || '--')}</div>
    </div>

    <div class="stg-tabs">
      ${(s.stages || []).map((x) => `<button class="stg ${x.active ? 'on' : ''}" title="${esc(x.desc)}">${esc(x.key)}</button>`).join('')}
    </div>

    <div class="ev-title">阶段匹配度（规则得分）</div>
    ${stageMatchBars(scores, s.stage)}
    <div class="ev-title">本次判定依据${s.stageGate ? ` · ${esc(s.stageGate)}` : ''}</div>
    ${stageEvidenceTable(s.stageEvidence)}

    <div class="hist-head"><span>历史判定 · 按交易日记录</span><small>共 ${(s.history || []).length} 个交易日 · 当前分位 p${s.percentile == null ? '--' : Math.round(s.percentile)}</small></div>
    <div class="hist-list">
      ${(s.history || []).slice().reverse().map((h) => `<div class="hist-row">
        <span class="hist-date">${esc(String(h.date || '').slice(4).replace(/(\d{2})(\d{2})/, '$1-$2'))}</span>
        <span class="hist-stage ${h.stage === '高潮' ? 'rd' : h.stage === '退潮' || h.stage === '冰点' ? 'gn' : 'am'}">${esc(h.stage)}</span>
        <div class="hist-bar"><i style="width:${clamp100(h.score)}%"></i></div>
        <b class="num">${n2(h.score)}</b>
        <span class="hist-p">p${h.percentile == null ? '--' : Math.round(h.percentile)}</span>
      </div>`).join('') || '<div class="empty">暂无历史判定，随每日刷新累积</div>'}
    </div>
    <div class="next-line">下一节点倾向：<b>${esc(nb.next || (s.next && s.next.label) || '--')}</b>（非概率，需盘中验证）<span>${esc((s.next && s.next.reason) || '')}</span></div>
  </div>`;
}

function dragonRow(x, rank) {
  const date = (d) => (d ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : '--');
  return `<div class="sig clickable dg-row" data-stock="${esc(x.code)}" data-name="${esc(x.name)}">
    <div class="dg-rank ${rank <= 3 ? 'top' : ''}">${rank}</div>
    <div class="dg-boards">${x.maxBoards}<small>板</small></div>
    <div class="sig-main">
      <div class="sig-title">${esc(x.name)} <span style="color:var(--dim);font-size:12.5px">${esc(String(x.code).toUpperCase())}</span>
        ${x.sector ? `<span class="tag">${esc(x.sector)}</span>` : ''}
        ${x.doubled ? `<span class="tag rd">近2月翻倍 ${(1 + (x.gain || 0)).toFixed(2)}x</span>` : `<span class="tag rd">近2月最高 ${x.maxBoards} 连板</span>`}
      </div>
      <div class="sig-reason">峰值 ${date(x.peakDate)} · ${x.lastBoardDate ? `最近涨停 ${date(x.lastBoardDate)}（距今 ${x.daysSince} 个交易日）· 最近一次 ${x.lastBoards} 板` : '近期涨停池无涨停（按近 2 月翻倍入选）'}</div>
    </div>
    <div class="dg-go">${icon('chevron-right')}<span>查看K线</span></div>
  </div>`;
}

function themeBoard() {
  const th = S.dragonTheme;
  if (!th) return '';
  const date = (d) => (d ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : '--');
  const ld = th.leader;
  const ldSectorCount = (th.themes || []).find((t) => t.sector === (ld && ld.sector)) || null;
  return `
  <div class="card theme-leader">
    <div class="card-h">
      <div><div class="card-t">👑 总龙头 <span class="tag rd">置顶</span></div>
        <div class="card-s">最新涨停池连板最高（并列取首次封板最早）· 每日 9:00 更新</div></div>
      <span class="chip warn"><i class="dot"></i>空间龙头</span>
    </div>
    ${ld ? `<div class="theme-leader-body clickable" data-stock="${esc(ld.code)}" data-name="${esc(ld.name)}">
      <div class="tl-name">${esc(ld.name)} <span class="tl-code">${esc(String(ld.code).toUpperCase())}</span></div>
      <div class="tl-tags">
        <span class="tag rd">${ld.boards} 连板</span>
        ${ld.sector ? `<span class="tag">${esc(ld.sector)}</span>` : ''}
        ${ld.changePct ? `<span class="num ${cls(ld.changePct)}">${pctTxt(ld.changePct)}</span>` : ''}
        ${ldSectorCount ? `<span class="tag cy">所在题材涨停 ${ldSectorCount.count} 家</span>` : ''}
      </div>
    </div>` : '<div class="empty">暂无总龙头数据</div>'}
  </div>
  <div class="card">
    <div class="card-h">
      <div><div class="card-t">主流题材分析 <span class="tag">TOP 3</span></div>
        <div class="card-s">题材强度 = 涨停家数 + 最高连板 × 2 · 数据截至 ${date(th.date)} · 每日 9:00 更新</div></div>
    </div>
    <div class="theme-list">
      ${(th.themes || []).slice(0, 3).map((t, i) => `
      <div class="theme-row">
        <span class="theme-rank ${i < 3 ? 'top' : ''}">${i + 1}</span>
        <div class="theme-main">
          <div class="theme-name">${esc(t.sector)}</div>
          <div class="card-s">涨停 ${t.count} 家 · 最高 ${t.maxBoards} 板${t.leader ? ` · 代表 ${esc(t.leader)}` : ''}</div>
        </div>
        <div class="theme-meta"><span class="tag rd">强度 ${t.strength}</span></div>
      </div>`).join('') || '<div class="empty">暂无题材数据</div>'}
    </div>
  </div>`;
}

function dragonView() {
  const pool = S.dragonPool;
  if (!pool) return `${banner()}<div class="card"><div class="empty">龙头池数据采集中，稍后自动刷新…</div></div>`;
  const m = pool.meta || {};
  const items = pool.items || [];
  const date = (d) => (d ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : '--');
  return `
  ${banner()}
  <div class="banner">👑 龙头池规则：<b>入选</b> = 近 2 个月（约 ${m.windowDays || 44} 个交易日）内出现过 <b>${m.minBoards || 4} 板及以上连板</b>，或 <b>近 2 个月股价翻倍（涨幅 ≥100%）</b>；仅沪深主板、排除 ST。入围后不会因近期回调或未再涨停而移出（供弱转强等战法跟踪）。点击标的可查看 K 线。</div>
  ${themeBoard()}
  <div class="card">
    <div class="card-h">
      <div><div class="card-t">龙头池 <span class="tag rd">${items.length}</span></div>
        <div class="card-s">数据截至 ${date(m.latestDate)} · 按最高连板数排序 · 每 10 分钟随数据链路更新</div></div>
      <span class="chip ${items.length ? 'warn' : 'ok'}"><i class="dot"></i>${items.length ? '有龙头' : '暂无'}</span>
    </div>
    <div class="list">${items.map((x, i) => dragonRow(x, i + 1)).join('') || '<div class="empty">暂无满足条件的龙头标的</div>'}</div>
  </div>`;
}

function capitalView() {
  const m = S.market || {};
  const sum = (S.news && S.news.summary) || {};
  const sectors = S.sectors || [];
  const up = sectors.filter((s) => s.changePct > 0);
  const down = sectors.filter((s) => s.changePct < 0).sort((a, b) => a.changePct - b.changePct);
  const liqNews = ((S.news && S.news.items) || []).filter((n) => n.liquidity).slice(0, 8);
  const pos = (sum.topPositiveSectors || []);
  const neg = (sum.topNegativeSectors || []);
  const maxAbs = Math.max(1, ...pos.concat(neg).map((x) => Math.abs(x.score)));

  return `
  ${banner()}
  <div class="grid g3">
    <div class="card" style="padding:16px"><div class="card-s">两市成交额</div>
      <div style="font-size:24px;font-weight:700;margin:7px 0 4px" class="num">${cny(m.amount || 0)}</div>
      <div class="card-s">上证 + 深证实时成交额</div></div>
    <div class="card" style="padding:16px"><div class="card-s">板块涨跌家数</div>
      <div style="font-size:24px;font-weight:700;margin:7px 0 4px" class="num"><span class="up">${up.length}</span> <span style="color:#55657c;font-size:14px">/</span> <span class="down">${down.length}</span></div>
      <div class="card-s">共 ${sectors.length} 个行业板块</div></div>
    <div class="card" style="padding:16px"><div class="card-s">资金面判断</div>
      <div style="font-size:22px;font-weight:700;margin:7px 0 4px">${esc((sum.liquidity && sum.liquidity.label) || '中性')}</div>
      <div class="card-s">来自政策与货币相关资讯关键词推演</div></div>
  </div>
  <div class="grid g2 mt">
    <div class="card"><div class="card-h"><div><div class="card-t">板块涨幅榜</div><div class="card-s">实时行业平均涨跌幅</div></div></div>
      <div class="list">${sectors.slice(0, 10).map(sectorBar).join('') || '<div class="empty">暂无数据</div>'}</div></div>
    <div class="card"><div class="card-h"><div><div class="card-t">板块跌幅榜</div><div class="card-s">注意事件冲击与资金流出</div></div></div>
      <div class="list">${down.slice(0, 10).map(sectorBar).join('') || '<div class="empty">暂无数据</div>'}</div></div>
  </div>
  <div class="grid g2 mt">
    <div class="card"><div class="card-h"><div><div class="card-t">资金面资讯信号</div><div class="card-s">降准 / 降息 / 逆回购 / 缩表等关键词命中</div></div>
      <span class="tag am">${liqNews.length} 条</span></div>
      <div class="list">${liqNews.map((n) => `<div class="row">
        <span class="tag ${n.liquidity.dir === 'easy' ? 'rd' : 'gn'}">${esc(n.liquidity.label)}</span>
        <div style="flex:1;min-width:0"><div class="row-name" style="font-weight:500">${esc(n.title)}</div>
          <div class="row-sub">${esc(n.source)} · ${esc((n.time || '').slice(5, 16))}</div></div>
      </div>`).join('') || '<div class="empty">本轮未捕捉到明确的资金面信号</div>'}</div></div>
    <div class="card"><div class="card-h"><div><div class="card-t">板块利好 / 利空推演</div><div class="card-s">按资讯情绪 × 可信度加权</div></div></div>
      <div class="list">
        ${pos.map((x) => `<div class="bar-row"><span>${esc(x.sector)}</span>
          <div class="bar-track"><div class="bar-fill" style="width:${Math.max(6, Math.abs(x.score) / maxAbs * 100)}%"></div></div>
          <span class="up num" style="text-align:right">+${x.score}</span></div>`).join('')}
        ${pos.length && neg.length ? '<div style="height:6px"></div>' : ''}
        ${neg.map((x) => `<div class="bar-row"><span>${esc(x.sector)}</span>
          <div class="bar-track"><div class="bar-fill dn" style="width:${Math.max(6, Math.abs(x.score) / maxAbs * 100)}%"></div></div>
          <span class="down num" style="text-align:right">${x.score}</span></div>`).join('')}
        ${!pos.length && !neg.length ? '<div class="empty">等待资讯积累</div>' : ''}
      </div></div>
  </div>`;
}

function pipelineView() {
  const meta = S.meta || {};
  const pipeline = meta.pipeline || { stages: [] };
  const stages = pipeline.stages || [];
  const sources = meta.sources || [];
  return `
  ${banner()}
  <div class="card">
    <div class="card-h"><div><div class="card-t">数据链路状态</div><div class="card-s">采集 → 清洗 → 分析 → 存储 → 展示 · 全链路自动执行</div></div>
      <span class="chip ${meta.offline ? 'warn' : 'ok'}"><i class="dot"></i>每 ${Math.round((meta.intervalMs || 600000) / 60000)} 分钟</span></div>
    <div class="flow">
      ${stages.map((st) => `<div class="stage">
        <b><i class="st-dot ${st.status === 'ok' ? '' : st.status === 'skip' ? 'skip' : 'err'}"></i>${esc(st.name)}</b>
        <small>${st.status === 'ok' ? `${st.count != null ? st.count + ' 条 · ' : ''}${st.ms || 0}ms` : st.status === 'skip' ? '本轮跳过' : esc(st.error || '失败')}</small>
      </div>`).join('') || '<div class="empty">等待首轮采集</div>'}
    </div>
    <div class="grid g3" style="padding:0 18px 18px">
      <div class="kv-item"><small>已执行轮次</small><b class="num">${pipeline.cycles || 0}</b></div>
      <div class="kv-item"><small>链路耗时</small><b class="num">${pipeline.durationMs || 0} ms</b></div>
      <div class="kv-item"><small>最近成功</small><b>${esc(hhmm(meta.updatedAt))}</b></div>
    </div>
  </div>
  <div class="card mt">
    <div class="card-h"><div><div class="card-t">数据源健康度</div><div class="card-s">失败自动降级，保留上一份有效数据</div></div></div>
    <table class="src-table"><thead><tr><th>数据源</th><th>用途</th><th>状态</th><th>延迟</th><th>最近成功</th></tr></thead><tbody>
      ${sources.map((s) => `<tr>
        <td>${esc(s.name)}</td>
        <td style="color:#6d809b">${sourcePurpose(s.key)}</td>
        <td>${s.ok ? '<span class="chip ok" style="padding:2px 7px"><i class="dot"></i>正常</span>' : `<span class="chip err" style="padding:2px 7px"><i class="dot"></i>异常</span>`}</td>
        <td class="num">${s.latencyMs != null ? s.latencyMs + 'ms' : '--'}</td>
        <td>${esc(hhmm(s.lastOkAt))}</td>
      </tr>`).join('') || '<tr><td colspan="5" class="empty">暂无数据</td></tr>'}
    </tbody></table>
  </div>
  <div class="grid g2 mt">
    <div class="card"><div class="card-h"><div><div class="card-t">刷新策略</div></div></div><div class="list">
      <div class="row"><span class="tag cy">定时</span><div style="flex:1">每 10 分钟自动全量刷新行情、板块、资讯与战法扫描</div></div>
      <div class="row"><span class="tag">启动</span><div style="flex:1">服务启动即执行首轮采集，前端 30 秒轮询元数据，数据更新后自动重绘</div></div>
      <div class="row"><span class="tag am">降级</span><div style="flex:1">单个源失败不影响整体，自动沿用上轮数据；全部失败时展示最近成功快照</div></div>
      <div class="row"><span class="tag vi">缓存</span><div style="flex:1">状态写入临时目录快照，服务重启后优先恢复，不依赖外部数据库</div></div>
    </div></div>
    <div class="card"><div class="card-h"><div><div class="card-t">分析模型说明</div></div></div><div class="list">
      <div class="row"><span class="tag">分级</span><div style="flex:1">A 官方渠道/政策主体、B 主流财经媒体、C 综合资讯，加权参与情绪计算</div></div>
      <div class="row"><span class="tag">情绪</span><div style="flex:1">当前为关键词加权规则模型，输出利好/利空方向与强度，可平滑替换为大模型推理</div></div>
      <div class="row"><span class="tag">归因</span><div style="flex:1">按板块词典映射受影响行业，并按情绪方向聚合为板块利好/利空榜</div></div>
      <div class="row"><span class="tag">资金</span><div style="flex:1">识别降准降息、逆回购、缩表收紧等信号，结合成交额判断资金面松紧</div></div>
    </div></div>
  </div>`;
}

/* ---------------- 模拟交易板块（条件止损 · 浮盈移动止盈） ---------------- */
const EXIT_TAG = { break: 'gn', boardBreak: 'gn', stop: 'gn', trailStop: 'am', time: 'vi', nextOpen: 'am', nextRed: 'cy', nextLow: 'vi' };

// 战绩时间范围（默认近一月）
const TRADE_RANGES = [['1w', '近一周'], ['1m', '近一月'], ['1y', '近一年'], ['all', '全部']];
const TRADE_RANGE_DAYS = { '1w': 7, '1m': 30, '1y': 365 };

// 按筛选后的交易集合重算战绩（与后端 summarize 同口径）
function tradeStats(closed, open) {
  const win = closed.filter((x) => x.pnl > 0);
  const loss = closed.filter((x) => x.pnl <= 0);
  const grossWin = win.reduce((s, x) => s + x.pnl, 0);
  const grossLoss = Math.abs(loss.reduce((s, x) => s + x.pnl, 0));
  const total = closed.reduce((s, x) => s + x.pnl, 0);
  const exitDist = {};
  for (const x of closed) exitDist[x.exit] = (exitDist[x.exit] || 0) + 1;
  const avg = (arr, f) => (arr.length ? arr.reduce((s, x) => s + f(x), 0) / arr.length : 0);
  return {
    count: closed.length + open.length,
    closed: closed.length,
    open: open.length,
    win: win.length,
    loss: loss.length,
    winRate: closed.length ? +((win.length / closed.length) * 100).toFixed(1) : null,
    avgWinPct: +avg(win, (x) => x.pnlPct).toFixed(2),
    avgLossPct: +avg(loss, (x) => x.pnlPct).toFixed(2),
    totalPnl: +total.toFixed(2),
    profitFactor: grossLoss ? +(grossWin / grossLoss).toFixed(2) : (grossWin ? null : 0),
    expectancy: closed.length ? +(total / closed.length).toFixed(2) : 0,
    avgHoldDays: +avg(closed, (x) => x.holdDays).toFixed(1),
    openPnl: +open.reduce((s, x) => s + x.pnl, 0).toFixed(2),
    exitDist
  };
}

const TREV_PERIODS = [['day', '每日复盘'], ['week', '每周复盘'], ['month', '每月复盘']];

// 模拟交易周期复盘：与实盘「周期复盘」同款结构，数据来自各战法模拟账户的真实成交
function tradeReviewView(stratList, stratId) {
  const period = S.trevPeriod || 'week';
  const head = `<div class="live-tabs">
    ${TREV_PERIODS.map(([k, l]) => `<button class="f-chip ${period === k ? 'on' : ''}" data-trev-period="${k}">${l}</button>`).join('')}
    <input class="live-date" type="date" value="${esc(S.trevDate || todayStr())}" data-trev-date="1">
    <select class="trade-sel" data-trev-strategy>
      <option value="all"${stratId === 'all' ? ' selected' : ''}>全部战法</option>
      ${stratList.map((s) => `<option value="${esc(s.id)}"${stratId === s.id ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}
    </select>
    <button class="btn sm" data-trev-reload="1">${icon('refresh-cw')}重新生成</button>
  </div>`;
  const r = S.trev;
  if (!r) return `<div class="card mt"><div class="empty">${S.trevLoading ? '正在生成复盘报告…' : '正在读取模拟账户成交…'}</div></div>`;
  const st = r.stats || {};
  const exitText = r.exitText || {};
  const stat = (label, value, tone) => `<div class="live-stat"><small>${label}</small><b class="num ${tone || ''}">${value}</b></div>`;
  const list = (arr, clsName, emptyText) => (arr && arr.length
    ? `<div class="live-list">${arr.map((x) => `<div class="live-item ${clsName}">
        <div class="live-item-t">${esc(x.title)}</div><div class="live-item-d">${esc(x.detail)}</div></div>`).join('')}</div>`
    : `<div class="empty">${emptyText}</div>`);
  return `${head}
  <div class="card mt">
    <div class="card-h"><div><div class="card-t">${esc(r.range.label)} · 复盘结论</div>
      <div class="card-s">共平仓 ${st.closedCount} 笔 · 本期新开 ${st.openedCount} 笔 · 当前持仓 ${st.holdings} 笔 · 数据来自各战法模拟账户真实成交</div></div>
      <span class="chip ${r.score >= 85 ? 'ok' : r.score >= 55 ? 'warn' : 'err'}">${esc(r.grade)} ${r.score} 分</span></div>
    <div class="live-score">
      <div class="live-score-bar"><i class="${r.score >= 85 ? 'ok' : r.score >= 55 ? 'mid' : 'low'}" style="width:${r.score}%"></i></div>
      <div class="live-score-note">纪律评分 ${r.score}/100 · 由止损执行、盈亏比、持有结构、破位滑点、交易频率等规则加权得出</div>
    </div>
    <div class="live-stats">
      ${stat('平仓笔数', st.closedCount)}
      ${stat('胜率', st.winRate == null ? '--' : `${n2(st.winRate)}%`, st.winRate >= 50 ? 'up' : 'down')}
      ${stat('盈亏比（按金额）', st.profitFactor == null ? '∞' : n2(st.profitFactor), st.profitFactor >= 1.3 ? 'up' : 'down')}
      ${stat('每笔期望', `${st.expectancy >= 0 ? '+' : ''}¥${n2(st.expectancy)}`, cls(st.expectancy))}
      ${stat('已实现盈亏', `${st.realized >= 0 ? '+' : ''}¥${n2(st.realized)}`, cls(st.realized))}
      ${stat('平均盈利', pctTxt(st.avgWinPct), cls(st.avgWinPct))}
      ${stat('平均亏损', pctTxt(st.avgLossPct), cls(st.avgLossPct))}
      ${stat('最大盈利', pctTxt(st.maxWin), 'up')}
      ${stat('最大亏损', pctTxt(st.maxLoss), 'down')}
      ${stat('平均持有（盈/亏）', `${n2(st.avgHoldWin)} / ${n2(st.avgHoldLoss)} 天`)}
      ${stat('破位单滑点', st.avgBreakSlip == null ? '--' : `${pctTxt(st.avgBreakSlip)}（${st.breakCount} 笔）`, st.avgBreakSlip != null && st.avgBreakSlip < -3 ? 'down' : '')}
      ${stat('日均平仓', `${n2(st.perDayAvg)} 笔 · ${st.tradeDays} 个工作日`)}
      ${stat('持仓浮盈', `${st.unrealized >= 0 ? '+' : ''}¥${n2(st.unrealized)}`, cls(st.unrealized))}
      ${stat('仓位约束跳过', `${st.skipped} 次`)}
    </div>
  </div>
  <div class="card mt">
    <div class="card-h">
      <div><div class="card-t">AI 深度复盘</div>
        <div class="card-s">大模型只解读本期成交与规则表现，不预测行情、不推荐个股</div></div>
      <button class="btn sm primary" data-trev-ai="1" ${S.trevAiLoading ? 'disabled' : ''}>${S.trevAiLoading ? '生成中…' : '生成 AI 复盘'}</button>
    </div>
    ${S.trevAi
      ? `<div class="live-ai">${mdLite(S.trevAi.text)}</div>
         <div class="live-ai-foot">${esc(S.trevAi.model)} · ${esc(S.trevAi.range ? S.trevAi.range.label : '')} · 生成于 ${esc((S.trevAi.generatedAt || '').slice(11, 16))}</div>`
      : `<div class="empty">${S.trevAiLoading ? '模型正在阅读本期成交明细，约需 10-30 秒…' : '点击右上角按钮，让模型结合本期统计与逐笔成交给出复盘解读'}</div>`}
  </div>
  <div class="grid g2 mt">
    <div class="card">
      <div class="card-h"><div><div class="card-t">做对了什么</div><div class="card-s">可复制的动作，继续保持</div></div>
        <span class="chip ok">${r.right.length} 条</span></div>
      ${list(r.right, 'good', '本期没有识别到明确的正向动作')}
    </div>
    <div class="card">
      <div class="card-h"><div><div class="card-t">做错了什么</div><div class="card-s">按严重程度排序，逐条对照</div></div>
        <span class="chip ${r.wrong.length ? 'err' : 'ok'}">${r.wrong.length} 条</span></div>
      ${list(r.wrong, 'bad', '本期未发现明显问题')}
    </div>
  </div>
  <div class="card mt">
    <div class="card-h"><div><div class="card-t">怎么改进</div><div class="card-s">针对上面的问题给出的具体动作</div></div></div>
    ${list(r.advice, 'fix', '保持当前节奏即可')}
  </div>
  <div class="card mt">
    <div class="card-h"><div><div class="card-t">分战法表现</div><div class="card-s">本期区间内各战法平仓的盈亏结构</div></div></div>
    ${(r.byStrategy && r.byStrategy.length) ? `<table class="src-table"><thead><tr><th>战法</th><th>平仓</th><th>胜率</th><th>合计盈亏</th><th>笔均</th><th>最大单笔亏损</th></tr></thead><tbody>
      ${r.byStrategy.map((g) => `<tr><td><b>${esc(g.name)}</b></td><td class="num">${g.closed}</td>
        <td class="num ${g.winRate >= 50 ? 'up' : 'down'}">${n2(g.winRate)}%</td>
        <td class="num ${cls(g.pnl)}">${g.pnl >= 0 ? '+' : ''}¥${n2(g.pnl)}</td>
        <td class="num ${cls(g.avgPct)}">${pctTxt(g.avgPct)}</td>
        <td class="num down">${pctTxt(g.maxLoss)}</td></tr>`).join('')}
    </tbody></table>` : '<div class="empty">本期没有平仓记录</div>'}
  </div>
  <div class="card mt">
    <div class="card-h"><div><div class="card-t">退出原因分布</div><div class="card-s">卖出条件实际触发的次数</div></div>
      <div>${Object.keys(exitText).filter((k) => r.exitDist && r.exitDist[k]).map((k) => `<span class="tag ${EXIT_TAG[k] || ''}" style="margin-right:6px">${esc(exitText[k])} ${r.exitDist[k]}</span>`).join('') || '<span class="tag">--</span>'}</div></div>
  </div>
  <div class="card mt">
    <div class="card-h"><div><div class="card-t">本期平仓明细</div><div class="card-s">复盘数据来源，逐笔可核对（点击行查看 K 线买卖点）</div></div></div>
    ${r.closed.length ? `<div class="live-table-wrap"><table class="st-table live-table">
      <thead><tr><th>标的</th><th>战法</th><th>买入日</th><th>买入价</th><th>卖出日</th><th>卖出价</th><th>股数</th><th>盈亏</th><th>收益率</th><th>持有</th><th>退出原因</th></tr></thead>
      <tbody>${r.closed.map((x) => `<tr class="clickable" data-stock="${esc(x.code)}" data-name="${esc(x.name)}" data-big-date="${esc(x.bigDate || '')}" data-strategy="${esc(x.strategyName || '')}" data-trade-marks="1">
        <td class="live-td-name"><div class="live-nm">${esc(x.name || x.code)}</div><div class="live-cd">${esc(String(x.code).toUpperCase())}</div></td>
        <td>${esc(x.strategyName || '--')}</td>
        <td class="num">${esc(x.buyDate || '--')}</td><td class="num">${n2(x.buyPrice)}</td>
        <td class="num">${esc(x.sellDate || '--')}</td><td class="num">${n2(x.sellPrice)}</td>
        <td class="num">${x.shares}</td>
        <td class="num ${cls(x.pnl)}">${x.pnl >= 0 ? '+' : ''}¥${n2(x.pnl)}</td>
        <td class="num ${cls(x.pnlPct)}">${pctTxt(x.pnlPct)}</td>
        <td class="num">${x.holdDays}d</td>
        <td><span class="tag ${EXIT_TAG[x.exit] || ''}">${esc(exitText[x.exit] || x.exit || '--')}</span></td></tr>`).join('')}</tbody>
    </table></div>` : '<div class="empty">本期没有平仓记录</div>'}
  </div>`;
}

function tradesView() {
  const t = S.trades;
  if (!t || !t.stats) {
    return `${banner()}<div class="card"><div class="empty">模拟交易引擎等待首轮战法扫描完成，交易记录生成后会自动展示…</div></div>`;
  }
  const R = t.rules || {};
  const exitText = t.exitText || {};
  const range = S.tradeRange || 'all';
  const stratId = S.tradeStrategy || 'all';
  const accounts = ((t.accountsByRange || {})[range] || t.accounts || []);
  const allTrades = [...(t.closed || []), ...(t.open || [])];
  const stratList = (t.strategies && t.strategies.length)
    ? t.strategies
    : [...new Map(allTrades.map((x) => [x.strategyId || 'sanyin', x.strategyName || '涨停回调战法'])).entries()]
      .map(([id, name]) => ({ id, name }));
  const tabBar = `<div class="live-tabs" style="margin:12px 0 0">
    <button class="f-chip ${(S.tradeTab || 'detail') === 'detail' ? 'on' : ''}" data-trade-tab="detail">交易明细</button>
    <button class="f-chip ${S.tradeTab === 'review' ? 'on' : ''}" data-trade-tab="review">周期复盘</button>
  </div>`;
  if (S.tradeTab === 'review') return `${banner()}${tabBar}${tradeReviewView(stratList, stratId)}`;
  const pickStrat = (arr) => arr.filter((x) => stratId === 'all' || (x.strategyId || 'sanyin') === stratId);
  const days = TRADE_RANGE_DAYS[range];
  const cutoff = days ? Date.now() - days * 86400000 : null;
  // 账户口径（10 万起始 + 复利 + 信号强度分级仓位）：合并所选战法的持仓与已平仓明细
  const useAcc = accounts.length > 0;
  const accList = useAcc ? (stratId === 'all' ? accounts : accounts.filter((a) => a.id === stratId)) : [];
  const accOpen = accList.flatMap((a) => (a.holdings || []).map((x) => ({ ...x, strategyId: a.id, strategyName: a.name })));
  const accClosedAll = accList.flatMap((a) => (a.trades || []).map((x) => ({ ...x, strategyId: a.id, strategyName: a.name })))
    .sort((a, b) => (a.sellDate < b.sellDate ? 1 : -1));
  const open = useAcc ? accOpen : pickStrat(t.open || []);
  const closedAll = useAcc ? accClosedAll : pickStrat(t.closed || []);
  // 时间范围按「卖出日」过滤已平仓交易；持仓为当前状态，不受范围影响
  const closed = useAcc ? closedAll : (cutoff ? closedAll.filter((x) => x.sellDate && new Date(x.sellDate).getTime() >= cutoff) : closedAll);
  const st = tradeStats(closed, open);
  // 账户汇总：选「全部战法」时各战法独立账户相加（每个账户各自 10 万起始）
  const sumOf = (arr, k) => arr.reduce((s, a) => s + (Number(a[k]) || 0), 0);
  const agg = accList.length ? {
    initial: sumOf(accList, 'initial'),
    equity: sumOf(accList, 'equity'),
    cash: sumOf(accList, 'cash'),
    realizedPnl: sumOf(accList, 'realizedPnl'),
    unrealizedPnl: sumOf(accList, 'unrealizedPnl'),
    closed: sumOf(accList, 'closed'),
    open: sumOf(accList, 'open'),
    win: sumOf(accList, 'win'),
    loss: sumOf(accList, 'loss'),
    maxPos: sumOf(accList, 'maxPos'),
    maxDrawdown: accList.length === 1 ? accList[0].maxDrawdown : null
  } : null;
  const accRet = agg && agg.initial ? +(((agg.equity - agg.initial) / agg.initial) * 100).toFixed(2) : 0;
  const accWr = agg && (agg.win + agg.loss) > 0 ? +((agg.win / (agg.win + agg.loss)) * 100).toFixed(1) : null;
  const rangeLabel = (TRADE_RANGES.find(([k]) => k === range) || [, '近一月'])[1];
  const stratLabel = stratId === 'all' ? '全部战法' : ((stratList.find((s) => s.id === stratId) || {}).name || stratId);
  // 明细表默认只渲染最近 60 条（点「显示更多」逐步追加）：全量 1000+ 行会让每次点击重建 2 万多个节点
  const LIST_STEP = 60;
  const listLimit = Math.max(LIST_STEP, Number(S.tradeListLimit) || LIST_STEP);
  // ===== 表头点击排序（S.tradeSort = { acc / open / closed: { key, dir } }）=====
  const ACC_COLS = {
    name: (a) => a.name, initial: (a) => a.initial, equity: (a) => a.equity, ret: (a) => a.returnPct,
    rpnl: (a) => a.realizedPnl, upnl: (a) => a.unrealizedPnl, wr: (a) => a.winRate,
    closed: (a) => a.closed, open: (a) => a.open, dd: (a) => a.maxDrawdown,
    skip: (a) => (a.skipped ? (a.skipped.full || 0) + (a.skipped.cash || 0) + (a.skipped.dup || 0) : 0)
  };
  const OPEN_COLS = {
    name: (x) => x.name, big: (x) => x.bigDate, buy: (x) => x.buyDate, last: (x) => livePrice(x), price: (x) => x.buyPrice,
    sh: (x) => x.shares, cost: (x) => x.cost, low: (x) => x.actionLow, hold: (x) => x.holdDays, pnl: (x) => x.pnlPct
  };
  const CLOSED_COLS = {
    name: (x) => x.name, big: (x) => x.bigDate, sell: (x) => x.sellDate, sdate: (x) => x.sellDate, grade: (x) => (x.grade === 'weak' ? 1 : 0), hold: (x) => x.holdDays,
    bprice: (x) => x.buyPrice, sprice: (x) => x.sellPrice, sh: (x) => x.shares,
    pnl: (x) => x.pnl, ret: (x) => x.pnlPct, exit: (x) => x.exit
  };
  // 信号强度标签（三阴战法）：已取消强弱分级，仓位统一满仓
  const gradeTag = (x) => x.grade
    ? '<span class="tag rd" title="仓位统一满仓（单只 ≤ 当日权益 10%）">满仓</span>'
    : '<span style="color:#6d809b">--</span>';
  // 原「信号」列内容（仓位口径 / 买入成交方式 / 买入理由）收进标的格右上角信号点，悬停看完整说明
  const openSigDot = (x) => {
    const items = [{ cls: x.grade ? 'rd' : '', text: `信号：${x.grade ? '满仓（仓位统一满仓，单只 ≤ 当日权益 10%）' : '无分级'}` }];
    if (x.buyMode && BUY_MODE_LABEL[x.buyMode]) items.push({ cls: x.buyMode === 'zone' ? 'am' : 'gn', text: `买入方式：${BUY_MODE_LABEL[x.buyMode]}` });
    items.push({ cls: 'cy', text: `买入理由：由${buyCondName(x)}条件触发，触发价${n2(x.buyPrice)}（悬停本行可看完整理由）` });
    return padSigHtml(items);
  };
  // 最新价取值：优先用本轮已抓到的实时报价缓存（每分钟刷新），其次用接口返回的现价
  const livePrice = (x) => {
    const c = S.quoteCache && S.quoteCache[x.code];
    if (c != null && c > 0) return Number(c);
    return x.marketPrice != null ? Number(x.marketPrice) : null;
  };
  const sortedBy = (list, tid, cols) => {
    const s = S.tradeSort[tid];
    if (!s || !cols[s.key]) return list;
    const get = cols[s.key];
    return [...list].sort((x, y) => {
      const a = get(x); const b = get(y);
      if (a == null || b == null) return a === b ? 0 : (a == null ? 1 : -1); // 空值恒排最后
      if (typeof a === 'number' && typeof b === 'number') return (a - b) * s.dir;
      return String(a).localeCompare(String(b), 'zh') * s.dir;
    });
  };
  const sth = (tid, key, label) => {
    const s = S.tradeSort[tid];
    const on = !!(s && s.key === key);
    return `<th data-ts="${tid}:${key}" title="点击排序，再点切换升/降序">${label}<i class="si${on ? ' on' : ''}">${on ? (s.dir === 1 ? '▲' : '▼') : '↕'}</i></th>`;
  };
  const accSorted = sortedBy(accounts, 'acc', ACC_COLS);
  const openSorted = sortedBy(open, 'open', OPEN_COLS);
  const closedSorted = sortedBy(closed, 'closed', CLOSED_COLS);
  const closedShown = closedSorted.slice(0, listLimit);
  // 全量信号回放（S.trades）中未在账户成交的信号（仓位/资金约束跳过）：补入明细，与K线图标记一一对应
  const accStartDate = accList.length ? accList[0].startDate : null;
  const tradedKeys = new Set([...closedSorted, ...openSorted].map((x) => `${x.code}|${x.buyDate}`));
  const sigAll = [...((S.trades || {}).closed || []), ...((S.trades || {}).open || [])]
    .filter((x) => (!stratId || stratId === 'all' || x.strategyId === stratId) && (!accStartDate || String(x.buyDate) >= accStartDate));
  const skipReasonMap = new Map();
  for (const a of accounts) for (const s of (a.skipLog || [])) skipReasonMap.set(`${s.code}|${s.date}`, s.reason);
  const missedSignals = sigAll
    .filter((x) => !tradedKeys.has(`${x.code}|${x.buyDate}`))
    .map((x) => ({ ...x, missReason: skipReasonMap.get(`${x.code}|${x.buyDate}`) || '仓位/资金约束未成交' }))
    .sort((a, b) => (a.buyDate < b.buyDate ? 1 : -1));
  const missedShown = missedSignals.slice(0, listLimit);
  const cap = t.capital || 100000;
  const pnlTxt = (v) => `${v >= 0 ? '+' : ''}¥${n2(v)}`;
  const wr = st.winRate == null ? '--' : `${n2(st.winRate)}%`;
  void wr;
  const pf = st.profitFactor == null ? (st.closed ? '∞' : '--') : n2(st.profitFactor);
  void pf;
  return `
  ${banner()}
  ${tabBar}
  ${orderPadView()}
  ${pnlCalendarView('trades', closedAll)}
  <div class="card">
    <div class="card-h"><div><div class="card-t">模拟账户 · 复利（${esc(stratLabel)}）</div><div class="card-s">${t.account ? `每战法独立 ${cny(t.account.initial)} 起始 · 最多同时持 ${t.account.maxPos} 只 · 单只 ≤ 当日权益 ${t.account.posPct}%` : `每笔固定 ${cny(cap)} 元`}${t.generatedAt ? ` · ${esc(String(t.generatedAt).slice(0, 16).replace('T', ' '))} 生成` : ''}${foldNote('accScope', '账户口径说明', `${t.account ? `${range === 'all' ? '全历史数据' : `${accList.length ? esc(accList[0].startDate) : '--'} 起（${esc(rangeLabel)}）`} · 复利滚动 · ` : ''}买入按出手日收盘价、卖出按盘中动态触发价成交；当前权益含持仓市值。`)}</div></div>
      <span class="chip ok"><i class="dot"></i>已平仓 ${agg ? agg.closed : st.closed} 笔 · 持仓 ${agg ? agg.open : st.open} 笔</span></div>
    <div class="trade-filter">
      <div class="seg">${TRADE_RANGES.map(([k, l]) => `<button data-trade-range="${k}" class="${range === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <select class="trade-sel" data-trade-strategy>
        <option value="all"${stratId === 'all' ? ' selected' : ''}>全部战法</option>
        ${stratList.map((s) => `<option value="${esc(s.id)}"${stratId === s.id ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}
      </select>
      <span class="trade-scope">${esc(rangeLabel)} · ${esc(stratLabel)} · 权益 ${cny(agg ? agg.equity : 0)} / 起始 ${cny(agg ? agg.initial : 0)}</span>
    </div>
    <div class="grid g3" style="padding:0 18px 18px">
      <div class="kv-item"><small>起始资金</small><b class="num">${cny(agg ? agg.initial : 0)}</b></div>
      <div class="kv-item"><small>当前权益（含持仓市值）</small><b class="num">${cny(agg ? agg.equity : 0)}</b></div>
      <div class="kv-item"><small>累计收益率（复利）</small><b class="num ${cls(accRet)}">${pctTxt(accRet)}</b></div>
      <div class="kv-item"><small>已实现盈亏</small><b class="num ${cls(agg ? agg.realizedPnl : 0)}">${pnlTxt(agg ? agg.realizedPnl : 0)}</b></div>
      <div class="kv-item"><small>持仓浮盈</small><b class="num ${cls(agg ? agg.unrealizedPnl : 0)}">${pnlTxt(agg ? agg.unrealizedPnl : 0)}</b></div>
      <div class="kv-item"><small>持仓数 / 上限</small><b class="num">${agg ? agg.open : 0} / ${agg ? agg.maxPos : 0}</b></div>
    </div>
    <div class="grid g3" style="padding:0 18px 4px">
      <div class="kv-item"><small>可用现金</small><b class="num">${cny(agg ? agg.cash : 0)}</b></div>
      <div class="kv-item"><small>账户胜率</small><b class="num ${accWr == null ? '' : accWr >= 50 ? 'up' : 'down'}">${accWr == null ? '--' : `${n2(accWr)}%`}</b></div>
      <div class="kv-item"><small>最大回撤</small><b class="num down">${agg && agg.maxDrawdown != null ? `-${n2(agg.maxDrawdown)}%` : '--'}</b></div>
    </div>
  </div>
  <div class="card mt">
    <div class="card-h"><div><div class="card-t">各战法账户（分开统计 · ${esc(rangeLabel)}）</div><div class="card-s">每个战法独立 10 万起始资金，互不占用${foldNote('accSplit', '账户规则', '每个战法独立 10 万起始资金、独立仓位与复利；最多同时持 10 只，单只 ≤ 当日权益 10%；起始日随上方时间档切换（近一月 = 上月同日），当前权益含持仓市值。')}</div></div></div>
    <table class="src-table"><thead><tr>${sth('acc', 'name', '战法')}${sth('acc', 'initial', '起始')}${sth('acc', 'equity', '当前权益')}${sth('acc', 'ret', '累计收益率')}${sth('acc', 'rpnl', '已实现盈亏')}${sth('acc', 'upnl', '持仓浮盈')}${sth('acc', 'wr', '胜率')}${sth('acc', 'closed', '平仓 / 持仓')}${sth('acc', 'dd', '最大回撤')}${sth('acc', 'skip', '跳过（仓位满/资金）')}</tr></thead><tbody>
      ${accSorted.map((a) => {
        const logs = (a.skipLog || []);
        const skipCell = !a.skipped || (a.skipped.full + a.skipped.cash + a.skipped.dup) === 0 ? '--'
          : `<details class="skip-detail"><summary>${a.skipped.full} / ${a.skipped.cash}${a.skipped.dup ? ` / ${a.skipped.dup}` : ''}</summary>
             <div class="skip-list">${logs.slice(0, 40).map((x) => `<div>${esc(x.date)} ${esc(x.name)} · ${esc(x.reason)}</div>`).join('') || '<div>明细未生成（旧数据）</div>'}</div></details>`;
        return `<tr>
        <td><b>${esc(a.name)}</b></td>
        <td class="num">${cny(a.initial)}</td>
        <td class="num">${cny(a.equity)}</td>
        <td class="num ${cls(a.returnPct)}">${pctTxt(a.returnPct)}</td>
        <td class="num ${cls(a.realizedPnl)}">${pnlTxt(a.realizedPnl)}</td>
        <td class="num ${cls(a.unrealizedPnl)}">${pnlTxt(a.unrealizedPnl)}</td>
        <td class="num">${a.winRate == null ? '--' : `${n2(a.winRate)}%`}</td>
        <td class="num">${a.closed} / ${a.open}</td>
        <td class="num down">-${n2(a.maxDrawdown)}%</td>
        <td class="num skip-cell">${skipCell}</td>
      </tr>`;
      }).join('') || '<tr><td colspan="10" class="empty">账户数据生成中…</td></tr>'}
    </tbody></table>
  </div>
  <div class="card mt"><details class="fold-card" data-fold="tradeRules"${S.fold && S.fold.tradeRules ? ' open' : ''}>
    <summary><div style="min-width:0"><div class="card-t">买卖纪律（条件单）</div><div class="card-s">${stratId === 'limitdown' ? '短线套利：买入后次日必卖，严格按时间节点执行' : '建仓时就预设好全部卖出条件，触发即执行，不临场犹豫'}</div></div><i class="fold-ic"></i></summary>
    <div class="list">
      <div class="row"><span class="tag cy">买入</span><div style="flex:1">出手信号日按收盘价买入（龙头弱转强为开盘价）；${stratId === 'yaogu' ? '<b>启动涨停当日尾盘 14:45 确认封板后买入</b>，单只 ≤ 当日权益 1/3、最多同时持 3 只；' : `${stratId === 'sanyin' ? `<b>按信号强度分级定仓</b>：强信号（出手阳线实体 ≥5% 且量能 ≤1.5 倍前 60 日均量）单只 ≤ 当日账户权益 ${t.account ? t.account.posPct : 10}%（满仓），弱信号减半（半仓）；` : `单只仓位 ≤ 当日账户权益 ${t.account ? t.account.posPct : 10}%；`}`}100 股整数倍；最多同时持 ${stratId === 'yaogu' ? 3 : (t.account ? t.account.maxPos : 10)} 只，卖出资金回流后按新权益复利滚动决定下一笔仓位</div></div>
      ${stratId === 'yaogu' ? `
      <div class="row"><span class="tag gn">① 破首板</span><div style="flex:1">收盘跌破首板最低价（买入结构的底线）→ 结构作废，<b>按收盘价无条件止损</b>，不补仓、不摊薄</div></div>
      <div class="row"><span class="tag am">② 移动止盈</span><div style="flex:1"><b>越涨越紧</b>：理论浮盈（买入后收盘价高于成本的已收盘 K 线最高点）达到 ${R.trailMinPct != null ? R.trailMinPct : 4}% 后启用，止盈线 = 买入价 ×(1 + 峰值浮盈% × 档位)：浮盈 <10% 回吐 15%、10~30% 回吐 8%、>30% 回吐 2%（随峰值只升不降）；盘中跌破止盈线且收盘未收复 → 卖出锁利，跳空低开全日在下方按开盘价成交</div></div>
      <div class="row"><span class="tag cy">③ 不设均线/时间止盈</span><div style="flex:1">妖股主升浪靠移动止盈跟到趋势结束——不设均线止盈、不设时间止损（回测：均线止盈会同步砍掉见顶股与卖飞股，收益不增、回撤不降），未产生浮盈时按破首板持有</div></div>
      <div class="row"><span class="tag">口径</span><div style="flex:1">独立账户：10 万起始、最多同时持 3 只、单只 ≤ 当日权益 1/3（3 只满仓），卖出资金回流后按新权益复利滚动；买入＝启动涨停当日收盘价（尾盘 14:45 决策）；收益已计入佣金万 1（买卖双边，单笔最低 5 元）与印花税千 0.5（卖出）</div></div>
      ` : stratId === 'limitdown' ? `
      <div class="row"><span class="tag gn">① 次日高开</span><div style="flex:1">次日开盘价高于成本 → <b>开盘价立即卖出</b>，落袋为安，不恋战</div></div>
      <div class="row"><span class="tag am">② 低开翻红</span><div style="flex:1">次日低开，但 10:00 前冲高翻红（盘中最高价回到成本上方）→ <b>10:00 前卖出</b>（回测按成本价成交，偏保守）</div></div>
      <div class="row"><span class="tag vi">③ 低开低走</span><div style="flex:1">次日低开且 10:00 前未翻红（最高价未回到成本上方）→ <b>10:00 前无条件清仓</b>，按开盘价成交</div></div>
      <div class="row"><span class="tag">口径</span><div style="flex:1">短线套利，买入后最多持有 1 个交易日（次日必卖），不参与移动止盈 / 时间止损体系；日 K 无法还原分时，用开盘价与盘中最高价近似 10:00 前的走势；次日封死跌停卖不出去 → 顺延至下一交易日能卖出时按开盘价成交；收益已计入佣金万 1（买卖双边，单笔最低 5 元）与印花税千 0.5（卖出）</div></div>
      ` : `
      <div class="row"><span class="tag gn">① 破位</span><div style="flex:1"><b>防守线＝出手阳线最低价</b>：盘中跌破超过 ${R.breakIntradayPct != null ? R.breakIntradayPct : 7}% → 条件单当场卖出（跳空低开按开盘价成交），不等收盘；未达 ${R.breakIntradayPct != null ? R.breakIntradayPct : 7}% 的浅破位仍走收盘确认：收盘站回最低价上方（含低开后拉回）继续持有，收盘仍未收回才卖出</div></div>
      <div class="row"><span class="tag gn">② 小亏</span><div style="flex:1">${stratId === 'sanyin' ? '<b>涨停回调战法已去除本项</b>：不设小亏止损，未盈利时只按 ① 破位（出手阳线最低价）持有，直到破位或时间止损' : `盘中触及成本 ${R.stopPct != null ? R.stopPct : -5}% → 盘中触发立即止损（舍不得亏小钱就会亏大钱）；涨停回调战法不设本项`}</div></div>
      <div class="row"><span class="tag am">③ 移动止盈</span><div style="flex:1"><b>只有持仓已产生浮盈才谈止盈</b>：理论最高浮盈 = 买入后<b>收盘价高于成本</b>的已收盘 K 线的最高点（盘中冲高但收跌不算盈利；当日最高价需收盘确认，不含当日）→ 浮盈达到 ${stratId === 'sanyin' ? 2 : (R.trailMinPct != null ? R.trailMinPct : 6)}%${stratId === 'all' ? '（涨停回调战法为 2%）' : ''} 后才启用，止盈线 = 成本 + 理论浮盈 × ${R.trailPct != null ? Math.round(R.trailPct * 100) : 70}%（随峰值抬高、只升不降）；浮盈未达门槛时不设止盈线，避免小赚被洗出（未盈利时按破位止损；非涨停回调战法另有小亏 -5%）；冲高回落或跳空低开低走跌破止盈线才卖出，低开高走不触发</div></div>
      <div class="row"><span class="tag vi">④ 时间</span><div style="flex:1">持有 ${R.maxHoldDays != null ? R.maxHoldDays : 10} 个交易日收盘仍未盈利 → 收盘价离场换仓</div></div>
      <div class="row"><span class="tag">口径</span><div style="flex:1">${stratId === 'sanyin' ? '涨停回调战法买入成交方式：开盘价已在击球区下方（≤ 击球区价）→ 开盘即成交，按开盘价；开盘价高于击球区 → 挂条件单，盘中回落触及击球区按击球区价成交（每笔记录与明细均标注「开盘价成交 / 条件单·回落触发」）；' : stratId === 'all' ? '涨停回调战法：开盘价已在击球区下方 → 开盘即成交，否则挂条件单、盘中回落触及击球区按击球区价成交（明细均标注「开盘价成交 / 条件单·回落触发」）；其他战法按出手日收盘价（龙头弱转强 A 轨按开盘价）；' : '买入按出手日收盘价（龙头弱转强 A 轨按开盘价）；'}卖出按盘中条件单动态价格成交（盘中曾高于触发价 → 按触发价成交；跳空低开全日在触发价下方 → 按开盘价）；时间止损按收盘价；收盘封死跌停（跌幅 ≥9.8% 且收在最低价）当日卖不出去 → 保留卖出意图顺延至下一交易日：开盘未跌停按开盘价成交、盘中打开按跌停价成交、全天封死继续顺延；同一日按触发价从高到低（先跌破者先成交）判定；收益已计入佣金万 1（买卖双边，单笔最低 5 元）与印花税千 0.5（卖出）</div></div>
      `}
    </div>
  </details></div>
  <div class="card mt">
    <div class="card-h"><div><div class="card-t">当前持仓（${open.length}）</div><div class="card-s">未触发任何卖出条件 · 点击行查看K线（B 买入点 / S 卖出点）</div></div></div>
    <table class="src-table"><thead><tr>${sth('open', 'name', '股票')}${sth('open', 'big', '参考大阳')}${sth('open', 'buy', '买入日')}${sth('open', 'last', '最新价')}${sth('open', 'price', '买入价')}${sth('open', 'sh', '股数')}${sth('open', 'cost', '成本')}${sth('open', 'low', '出手阳底')}${sth('open', 'hold', '持有')}${sth('open', 'pnl', '浮盈亏')}</tr></thead><tbody>
      ${openSorted.map((x) => `<tr class="clickable" data-stock="${esc(x.code)}" data-name="${esc(x.name)}" data-big-date="${esc(x.bigDate)}" data-strategy="${esc(x.strategyName || '')}" data-trade-marks="1" data-stop="${esc(JSON.stringify(stopLinesFrom(x) || []))}" title="${esc(`买入理由：由${buyCondName(x)}条件触发，触发价${n2(x.buyPrice)}${x.buyReason ? '｜' + x.buyReason : ''}`)}">
        <td class="og-name"><b>${esc(x.name)}</b> <span style="color:#6d809b;font-size:12px">${esc(x.code)}</span>${openSigDot(x)}</td>
        <td>${esc(x.bigDate)}</td>
        <td>${esc(x.buyDate)}</td>
        <td class="num ${livePrice(x) != null ? cls((livePrice(x) - x.buyPrice) / (x.buyPrice || 1) * 100) : ''}" data-quote-code="${esc(x.code)}" data-quote-buy="${n2(x.buyPrice)}" data-quote-shares="${x.shares}">${livePrice(x) != null ? n2(livePrice(x)) : '--'}</td>
        <td class="num">${n2(x.buyPrice)}${buyModeTag(x)}</td>
        <td class="num">${x.shares}</td>
        <td class="num">¥${n2(x.cost)}</td>
        <td class="num">${n2(x.actionLow)}</td>
        <td class="num">${x.holdDays} 日</td>
        <td class="num ${cls(x.pnlPct)}" data-pnl-cell="1">${pctTxt(x.pnlPct)} · ${pnlTxt(x.pnl)}</td>
      </tr>`).join('') || '<tr><td colspan="10" class="empty">当前空仓，等待下一个出手信号</td></tr>'}
    </tbody></table>
  </div>
  <div class="card mt">
    <div class="card-h"><div><div class="card-t">已平仓交易明细</div><div class="card-s">成交 ${st.closed} 笔 · 未成交 ${missedSignals.length} 笔 · 全量信号 ${sigAll.length} 笔${foldNote('closedScope', '明细口径', '未成交笔为灰显（仓位/资金约束跳过），全量信号与 K 线标记一一对应；点击行查看K线（大阳 → B 买入 → S 卖出）。')}</div></div>
      <div>${Object.keys(exitText).filter((k) => st.exitDist[k]).map((k) => `<span class="tag ${EXIT_TAG[k] || ''}" style="margin-right:6px">${esc(exitText[k])} ${st.exitDist[k]}</span>`).join('')}</div></div>
    <table class="src-table"><thead><tr>${sth('closed', 'name', '股票')}${sth('closed', 'sdate', '平仓日期')}${sth('closed', 'sell', '买入 → 卖出')}${sth('closed', 'grade', '信号')}${sth('closed', 'hold', '持有')}${sth('closed', 'bprice', '买价')}${sth('closed', 'sprice', '卖价')}${sth('closed', 'sh', '股数')}${sth('closed', 'pnl', '盈亏')}${sth('closed', 'ret', '收益率')}${sth('closed', 'exit', '买卖理由')}</tr></thead><tbody>
      ${closedShown.map((x) => `<tr class="clickable" data-stock="${esc(x.code)}" data-name="${esc(x.name)}" data-big-date="${esc(x.bigDate)}" data-strategy="${esc(x.strategyName || '')}" data-trade-marks="1" data-stop="${esc(JSON.stringify(stopLinesFrom(x) || []))}">
        <td><b>${esc(x.name)}</b> <span style="color:#6d809b;font-size:12px">${esc(x.code)}</span></td>
        <td>${esc(x.sellDate || '--')}</td>
        <td>${esc(x.buyDate)} → ${esc(x.sellDate)}</td>
        <td>${gradeTag(x)}</td>
        <td class="num">${x.holdDays} 日</td>
        <td class="num">${n2(x.buyPrice)}${buyModeTag(x)}</td>
        <td class="num">${n2(x.sellPrice)}</td>
        <td class="num">${x.shares}</td>
        <td class="num ${cls(x.pnl)}">${pnlTxt(x.pnl)}</td>
        <td class="num ${cls(x.pnlPct)}">${pctTxt(x.pnlPct)}</td>
        <td class="st-reason" title="${esc(`${x.buyReason || ''}${x.sellReason ? '；' + x.sellReason : ''}`)}">
          ${tradeReasonHtml('B', buyCondName(x), x.buyPrice, '', true)}
          ${tradeReasonHtml('S', sellCondName(x.exit, exitText), x.sellPrice, '', true)}
        </td>
      </tr>`).join('') || '<tr><td colspan="11" class="empty">暂无已平仓交易</td></tr>'}
      ${missedShown.map((x) => `<tr class="clickable" data-stock="${esc(x.code)}" data-name="${esc(x.name)}" data-big-date="${esc(x.bigDate)}" data-strategy="${esc(x.strategyName || '')}" data-trade-marks="1" data-stop="${esc(JSON.stringify(stopLinesFrom(x) || []))}" style="opacity:.58">
        <td><b>${esc(x.name)}</b> <span style="color:#6d809b;font-size:12px">${esc(x.code)}</span></td>
        <td>${esc(x.sellDate || '--')}</td>
        <td>${esc(x.buyDate)} → ${esc(x.sellDate || '--')}</td>
        <td>${gradeTag(x)}</td>
        <td class="num">${x.holdDays != null ? `${x.holdDays} 日` : '--'}</td>
        <td class="num">${x.buyPrice != null ? n2(x.buyPrice) : '--'}</td>
        <td class="num">${x.sellPrice != null ? n2(x.sellPrice) : '--'}</td>
        <td class="num">--</td>
        <td class="num">--</td>
        <td class="num ${cls(x.pnlPct)}">${x.pnlPct != null ? pctTxt(x.pnlPct) : '--'}</td>
        <td class="st-reason">
          ${tradeReasonHtml('B', buyCondName(x), x.buyPrice, '', true)}
          <span class="tag am">未成交 · ${esc(x.missReason)}</span>
        </td>
      </tr>`).join('')}
    </tbody></table>
    ${(closedSorted.length > closedShown.length || missedSignals.length > missedShown.length)
    ? `<div class="list-more"><button data-trade-more="1">显示更多（已显示 ${closedShown.length + missedShown.length} / 共 ${closedSorted.length + missedSignals.length} 条）</button></div>`
    : ''}
  </div>`;
}

function sourcePurpose(key) {
  return {
    quotes: '指数 / 个股实时行情',
    sectors: '行业板块涨跌与领涨股',
    policy: '国务院最新政策文件',
    emNews: '7×24 财经快讯',
    sinaNews: '财经滚动新闻',
    limitUp: '近12日涨停池（战法候选池）',
    kline: '日线历史行情'
  }[key] || '数据采集';
}

/* ---------------- 顶部大盘量能脉冲 ---------------- */
function fmtAmount(v) {
  const n = Number(v) || 0;
  if (n >= 1e12) return `${(n / 1e12).toFixed(2)} 万亿`;
  return `${Math.round(n / 1e8)} 亿`;
}

function renderPulse(p) {
  if (!p || p.error) return;
  const amountEl = $('#pulseAmount');
  const nextAmount = fmtAmount(p.amount.total);
  if (amountEl.textContent !== nextAmount) {
    amountEl.textContent = nextAmount;
    amountEl.classList.remove('bump');
    void amountEl.offsetWidth;
    amountEl.classList.add('bump');
  }
  const st = p.amount.status;
  const tag = $('#pulseRatio');
  tag.textContent = `${st}${p.amount.ratio ? ` · 量比 ${p.amount.ratio}` : ''}`;
  tag.className = `tag ${st === '放量' ? 'rd' : st === '缩量' ? 'gn' : 'am'}`;
  const mp = $('#pulsePhase');
  mp.textContent = `分钟${p.momentum.status}`;
  mp.style.color = p.momentum.status === '放量' ? '#fb7185' : p.momentum.status === '缩量' ? '#4ade9f' : '#fbbf24';
  $('#pulseSub').textContent = `近5分钟量能 ${p.momentum.ratio ? `${p.momentum.ratio}×` : '--'} · 10 秒刷新`;
  $('#pulsePrice').textContent = `${p.index.price} ${p.index.changePct >= 0 ? '+' : ''}${p.index.changePct}%`;
  $('#pulsePrice').className = `num ${cls(p.index.changePct)}`;
  $('#pulseLines').innerHTML = p.ma.lines.map((l) => `<span class="pulse-line ${l.status}" title="距${l.n}日线 ${l.distPct}%">${l.n}日<b>${l.value == null ? '--' : l.value}</b>${l.status === 'below' ? ' 跌破' : ''}</span>`).join('');
  const alert = $('#pulseAlert');
  if (p.ma.alerts && p.ma.alerts.length) {
    alert.className = 'pulse-alert bad';
    alert.textContent = `⚠ ${p.ma.alerts.map((a) => a.text).join('；')}`;
  } else {
    alert.className = 'pulse-alert';
    alert.textContent = '均线支撑完好，未触发跌破告警';
  }
}

async function loadPulse() {
  try {
    const p = await api('/api/pulse');
    renderPulse(p);
    S.pulseAmount = p && p.amount ? p.amount.total : null;
    S.pulseAmountStatus = p && p.amount ? p.amount.status : null;
    S.pulseAmountRatio = p && p.amount ? p.amount.ratio : null;
    S.pulseBreadth = p && p.breadth ? p.breadth : null;
    if (typeof renderMarketStrip === 'function') renderMarketStrip();
  } catch (err) {
    $('#pulseSub').textContent = '大盘脉冲暂不可用，10 秒后自动重试';
  }
}

function renderPulseTheme() {
  const el = $('#pulseThemeList');
  if (!el) return;
  const th = S.dragonTheme || {};
  const items = (th.mainThemes || []).slice(0, 3);
  if (!items.length) {
    el.innerHTML = '<span class="pulse-sub">主线数据加载中…</span>';
    return;
  }
  el.innerHTML = items.map((t, i) => `<div class="pt-row clickable ${i === 0 ? 'top' : ''}" data-theme="${esc(t.name)}" title="点击查看 ${esc(t.name)} 板块涨停个股">
    <span class="pt-rank">${i + 1}</span><b>${esc(t.name)}</b>
    <span>${t.count}涨停 · ${t.maxBoards}板${t.leader ? ` · ${esc(t.leader)}` : ''}</span>
  </div>`).join('');
  const sub = $('#pulseThemeSub');
  if (sub) sub.textContent = `盘中 15 分钟 · 09:25 首刷${th.updatedAt ? ` · ${hhmm(th.updatedAt)} 更新` : ''}`;
}

function render() {
  renderNav();
  renderTop();
  renderPulseTheme();
  countdown();
  const map = { overview, sentiment: sentimentView, dragon: dragonView, strategy: strategiesView, intel: newsList, capital: capitalView, pipeline: pipelineView, trades: tradesView, live: liveView, dca: dcaView };
  $('#view').innerHTML = (map[S.view] || overview)();
  // 情绪周期 + 板块量能信息带只在市场总览展示，其他页面不占用顶部视野
  const topStack = document.querySelector('.top-stack');
  if (topStack) topStack.hidden = S.view !== 'overview';
  if (S.view === 'strategy') loadMiniCharts().catch(() => {});
  // 进入实盘交易页时立刻取一次实时报价，避免首屏沿用上一轮采集的现价
  if (S.view === 'trades') refreshOpenQuotes().catch(() => {});
  // 长期定投：进入页面时拉取账本快照（含行情刷新状态）
  if (S.view === 'dca' && !S.dca && !S.dcaLoading) loadDca().catch(() => {});
  // 长期定投趋势图：每次渲染后重新绑定悬停交互（DOM 会整体重建）
  if (S.view === 'dca') attachDcaChartHover();
  if (S.poolFocus && S.view === 'strategy') {
    const el = document.getElementById('poolSection');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      el.classList.add('flash');
      setTimeout(() => el.classList.remove('flash'), 1200);
    }
  }
}

async function loadNews() {
  const params = new URLSearchParams({ tier: S.tier, direction: S.dir, region: S.region, q: S.q, limit: '200' });
  S.news = await api(`/api/news?${params}`);
}

async function loadAll(silent) {
  if (S.loading) return;
  S.loading = true;
  try {
    const [meta, market, sectors, news, strategies, signals, sentiment, dragon, trades, live] = await Promise.all([
      api('/api/meta'), api('/api/market'), api('/api/sectors'),
      api(`/api/news?tier=${S.tier}&direction=${S.dir}&region=${S.region}&q=${encodeURIComponent(S.q)}&limit=200`),
      api('/api/strategies'), api('/api/signals'), api('/api/sentiment'), api('/api/dragon'), api('/api/trades'),
      api('/api/live').catch(() => null)
    ]);
    S.meta = meta;
    S.market = market.market;
    S.sectors = sectors.items || [];
    S.news = news;
    S.strategies = strategies.items || [];
    S.signals = signals.items || [];
    S.sanyinDayLimit = signals.dayLimit || null;
    S.sanyinAuction = signals.auction || null; // 9:25 竞价快照（买入挂单按开盘价重新判定）
    S.sentiment = sentiment.sentiment || null;
    S.sentimentSeries = sentiment.series || [];
    S.dragonPool = dragon.pool || null;
    S.dragonTheme = dragon.theme || null;
    S.trades = trades || null;
    if (live) await syncLiveAccount(live);
    // 移动止盈线盘中上移检测（新高确认 → 止盈线抬高）→ 高亮卖出挂单行 + 弹窗 + 消息提醒
    syncTrailLine();
    S.alertNews = S.alertNews || (news && news.items) || [];
    S.lastUpdated = meta.updatedAt;
    S.signalsUpdatedAt = signals.scannedAt || null;
    syncAlerts();
    render();
  } catch (err) {
    if (!silent) {
      $('#view').innerHTML = `<div class="banner warn">⚠ 无法连接后端服务：${esc(err.message)}。请稍后刷新重试。</div>`;
    }
  } finally {
    S.loading = false;
  }
}

/* ---------------- 右上角消息提醒中心 ---------------- */
// 提醒来源：新出手信号 / 止盈止损卖出 / 重磅会议新闻；已读状态存 localStorage，盘中每 1 分钟刷新
const ALERT_KEY = 'qai_alert_read_v1';
const MEETING_RE = /会议|峰会|论坛|发布会|国常会|政治局|中央经济|两会|听证会|研讨会|大会|博览会|年会/;
let alertReadCache = null;
let lastActionIds = null;

function getAlertRead() {
  if (alertReadCache) return alertReadCache;
  try {
    alertReadCache = new Set(JSON.parse(localStorage.getItem(ALERT_KEY) || '[]'));
  } catch (err) {
    alertReadCache = new Set();
  }
  return alertReadCache;
}

function saveAlertRead() {
  try {
    localStorage.setItem(ALERT_KEY, JSON.stringify([...getAlertRead()].slice(-800)));
  } catch (err) { /* 本地存储不可用时忽略 */ }
}

function buildAlerts() {
  const out = [];
  for (const x of (S.signals || [])) {
    if (x.stage !== 'action') continue;
    // 出手池成交状态：以模拟账户真实持仓为准（已买入 / 满足条件未成交 + 原因）
    const isBought = x.execState === 'bought';
    const isUnfilled = x.execState === 'unfilled';
    const pick = isBought || (x.execState == null && (x.poolState == null || x.poolState === 'action'));
    const stateTxt = isBought
      ? ` · 已买入${x.execPrice != null ? ` ${n2(x.execPrice)}` : ''}${x.execShares ? ` · ${x.execShares}股` : ''}${x.execMode ? ` · ${buyModeText(x.execMode)}` : ''}`
      : isUnfilled ? ` · 未成交（${x.execReason || '仓位/资金约束'}）` : '';
    out.push({
      id: `act:${x.strategyId}:${x.code}:${x.date || ''}`,
      type: 'action',
      // 时间用真实触发时刻（三阴：首次进入出手池的时间；无则退回日期），不再用每轮扫描都会更新的 scannedAt
      time: x.actionAt || (x.strategyId === 'sanyin' ? (x.actionDate || x.date || '') : (x.scannedAt || x.date || '')),
      // 三阴没有记录到盘中触发时刻（actionAt 缺失，如盘后重算/重启的旧信号）→ 视为过期，不再弹「新出手」窗，只在消息中心留档
      triggerTs: x.actionAt ? (Date.parse(x.actionAt) || 0) : (x.strategyId === 'sanyin' ? 0 : null),
      title: `${isUnfilled ? '达标未成交' : '新出手信号'} · ${x.strategyName || ''}${stateTxt}`,
      desc: `${x.name}（${String(x.code).toUpperCase()}）${x.price != null ? ` 现价 ${n2(x.price)}` : ''}${x.zonePx != null ? ` · 击球区 ${n2(x.zonePx)}` : ''}${x.defense != null ? ` · 防守 ${n2(x.defense)}` : ''}${x.dayRank ? ` · 达标第 ${x.dayRank}/${x.dayTotal || x.dayRank}` : ''}${stateTxt}`,
      code: x.code,
      name: x.name,
      popup: pick,
      reasonSide: 'B',
      reasonCond: buyCondName(x),
      reasonPrice: signalTriggerPx(x),
      // 跳转 K 线时还原「大阳线 + 击球区/防守线」标注（否则从提醒进去只剩裸 K 线）
      bigDate: bigDateFor(x.code, x.bigDate),
      strategyName: x.strategyName || '',
      stopLines: stopLinesFrom(x),
      tradeMarks: true
    });
  }
  const t = S.trades || {};
  const exitText = t.exitText || {};
  const closed = (t.closed || []).filter((x) => x.sellDate);
  const latest = closed.reduce((m, x) => (x.sellDate > m ? x.sellDate : m), '');
  const cutoff = latest ? new Date(new Date(latest).getTime() - 3 * 86400000).toISOString().slice(0, 10) : '';
  const recentSells = closed.filter((x) => x.sellDate >= cutoff)
    .sort((a, b) => String(b.sellDate).localeCompare(String(a.sellDate)))
    .slice(0, 12);
  for (const x of recentSells) {
    out.push({
      id: `sell:${x.strategyId || 'sanyin'}:${x.code}:${x.buyDate}:${x.sellDate}`,
      type: 'trade',
      time: x.sellDate,
      title: `${exitText[x.exit] || '止盈止损'} · ${x.strategyName || ''}`,
      desc: `${x.name}（${String(x.code).toUpperCase()}）卖出 ${n2(x.sellPrice)} · ${x.pnl >= 0 ? '盈利' : '亏损'} ¥${n2(Math.abs(x.pnl))}（${pctTxt(x.pnlPct)}）`,
      code: x.code,
      name: x.name,
      reasonSide: 'S',
      reasonCond: sellCondName(x.exit, exitText),
      reasonPrice: x.sellPrice,
      bigDate: bigDateFor(x.code, x.bigDate),
      strategyName: x.strategyName || '',
      stopLines: stopLinesFrom(x),
      tradeMarks: true
    });
  }
  // 移动止盈线盘中上移：新价位必须让用户看到，才能同步改券商条件单
  for (const e of trailEvents()) {
    // 仍持有的标的直接用最新持仓算条件线（含大阳日期）；已清仓则退化为「上移后的止盈线」单条
    const hold = ((S.trades && S.trades.accounts) || [])
      .flatMap((a) => a.holdings || [])
      .find((h) => normCode(h.code) === e.code);
    out.push({
      id: e.id,
      type: 'trail',
      time: e.time || '',
      title: `移动止盈线上移 · ${e.strategyName || '持仓'}`,
      desc: `${e.name}（${String(e.code).toUpperCase()}）止盈线 ${n2(e.from)} → ${n2(e.to)}，理论浮盈峰值 +${n2(e.peakPct)}%，现价 ${e.price != null ? n2(e.price) : '--'}${e.pnlPct != null ? `（${pctTxt(e.pnlPct)}）` : ''}；请把卖出条件单改到新价位`,
      code: e.code,
      name: e.name,
      reasonSide: 'S',
      reasonCond: '移动止盈（动态上移）',
      reasonPrice: e.to,
      bigDate: bigDateFor(e.code, hold && hold.bigDate),
      strategyName: e.strategyName || '',
      stopLines: hold ? stopLinesFrom(hold) : (e.to > 0 ? [{
        price: e.to,
        color: '#fbbf24',
        label: '移动止盈',
        strategy: e.strategyName || '',
        reason: '止盈线盘中上移后的新价位（随峰值只升不降）；跌破且收盘未收复 → 卖出锁利'
      }] : null),
      tradeMarks: true
    });
  }
  // 9:25 竞价刷新：昨晚买入挂单按今日开盘价重新判定（撤单 / 已触发 / 继续等待）
  const auc = S.sanyinAuction;
  if (auc && auc.date === bjToday() && Array.isArray(auc.items) && auc.items.length) {
    const pick = (st) => auc.items.filter((x) => x.status === st);
    const cancel = pick('cancel');
    const hit = pick('hit');
    const wait = pick('wait');
    const brief = (arr) => arr.slice(0, 6).map((x) => `${x.name} 开${n2(x.open)}`).join('、') + (arr.length > 6 ? ` 等 ${arr.length} 只` : '');
    const parts = [];
    if (cancel.length) parts.push(`跌破防守价需撤单 ${cancel.length} 只：${brief(cancel)}`);
    if (hit.length) parts.push(`击穿买入价按开盘价成交 ${hit.length} 只：${brief(hit)}`);
    if (wait.length) parts.push(`继续等待 ${wait.length} 只`);
    out.push({
      id: `auction:${auc.date}`,
      type: 'auction',
      time: auc.at || '',
      title: `9:25 竞价刷新 · 买入挂单 ${auc.items.length} 只`,
      desc: parts.join('；') || '竞价结果已刷新'
    });
  }
  let n = 0;
  for (const it of (S.alertNews || [])) {
    if (n >= 12) break;
    if (!MEETING_RE.test(it.title || '')) continue;
    if (!(it.tier === 'A' || /政策|宏观|国际|要闻/.test(it.category || ''))) continue;
    n += 1;
    out.push({
      id: `news:${it.url || it.title}`,
      type: 'news',
      time: it.time || '',
      title: '重磅会议提醒',
      desc: it.title,
      url: it.url
    });
  }
  out.sort((a, b) => String(b.time || '').localeCompare(String(a.time || '')));
  return out.slice(0, 60);
}

function syncAlerts() {
  const items = buildAlerts();
  const read = getAlertRead();
  S.alerts = items.map((x) => ({ ...x, read: read.has(x.id) }));
  // 新触发的出手信号：页面已打开时补一条 toast 提示（首次加载不打扰）
  const ids = S.alerts.filter((x) => x.type === 'action').map((x) => x.id);
  if (lastActionIds) {
    const fresh = S.alerts.find((x) => x.type === 'action' && !lastActionIds.has(x.id));
    if (fresh) toast(`新出手信号：${fresh.desc}`);
  }
  lastActionIds = new Set(ids);
  renderAlertBadge();
  const panel = $('#alertPanel');
  if (panel && panel.classList.contains('open')) renderAlertPanel();
  maybePopupActionSignal();
  maybePopupAuctionOrder();
}

// 9:25 集合竞价刷新提醒：竞价结束后，昨晚「买入挂单」（三阴观察池距击球区 ≤3%）按今日开盘价重新判定
//   cancel 开盘 < 防守价（大阳线最低价）→ 击球区失守，撤单不接
//   hit    防守价 ≤ 开盘 ≤ 击球区 → 开盘已击穿挂单买入价，条件单按开盘价成交（不再是原挂单价）
//   wait   开盘 > 击球区 → 挂单继续有效，等盘中回落
// 每个交易日只弹一次；仅在存在撤单/已触发标的时弹窗（全部继续等待时不打扰），竞价结果同时写入消息中心
function maybePopupAuctionOrder() {
  if (document.getElementById('sigModal')) return; // 已有弹窗时优先保留出手信号
  const a = S.sanyinAuction;
  if (!a || a.date !== bjToday()) return;
  const items = Array.isArray(a.items) ? a.items : [];
  if (!items.length) return;
  const KEY = `quantum_auction_seen_${a.date}`;
  try { if (localStorage.getItem(KEY)) return; } catch (err) {}
  const cancel = items.filter((x) => x.status === 'cancel');
  const hit = items.filter((x) => x.status === 'hit');
  if (!cancel.length && !hit.length) return; // 全部继续等待，不弹窗打扰
  try { localStorage.setItem(KEY, '1'); } catch (err) {}
  const row = (x) => `<div style="display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid #1e293b">
      <div style="min-width:0">
        <div style="font-weight:600;color:#e2e8f0">${esc(x.name)} <span style="font-size:11px;color:#94a3b8">${esc(String(x.code).toUpperCase())}</span></div>
        <div style="font-size:12px;color:#94a3b8">开盘 ${n2(x.open)} · 击球区 ${n2(x.zonePx)} · 防守价 ${n2(x.defense)}</div>
      </div>
      <div style="text-align:right;white-space:nowrap"><span class="tag ${x.status === 'cancel' ? 'rd' : 'am'}" style="margin:0">${x.status === 'cancel' ? '撤单不接' : '按开盘价成交'}</span></div>
    </div>`;
  const waitN = items.length - cancel.length - hit.length;
  const mask = document.createElement('div');
  mask.id = 'sigModal';
  mask.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(8,12,20,.72);display:flex;align-items:center;justify-content:center';
  mask.innerHTML = `<div style="width:min(92vw,470px);background:#0f172a;border:1px solid #1e293b;border-radius:16px;box-shadow:0 24px 60px rgba(0,0,0,.5);overflow:hidden">
    <div style="padding:14px 18px;background:linear-gradient(90deg,#713f12,#854d0e);color:#fef3c7;font-weight:700">9:25 竞价刷新 · 买入挂单</div>
    <div style="padding:14px 18px;max-height:54vh;overflow:auto">
      <div style="font-size:12px;color:#cbd5e1;line-height:1.7;margin-bottom:6px">集合竞价已结束，开盘价已刷新。请对照券商条件单处理：</div>
      ${cancel.length ? `<div style="font-size:12px;font-weight:700;color:#fda4af;margin:6px 0 2px">跌破防守价 · 撤单不接（${cancel.length}）</div>${cancel.map(row).join('')}` : ''}
      ${hit.length ? `<div style="font-size:12px;font-weight:700;color:#fcd34d;margin:10px 0 2px">击穿挂单买入价 · 条件单按开盘价成交（${hit.length}）</div>${hit.map(row).join('')}` : ''}
      ${waitN ? `<div style="font-size:12px;color:#94a3b8;margin-top:8px">其余 ${waitN} 只开盘仍在击球区上方，挂单继续有效，等盘中回落。</div>` : ''}
    </div>
    <div style="padding:0 18px 18px"><button id="sigModalOk" style="width:100%;padding:11px;border:0;border-radius:10px;background:#f59e0b;color:#04120a;font-weight:700;font-size:14px;cursor:pointer">知道了</button></div>
  </div>`;
  document.body.appendChild(mask);
  document.getElementById('sigModalOk').onclick = () => mask.remove();
}

// 出手信号强制弹窗：遮罩 + 卡片，必须点「知道了」才关闭（点遮罩 / ESC 均不关），同一标的当天只弹一次
const POPUP_KEY = 'quantum_popup_seen';
let popupSeenCache = null;
function getPopupSeen() {
  if (popupSeenCache) return popupSeenCache;
  try { popupSeenCache = new Set(JSON.parse(localStorage.getItem(POPUP_KEY) || '[]')); } catch (err) { popupSeenCache = new Set(); }
  return popupSeenCache;
}
function maybePopupActionSignal() {
  if (document.getElementById('sigModal')) return;
  const seen = getPopupSeen();
  // 只对 30 分钟内新触发的出手信号弹窗：页面隔了很久才打开时，不让旧信号弹出「新出手」提醒（消息中心仍保留）
  const stale = (a) => a.triggerTs != null && (!a.triggerTs || Date.now() - a.triggerTs > 30 * 60 * 1000);
  const hit = (S.alerts || []).find((a) => a.popup && !seen.has(a.id) && !stale(a));
  if (!hit) return;
  // 同批已买入信号只弹一次：弹出时把当前所有待弹窗提醒一并记为已见，避免每次刷新/轮询依次弹下一条（后续真正的新信号仍会正常弹）
  for (const a of (S.alerts || [])) if (a.popup) seen.add(a.id);
  try { localStorage.setItem(POPUP_KEY, JSON.stringify([...seen].slice(-800))); } catch (err) { /* 本地存储不可用时忽略 */ }
  const mask = document.createElement('div');
  mask.id = 'sigModal';
  mask.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(8,12,20,.72);display:flex;align-items:center;justify-content:center';
  mask.innerHTML = `<div style="width:min(92vw,420px);background:#0f172a;border:1px solid #1e293b;border-radius:16px;box-shadow:0 24px 60px rgba(0,0,0,.5);overflow:hidden">
    <div style="padding:14px 18px;background:linear-gradient(90deg,#14532d,#166534);color:#dcfce7;font-weight:700">击球区出手信号</div>
    <div style="padding:18px">
      <div style="font-size:18px;font-weight:700;color:#e2e8f0;margin-bottom:8px">${esc(hit.name || '')} <span style="font-size:12px;color:#94a3b8">${esc(String(hit.code || '').toUpperCase())}</span></div>
      <div style="font-size:13px;color:#cbd5e1;line-height:1.7">${esc(hit.desc)}</div>
      ${hit.reasonSide ? tradeReasonHtml(hit.reasonSide, hit.reasonCond, hit.reasonPrice, '') : ''}
      <div style="margin-top:10px;font-size:12px;color:#94a3b8">已进入今日出手池，请到「战法 · 涨停回调战法」确认；同一标的当天只提醒一次。</div>
    </div>
    <div style="padding:0 18px 18px"><button id="sigModalOk" style="width:100%;padding:11px;border:0;border-radius:10px;background:#22c55e;color:#04120a;font-weight:700;font-size:14px;cursor:pointer">知道了</button></div>
  </div>`;
  document.body.appendChild(mask);
  document.getElementById('sigModalOk').onclick = () => mask.remove();
}

function renderAlertBadge() {
  const badge = $('#alertBadge');
  const btn = $('#alertBtn');
  if (!badge || !btn) return;
  const unread = (S.alerts || []).filter((x) => !x.read).length;
  badge.hidden = unread === 0;
  badge.textContent = unread > 99 ? '99+' : String(unread);
  btn.classList.toggle('has-unread', unread > 0);
}

function renderAlertPanel() {
  const el = $('#alertPanel');
  if (!el) return;
  const items = S.alerts || [];
  const unread = items.filter((x) => !x.read).length;
  const typeLabel = { action: '出手', trade: '止盈止损', news: '会议', trail: '止盈线', auction: '竞价' };
  el.innerHTML = `<div class="alert-h"><b>消息提醒</b><span>${unread} 条未读 / 共 ${items.length} 条</span>
      <button class="alert-mini" data-alert-read-all ${unread ? '' : 'disabled'}>全部已读</button></div>
    <div class="alert-list">${items.length ? items.map((a) => `<div class="alert-item ${a.read ? 'read' : ''} clickable" data-alert-id="${esc(a.id)}"${a.code ? ` data-stock="${esc(a.code)}" data-name="${esc(a.name || '')}" data-big-date="${esc(a.bigDate || '')}" data-strategy="${esc(a.strategyName || '')}"${a.tradeMarks ? ' data-trade-marks="1"' : ''}${a.stopLines && a.stopLines.length ? ` data-stop="${esc(JSON.stringify(a.stopLines))}"` : ''}` : ''}${a.url ? ` data-url="${esc(a.url)}"` : ''}>
      <i class="alert-dot ${a.type}"></i>
      <div class="alert-main">
        <div class="alert-t"><span class="alert-type ${a.type}">${typeLabel[a.type] || '提醒'}</span>${esc(a.title)}${a.read ? '' : '<span class="alert-new">NEW</span>'}</div>
        <div class="alert-d">${esc(a.desc)}</div>
        ${a.reasonSide ? tradeReasonHtml(a.reasonSide, a.reasonCond, a.reasonPrice, '', true) : ''}
        <div class="alert-time">${esc(fmtAlertTime(a.time))}</div>
      </div>
    </div>`).join('') : '<div class="empty">暂无提醒，出手信号 / 止盈止损 / 重磅会议会自动推送</div>'}</div>
    <div class="alert-f">盘中每 1 分钟刷新 · 已读状态保存在本机浏览器</div>`;
}

function toggleAlertPanel(force) {
  const panel = $('#alertPanel');
  if (!panel) return;
  const open = force != null ? force : !panel.classList.contains('open');
  panel.classList.toggle('open', open);
  const btn = $('#alertBtn');
  if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) renderAlertPanel();
}

function closeAlertPanel() { toggleAlertPanel(false); }

function markAlertRead(id) {
  if (!id) return;
  getAlertRead().add(id);
  saveAlertRead();
  const hit = (S.alerts || []).find((x) => x.id === id);
  if (hit) hit.read = true;
  renderAlertBadge();
}

function markAllAlertsRead() {
  const read = getAlertRead();
  for (const x of (S.alerts || [])) read.add(x.id);
  saveAlertRead();
  (S.alerts || []).forEach((x) => { x.read = true; });
  renderAlertBadge();
  renderAlertPanel();
}

// 当前持仓「最新价」盘中每分钟原地刷新：按标的一次批量取实时报价，不缓存、不重建整页
async function refreshOpenQuotes() {
  const cells = [...document.querySelectorAll('#view td[data-quote-code]')];
  if (!cells.length) return 0;
  const codes = [...new Set(cells.map((c) => String(c.dataset.quoteCode || '').toLowerCase()).filter(Boolean))];
  if (!codes.length) return 0;
  const r = await api(`/api/quotes?codes=${encodeURIComponent(codes.join(','))}&_=${Date.now()}`);
  const quotes = (r && r.quotes) || {};
  let updated = 0;
  for (const cell of cells) {
    const q = quotes[String(cell.dataset.quoteCode || '').toLowerCase()];
    if (!q || !(q.price > 0)) continue;
    const price = Number(q.price);
    S.quoteCache = S.quoteCache || {};
    S.quoteCache[String(cell.dataset.quoteCode || '').toLowerCase()] = price;
    const buy = Number(cell.dataset.quoteBuy) || 0;
    const shares = Number(cell.dataset.quoteShares) || 0;
    const pct = buy > 0 ? ((price - buy) / buy) * 100 : null;
    cell.textContent = n2(price);
    cell.classList.remove('up', 'down', 'flat');
    if (pct != null) cell.classList.add(cls(pct));
    const ts = String(q.ts || '');
    const clock = ts.length >= 14 ? `${ts.slice(8, 10)}:${ts.slice(10, 12)}:${ts.slice(12, 14)}` : '';
    cell.title = `最新价 ${n2(price)}${pct != null ? ` · 较买入价 ${pct >= 0 ? '+' : ''}${n2(pct)}%` : ''}${clock ? ` · 行情时间 ${clock}` : ''}`;
    const tr = cell.closest('tr');
    const pnlCell = tr && tr.querySelector('td[data-pnl-cell]');
    if (pnlCell && pct != null && shares > 0) {
      const pnl = +(shares * (price - buy)).toFixed(2);
      pnlCell.textContent = `${pctTxt(pct)} · ${pnl >= 0 ? '+' : ''}¥${n2(pnl)}`;
      pnlCell.classList.remove('up', 'down', 'flat');
      pnlCell.classList.add(cls(pct));
    }
    updated++;
  }
  return updated;
}

// 盘中 1 分钟刷新提醒数据；盘后每 5 分钟刷新一次
async function refreshAlerts() {
  try {
    const [meta, sig, trades, news] = await Promise.all([
      api('/api/meta'), api('/api/signals'), api('/api/trades'), api('/api/news?limit=200')
    ]);
    const sigChanged = (sig.scannedAt || '') !== (S.signalsUpdatedAt || '');
    const prevAuction = JSON.stringify(S.sanyinAuction || null);
    S.meta = meta;
    S.signals = sig.items || [];
    S.signalsUpdatedAt = sig.scannedAt || S.signalsUpdatedAt;
    S.sanyinAuction = sig.auction || null;
    const auctionChanged = JSON.stringify(S.sanyinAuction || null) !== prevAuction;
    S.trades = trades || S.trades;
    S.alertNews = (news && news.items) || [];
    const trailChanged = syncTrailLine(); // 盘中每 1 分钟也检测止盈线上移（原先只在整页加载时检测）
    syncAlerts();
    renderTop();
    countdown();
    const needRender = (sigChanged || trailChanged || auctionChanged) && !S.loading && ['strategy', 'overview', 'trades', 'live'].includes(S.view);
    if (needRender) render();
    else {
      // 盘中 1 分钟刷新：挂单提醒卡片的最新价 / 距离 / 浮盈原地更新（不重建整页）
      const pad = document.getElementById('orderPad');
      if (pad && !S.loading) pad.outerHTML = orderPadView();
    }
    // 当前持仓最新价：与挂单卡片同一 1 分钟节拍原地刷新，不缓存旧价
    if (!S.loading && S.view === 'trades') refreshOpenQuotes().catch(() => {});
  } catch (err) { /* 轮询失败静默 */ }
}

let alertTick = 0;
setInterval(() => {
  alertTick += 1;
  const trading = !!(S.meta && S.meta.phase && S.meta.phase.open);
  const { day, mins } = bjClock();
  // 集合竞价（9:25 起）+ 连续竞价时段：每 1 分钟刷新，不依赖 S.meta.phase 是否已更新（避免开盘瞬间滞后）
  const session = day >= 1 && day <= 5 && ((mins >= 9 * 60 + 25 && mins < 11 * 60 + 32) || (mins >= 13 * 60 && mins < 15 * 60 + 2));
  if (!trading && !session && alertTick % 5 !== 0) return;
  refreshAlerts();
}, 60000);

async function doRefresh() {
  const btn = $('#refreshBtn');
  btn.disabled = true;
  btn.classList.add('spinning');
  btn.innerHTML = `${icon('refresh-cw')}<span>采集中</span>`;
  try {
    const r = await api('/api/refresh', { method: 'POST' });
    if (r.skipped) toast(r.reason === 'cooldown' ? '刷新过于频繁，请稍后再试' : '正在刷新中，请稍候');
    else if (r.ok) toast('数据采集完成，已更新行情与情报');
    else toast('采集部分失败，已保留上次有效数据');
    await loadAll(true);
  } catch (err) {
    toast(`刷新失败：${err.message}`);
  } finally {
    btn.disabled = false;
    btn.classList.remove('spinning');
    btn.innerHTML = `${icon('refresh-cw')}<span>刷新</span>`;
  }
}

async function toggleStrategy(id) {
  const st = S.strategies.find((x) => x.id === id);
  if (!st) return;
  try {
    await api(`/api/strategies/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !st.enabled })
    });
    st.enabled = !st.enabled;
    render();
    toast(`${st.name}${st.enabled ? '已启用，将在下轮扫描生效' : '已暂停'}`);
  } catch (err) {
    toast(`操作失败：${err.message}`);
  }
}

/* ---------------- 个股 K 线弹窗（TradingView lightweight-charts） ---------------- */
let modalData = null;
let modalPeriod = 'day';
let modalList = [];
let modalIndex = -1;
let lwcChart = null;
let lwcSeries = null;
let lwcRows = [];
let lwcVolMap = new Map();
let lwcPrevClose = new Map(); // 每根K线的昨收（用于正确计算当日涨跌幅）
let lwcMaValues = new Map(); // 每根K线日期 → {5,10,20,60} 均线值（底部图例展示）
let stockLiveTimer = null; // 详情弹窗 60 秒动态刷新定时器
let stockLiveCode = null; // 当前刷新中的标的（换标的/关弹窗后作废旧定时器）
let lwcLegend = null; // 图例数据（rows / markNote / stopNote），用于十字光标联动
let lwcMinuteMarkers = null; // 分时图买卖点标记（v5 createSeriesMarkers 返回实例）
// 均线配置：最多 4 条，可自定义天数与是否显示，保存在本机浏览器
const MA_KEY = 'qai_ma_cfg_v1';
const MA_COLORS = ['#f5c542', '#22d3ee', '#a78bfa', '#f472b6'];
const MA_DEFAULT = [{ n: 5, on: true }, { n: 10, on: true }, { n: 20, on: true }, { n: 60, on: true }];
let maConfig = null;

function getMaConfig() {
  if (maConfig) return maConfig;
  try {
    const c = JSON.parse(localStorage.getItem(MA_KEY) || 'null');
    if (Array.isArray(c) && c.length === 4) maConfig = c;
  } catch (err) { /* 忽略损坏的本地配置 */ }
  if (!maConfig) maConfig = MA_DEFAULT.map((x) => ({ ...x }));
  return maConfig;
}

function saveMaConfig(cfg) {
  maConfig = cfg;
  try { localStorage.setItem(MA_KEY, JSON.stringify(cfg)); } catch (err) { /* 本地存储不可用时忽略 */ }
}
let lwcResizeObserver = null;
let lwcMarkDate = null; // 从涨停回调战法池跳转时参考的涨停大阳线日期（仅个股日K高亮）
let lwcStopLines = null; // 出手池信号/模拟交易持仓的条件止损止盈线（仅日K绘制，悬停显示点位与理由）
let lwcStopHoverCleanup = null; // 止损线悬停 tooltip 的清理函数
let lwcTradeMarks = []; // 模拟交易买卖点（B/S）：从战法池 / 模拟交易 / 挂单入口跳转时绘制
let lwcTradeMarksMode = false; // 是否处于「显示买卖点」模式（翻页时保持）
let lwcMarkStrategy = 'all'; // 买卖标记战法筛选：'all' 或某战法名称
let lwcMarkRefStrategy = null; // 入口信号所属战法（用于筛选时同步过滤「参考大阳」）
let lwcTradeHoverCleanup = null; // 买卖点悬停 tooltip 的清理函数
let lwcFloatShares = null; // 流通股本（按当前流通市值 / 现价估算），用于十字光标换手率
let klineTipTimer = null; // 十字光标弹框的延迟显示计时器
let klineTipKey = null; // 上一次指针所在的 K 线，用于判断是否换了标的
let klineTipClosed = false; // 用户点 × 关闭后，本次图表不再自动弹出

const CHART_OPTS = {
  layout: { background: { type: 'solid', color: '#08101c' }, textColor: '#9db0c8', fontSize: 12, attributionLogo: false },
  grid: { vertLines: { color: '#0f1a2a' }, horzLines: { color: '#0f1a2a' } },
  rightPriceScale: { borderColor: '#1a2437', scaleMargins: { top: 0.08, bottom: 0.27 } },
  timeScale: { borderColor: '#1a2437', rightOffset: 3, barSpacing: 8, fixLeftEdge: false },
  crosshair: {
    mode: 0,
    vertLine: { color: '#6b7f9c', width: 1, style: 3, labelBackgroundColor: '#1b2b44' },
    horzLine: { color: '#6b7f9c', width: 1, style: 3, labelBackgroundColor: '#1b2b44' }
  },
  localization: { locale: 'zh-CN', priceFormatter: (p) => Number(p).toFixed(2) },
  handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
  handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true }
};

function maSeries(rows, n) {
  const out = [];
  let sum = 0;
  for (let i = 0; i < rows.length; i++) {
    sum += rows[i].close;
    if (i >= n) sum -= rows[i - n].close;
    out.push(i >= n - 1 ? sum / n : null);
  }
  return out;
}

// 底部均线图例：随十字光标联动，显示当前 K 线对应的各均线值
function updateMaLegend(date) {
  const legend = $('#stockLegend');
  if (!legend || !lwcLegend) return;
  const { rows, markNote, stopNote } = lwcLegend;
  const key = date != null ? lwcTimeKey(date) : (rows.length ? rows[rows.length - 1].date : null);
  const vals = key ? (lwcMaValues.get(key) || {}) : {};
  const spans = getMaConfig().map((c, i) => {
    if (!c.on || !(c.n >= 2)) return '';
    const n = Math.round(c.n);
    const v = vals[n];
    return `<span><i style="background:${MA_COLORS[i]}"></i>MA${n} ${v != null ? n2(v) : '--'}</span>`;
  }).join('');
  legend.innerHTML = `${spans}${markNote}${stopNote}<span style="color:#6f8199">前复权 · 共 ${rows.length} 根 · 十字光标联动</span>`;
}

// 均线设置面板：自定义天数 / 是否显示，保存在本机浏览器
function renderMaSetPanel() {
  const el = $('#maSetPanel');
  if (!el) return;
  const cfg = getMaConfig();
  el.innerHTML = `<div class="ma-set-h">均线设置 <span>最多 4 条 · 修改后自动保存</span></div>
    ${cfg.map((c, i) => `<div class="ma-set-row">
      <label><input type="checkbox" data-ma-on="${i}" ${c.on ? 'checked' : ''}><i style="background:${MA_COLORS[i]}"></i>显示</label>
      <span>MA</span><input type="number" data-ma-n="${i}" value="${c.n}" min="2" max="250" step="1">
    </div>`).join('')}
    <div class="ma-set-f"><button data-ma-reset>恢复默认</button><button data-ma-done>完成</button></div>`;
}

function applyMaFromPanel() {
  const el = $('#maSetPanel');
  if (!el) return;
  const cfg = getMaConfig().map((c, i) => {
    const nEl = el.querySelector(`[data-ma-n="${i}"]`);
    const onEl = el.querySelector(`[data-ma-on="${i}"]`);
    let n = Math.round(Number(nEl && nEl.value));
    if (!(n >= 2 && n <= 250)) n = c.n;
    return { n, on: !!(onEl && onEl.checked) };
  });
  saveMaConfig(cfg);
  renderMaSetPanel();
  if (modalData && ['day', 'week', 'month'].includes(modalPeriod)) renderModalChart();
}

function disposeChart() {
  if (lwcStopHoverCleanup) {
    lwcStopHoverCleanup();
    lwcStopHoverCleanup = null;
  }
  if (lwcTradeHoverCleanup) {
    lwcTradeHoverCleanup();
    lwcTradeHoverCleanup = null;
  }
  if (lwcResizeObserver) {
    lwcResizeObserver.disconnect();
    lwcResizeObserver = null;
  }
  if (lwcChart) {
    try { lwcChart.remove(); } catch (err) { /* 已移除 */ }
    lwcChart = null;
  }
  lwcSeries = null;
  lwcVolMap = new Map();
  lwcPrevClose = new Map();
  lwcMaValues = new Map();
  lwcLegend = null;
}

function lwcTimeToText(time) {
  if (typeof time === 'string') return time;
  if (typeof time === 'number') {
    const d = new Date(time * 1000);
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  if (time && time.year) return `${time.year}-${String(time.month).padStart(2, '0')}-${String(time.day).padStart(2, '0')}`;
  return '';
}

// 十字光标返回的 time 可能是字符串、BusinessDay 对象或时间戳，统一转成 'YYYY-MM-DD' 作为键
function lwcTimeKey(t) {
  if (typeof t === 'string') return t;
  if (t && typeof t === 'object' && t.year) {
    return `${t.year}-${String(t.month).padStart(2, '0')}-${String(t.day).padStart(2, '0')}`;
  }
  return String(t == null ? '' : t);
}

// 行情快照所属交易日（'YYYY-MM-DD'）：优先 ts（YYYYMMDDHHmmss），其次 quoteDate
//   用于保证「日K最后一根」与右上角现价的昨收/涨跌幅同一口径（非交易日、盘前行情仍属上一交易日）
function quoteTradeDay(data) {
  const q = data && data.quote;
  const pick = (raw) => {
    const s = String(raw || '').replace(/[^0-9]/g, '');
    return s.length >= 8 ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : '';
  };
  return pick(q && q.ts) || pick(q && q.quoteDate) || '';
}

// 丢弃「幽灵日K」：行情仍停留在上一交易日时按系统当天追加，会生成一根与上一根 OHLC / 成交量
// 完全相同的重复 bar —— 该根「昨收 = 自身收盘」，十字光标涨跌幅 / 涨跌额必然恒为 +0.00%，
// 与右上角现价涨跌幅口径冲突。判定条件：末根日期晚于行情交易日，且与上一根数据完全一致
function dropPhantomBar(rows, data) {
  const qday = quoteTradeDay(data);
  const n = rows.length;
  if (!qday || n < 2) return rows;
  const last = rows[n - 1];
  const bar = rows[n - 2];
  if (!last || !bar || !(String(last.date) > qday)) return rows;
  const same = ['open', 'high', 'low', 'close', 'volume'].every((k) => Number(last[k]) === Number(bar[k]));
  return same ? rows.slice(0, -1) : rows;
}

function setCandleInfo(text, o, point) {
  const el = $('#candleInfo');
  if (!el) return;
  if (!o) {
    el.innerHTML = text || '滚轮 / 双指缩放 · 拖拽平移 · 悬停查看明细';
    hideKlineTip();
    return;
  }
  if (o.close == null) {
    el.innerHTML = `<b>${esc(lwcTimeToText(o.time))}</b>价格 ${n2(o.value)}`;
    scheduleKlineTip(o, point);
    return;
  }
  // 涨跌幅按「收盘 vs 昨收」计算；首根K线无昨收时不臆造涨跌幅，显示 --
  const key = lwcTimeKey(o.time);
  const prev = lwcPrevClose.get(key);
  const chgText = prev && prev > 0
    ? `<span class="${cls(((o.close - prev) / prev) * 100)}">${pctTxt(((o.close - prev) / prev) * 100)}</span>`
    : '<span class="flat">--</span>';
  const vol = lwcVolMap.get(key);
  el.innerHTML = `<b>${esc(lwcTimeToText(o.time))}</b>开 ${n2(o.open)} · 高 ${n2(o.high)} · 低 ${n2(o.low)} · 收 ${n2(o.close)}
    ${chgText}${vol ? ` · 量 ${(vol / 1e4).toFixed(1)} 万手` : ''}`;
  scheduleKlineTip(o, point);
}

// 指针在图上移动时先不弹框：停留超过 260ms 才显示，避免遮挡 K 线走势
function scheduleKlineTip(o, point) {
  if (klineTipClosed) {
    hideKlineTip();
    return;
  }
  const key = lwcTimeKey(o.time);
  if (key !== klineTipKey) {
    klineTipKey = key;
    clearTimeout(klineTipTimer);
    hideKlineTip();
    klineTipTimer = setTimeout(() => {
      if (!klineTipClosed) (o.close == null ? showMinuteTip : showKlineTip)(o, point);
    }, 260);
    return;
  }
  // 同一根 K 线上移动：只在已显示时跟着移动，不打断阅读
  const tip = document.getElementById('klineTip');
  if (tip && tip.style.display === 'block') placeKlineTip(tip, point);
}

function closeKlineTip() {
  klineTipClosed = true;
  clearTimeout(klineTipTimer);
  klineTipKey = null;
  hideKlineTip();
}

// 十字光标信息弹框（参考东方财富桌面版）：股价 / 涨跌幅 / 振幅 / 成交量 / 换手率 / 成交额
function ensureKlineTip() {
  const box = $('#stockChart');
  if (!box) return null;
  let tip = document.getElementById('klineTip');
  if (!tip || !box.contains(tip)) {
    tip = document.createElement('div');
    tip.id = 'klineTip';
    tip.className = 'kline-tip';
    tip.addEventListener('click', (e) => {
      if (e.target && e.target.classList.contains('kt-close')) closeKlineTip();
    });
    box.appendChild(tip);
  }
  return tip;
}

function hideKlineTip() {
  const tip = document.getElementById('klineTip');
  if (tip) tip.style.display = 'none';
}

function placeKlineTip(tip, point) {
  const box = $('#stockChart');
  if (!box) return;
  const bw = box.clientWidth || 600;
  const bh = box.clientHeight || 380;
  let x = point ? point.x + 16 : 10;
  let y = point ? point.y + 14 : 10;
  const tw = tip.offsetWidth || 210;
  const th = tip.offsetHeight || 170;
  if (x + tw > bw - 8) x = Math.max(8, (point ? point.x : bw) - tw - 16);
  if (y + th > bh - 8) y = Math.max(8, bh - th - 8);
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
}

function ktRow(k, v, tone) {
  return `<span class="kt-k">${esc(k)}</span><span class="kt-v ${tone || ''}">${v}</span>`;
}

function showKlineTip(o, point) {
  const tip = ensureKlineTip();
  if (!tip || !o || o.close == null) return;
  const key = lwcTimeKey(o.time);
  const prev = lwcPrevClose.get(key);
  const vol = lwcVolMap.get(key);
  const chg = prev > 0 ? ((o.close - prev) / prev) * 100 : null;
  const chgAmt = prev > 0 ? o.close - prev : null;
  const amp = prev > 0 ? ((o.high - o.low) / prev) * 100 : null;
  const turnover = lwcFloatShares && vol ? (vol * 10000 / lwcFloatShares) : null;
  const amount = vol ? vol * 100 * ((o.high + o.low + o.close) / 3) : null;
  const tone = chg == null ? 'flat' : cls(chg);
  tip.innerHTML = `<button class="kt-close" type="button" aria-label="关闭">×</button>
    <div class="kt-date">${esc(lwcTimeToText(o.time))}${modalPeriod === 'day' ? '' : modalPeriod === 'week' ? ' · 周K' : ' · 月K'}</div>
    <div class="kt-grid">
      ${ktRow('开盘', n2(o.open))}${ktRow('最高', n2(o.high), 'up')}
      ${ktRow('收盘', n2(o.close), tone)}${ktRow('最低', n2(o.low), 'down')}
      ${ktRow('涨跌幅', chg == null ? '--' : pctTxt(chg), tone)}${ktRow('涨跌额', chgAmt == null ? '--' : `${chgAmt >= 0 ? '+' : ''}${n2(chgAmt)}`, tone)}
      ${ktRow('振幅', amp == null ? '--' : `${n2(amp)}%`)}${ktRow('成交量', vol ? `${(vol / 1e4).toFixed(2)} 万手` : '--')}
      ${ktRow('换手率', turnover == null ? '--' : `${n2(turnover)}%（估）`)}${ktRow('成交额', amount == null ? '--' : `${cny(amount)}（估）`)}
    </div>`;
  tip.style.display = 'block';
  placeKlineTip(tip, point);
}

function showMinuteTip(o, point) {
  const tip = ensureKlineTip();
  if (!tip || !o) return;
  const m = modalData && modalData.minute;
  const prev = m && m.prevClose;
  const chg = prev > 0 ? ((o.value - prev) / prev) * 100 : null;
  const vol = lwcVolMap.get(String(o.time));
  tip.innerHTML = `<button class="kt-close" type="button" aria-label="关闭">×</button>
    <div class="kt-date">${esc(lwcTimeToText(o.time))} · 分时</div>
    <div class="kt-grid">
      ${ktRow('价格', n2(o.value), chg == null ? 'flat' : cls(chg))}${ktRow('涨跌幅', chg == null ? '--' : pctTxt(chg), chg == null ? 'flat' : cls(chg))}
      ${ktRow('昨收', prev ? n2(prev) : '--')}${ktRow('分钟量', vol != null ? `${(vol / 1e4).toFixed(2)} 万手` : '--')}
    </div>`;
  tip.style.display = 'block';
  placeKlineTip(tip, point);
}

/* ---------------- 条件单止损止盈线（出手池 / 模拟交易持仓） ---------------- */
// 由出手池信号（击球区 zonePx / 防守线 defense）或交易记录（buyPrice/actionLow/trailLine）构造条件线
// 已有动态止盈线时只保留该线（破位/小亏不再标注）；尚未出现浮盈时才显示破位/小亏两条
// 结构起点（大阳线）日期：优先对象自带，其次按代码回查模拟交易记录里最近一笔带 bigDate 的
// 用途：从挂单/提醒跳转 K 线时补回「大阳」参考标记（部分战法/账户对象不带该字段）
function bigDateFor(code, own) {
  if (own) return String(own);
  const norm = normCode(code);
  if (!norm) return null;
  const t = S.trades || {};
  let best = null;
  for (const x of [...(t.closed || []), ...(t.open || [])]) {
    if (!x.bigDate || normCode(x.code) !== norm) continue;
    const by = String(x.buyDate || '');
    if (!best || by > best.by) best = { big: String(x.bigDate), by };
  }
  return best ? best.big : null;
}

function stopLinesFrom(x) {
  const strategy = x.strategyName || '涨停回调战法';
  const sanyinSig = x.strategyId === 'sanyin' && x.zonePx != null; // 三阴出手池信号：买入价＝击球区，防守线＝大阳线最低价
  const buy = x.buyPrice != null ? Number(x.buyPrice)
    : sanyinSig ? Number(x.zonePx)
      : (x.actionClose != null ? Number(x.actionClose) : null);
  const low = sanyinSig ? Number(x.defense)
    : (x.actionLow != null ? Number(x.actionLow) : null);
  if (buy == null || !(buy > 0) || low == null || !(low > 0)) return null;
  const R = (S.trades && S.trades.rules) || { stopPct: -5, trailPct: 0.7 };
  const trail = x.trailLine != null ? Number(x.trailLine) : null;
  if (trail != null && trail > 0) {
    const peak = x.peakPct != null ? `+${n2(x.peakPct)}%` : '--';
    return [{
      price: +trail.toFixed(2),
      color: '#fbbf24',
      label: '移动止盈',
      strategy,
      reason: `最高理论浮盈（已收盘且收盘价高于成本的 K 线最高点）${peak} → 动态止盈线 = 成本 + 理论浮盈 × 回撤比例（越涨越紧：浮盈 <10% 回吐 15%、10~30% 回吐 8%、>30% 回吐 2%，随峰值只升不降）；盘中冲高回落或跳空低开低走跌破该线 → 卖出锁利。未产生浮盈时不存在止盈线，一律按止损位处理；已有动态止盈线后不再显示破位/小亏止损线`
    }];
  }
  // 连续跌停：短线套利次日必卖，不设止损/止盈线
  if (x.strategyId === 'limitdown') return null;
  // 涨停回调战法已去除小亏止损：只显示破位止损线
  const isSanyin = !x.strategyId || x.strategyId === 'sanyin';
  if (isSanyin) {
    return [
      { price: +low.toFixed(2), color: '#fb7185', label: '破位止损', strategy, reason: `防守线＝大阳线最低价 ${n2(low)}：盘中跌破超过 7%（即跌破 ${n2(low * 0.93)}）→ 条件单当场卖出，跳空低开按开盘价成交；未达 7% 则收盘跌破且未收回 → 击球区失守、手法被证伪，条件单触发卖出（买入价约 ${buy != null ? n2(buy) : '--'}）；涨停回调战法不设小亏止损` }
    ];
  }
  const small = +(buy * (1 + R.stopPct / 100)).toFixed(2);
  return [
    { price: +low.toFixed(2), color: '#fb7185', label: '破位止损', strategy, reason: `盘中最低价跌破出手阳线最低价 ${n2(low)}：跌破超过 7%（即跌破 ${n2(low * 0.93)}）→ 条件单当场卖出，跳空低开按开盘价成交；未达 7% 则收盘确认后卖出` },
    { price: small, color: '#34d399', label: '小亏止损', strategy, reason: `盘中触及 ${R.stopPct}% 止损价 ${n2(small)} → 舍不得亏小钱就会亏大钱，条件单盘中触发立即止损` }
  ];
}

// 模拟交易买卖点：返回该股票在全历史回放中的所有买入/卖出标记（同一股票可能多笔）
// 附带每笔交易的结构起点大阳标记（side 'Y'）：大阳 → B 买入 → S 卖出 完整链路一一对应
function tradeMarksFor(code) {
  const t = S.trades || {};
  const all = [...(t.closed || []), ...(t.open || [])];
  const marks = [];
  const seenBig = new Set();
  const norm = (c) => String(c || '').toLowerCase().replace(/[^0-9]/g, ''); // 兼容 sh600171 / SH600171 / 600171
  const want = norm(code);
  // 模拟账户实际成交集合：用于标注 B/S 标记是「模拟已买入」还是「仅信号回放未成交」
  const accFilled = new Set();
  for (const a of (t.accounts || [])) {
    const sid = a.id || 'sanyin';
    for (const h of a.holdings || []) accFilled.add(`${sid}|${norm(h.code)}|${h.buyDate || ''}`);
    for (const tr of a.trades || []) accFilled.add(`${sid}|${norm(tr.code)}|${tr.buyDate || ''}`);
  }
  for (const x of all) {
    if (!want || norm(x.code) !== want) continue;
    const strategy = x.strategyName || '涨停回调战法';
    const strategyId = x.strategyId || 'sanyin';
    const filled = accFilled.has(`${strategyId}|${norm(x.code)}|${x.buyDate || ''}`);
    if (x.bigDate && !seenBig.has(String(x.bigDate))) {
      seenBig.add(String(x.bigDate));
      marks.push({ time: String(x.bigDate), side: 'Y', price: null, strategy, strategyId, reason: '', exit: null, buyDate: x.buyDate, filled });
    }
    if (x.buyDate) marks.push({ time: String(x.buyDate), side: 'B', price: x.buyPrice, strategy, strategyId, reason: x.buyReason || '', exit: null, grade: x.grade, sigBody: x.sigBody, sigVolX: x.sigVolX, buyMode: x.buyMode || null, actionLow: x.actionLow != null ? x.actionLow : null, defend: x.defend != null ? x.defend : null, bigDate: x.bigDate || null, filled });
    if (x.sellDate) marks.push({ time: String(x.sellDate), side: 'S', price: x.sellPrice, strategy, strategyId, reason: x.sellReason || '', exit: x.exit || null, trailLine: x.trailLine != null ? x.trailLine : null, peakPct: x.peakPct != null ? x.peakPct : null, actionLow: x.actionLow != null ? x.actionLow : null, holdDays: x.holdDays != null ? x.holdDays : null, filled });
  }
  return marks.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
}

// —— K 线买卖标记提示：统一为「触发时间 / 成交价 / 触发条件 / 精简说明」——
const markTriggerSeg = (reason) => {
  const s = String(reason || '').trim();
  if (!s) return '';
  const tail = s.split('→').pop();
  return tail.split('；')[0].replace(/\s+/g, ' ').trim();
};
const markBuyTime = (m) => {
  const d = m.time || '';
  if (m.buyMode === 'open') return `${d} 09:30 开盘（开盘价成交）`;
  if (m.buyMode === 'zone') return `${d} 盘中（条件单回落触发）`;
  if (m.buyMode === 'close') return m.strategyId === 'yaogu' ? `${d} 14:45 尾盘（封板确认后按收盘价）` : `${d} 收盘（按收盘价成交）`;
  return d;
};
const markSellTime = (m) => {
  const d = m.time || '';
  if (m.exit === 'trailStop' || m.exit === 'stop') return `${d} 盘中（条件单触发）`;
  if (m.exit === 'break' && m.actionLow != null && m.sellPrice != null && Number(m.sellPrice) <= +(Number(m.actionLow) * 0.93).toFixed(2)) return `${d} 盘中（深跌破位条件单触发）`;
  if (m.exit === 'break' || m.exit === 'boardBreak') return `${d} 收盘（收盘确认破位）`;
  if (m.exit === 'time') return `${d} 收盘（时间止损）`;
  if (m.exit === 'nextOpen') return `${d} 09:30 开盘（次日高开卖出）`;
  if (m.exit === 'nextRed' || m.exit === 'nextLow') return `${d} 盘中（次日卖出）`;
  return d;
};
const markBuySummary = (m) => {
  if (m.strategyId === 'sanyin') {
    const zone = m.defend != null ? `击球区 ${n2(m.defend)}` : '击球区';
    const low = m.actionLow != null ? `，大阳线最低 ${n2(m.actionLow)} 为防守` : '';
    const how = m.buyMode === 'open' ? '开盘价已落入击球区 → 开盘即成交'
      : m.buyMode === 'zone' ? '开盘价在击球区上方 → 盘中回落触及，条件单成交'
      : '尾盘按收盘价成交';
    return `${how}（${zone}${low}）`;
  }
  const seg = markTriggerSeg(m.reason);
  if (seg) return seg;
  return m.strategyId === 'yaogu' ? '首板启动涨停后回调企稳，今日再度涨停突破 → 尾盘确认封板买入' : '结构条件成立，按收盘价买入';
};
const markSellSummary = (m, cond) => {
  const px = m.price != null ? n2(m.price) : '--';
  if (m.exit === 'trailStop') {
    const peak = m.peakPct != null ? `浮盈峰值 +${n2(m.peakPct)}%` : '浮盈回撤';
    const line = m.trailLine != null ? `，跌破移动止盈线 ${n2(m.trailLine)} 且收盘未收复` : '，跌破移动止盈线且收盘未收复';
    return `${peak}${line} → 按 ${px} 锁利`;
  }
  if (m.exit === 'time') return `持有 ${m.holdDays != null ? m.holdDays : '满'} 日仍未盈利 → 时间止损，按 ${px} 卖出`;
  if (m.exit === 'break') {
    const line = m.actionLow != null ? Number(m.actionLow) : null;
    const trig = line != null ? +(line * 0.93).toFixed(2) : null;
    if (line != null && m.sellPrice != null && Number(m.sellPrice) <= trig) {
      return `盘中跌破防守位 ${n2(line)} 超过 7%（触发价 ${n2(trig)}）→ 条件单盘中触发，按 ${px} 止损`;
    }
    return (line != null ? `防守位 ${n2(line)} 未跌破 7%，收盘仍未收回` : '收盘跌破防守位未收回') + ` → 按 ${px} 止损`;
  }
  if (m.exit === 'boardBreak') return (m.actionLow != null ? `收盘跌破首板最低价 ${n2(m.actionLow)}` : '收盘跌破首板最低价') + ` → 按 ${px} 止损`;
  if (m.exit === 'stop') return `盘中触及小亏止损线 → 按 ${px} 止损`;
  const seg = markTriggerSeg(m.reason);
  return seg || `${cond}，按 ${px} 卖出`;
};

// 买卖点悬停：鼠标靠近 B/S 标记时显示「战法 + 触发信号理由」
function bindTradeMarkHover(chart, series, marks, rows) {
  const box = $('#stockChart');
  if (!box) return;
  const rowMap = new Map(rows.map((r) => [String(r.date), r]));
  const tip = document.createElement('div');
  tip.className = 'stop-tip trade-tip';
  box.appendChild(tip);
  const exitText = (S.trades && S.trades.exitText) || {};
  const onMove = (e) => {
    const rect = box.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    let hit = null;
    let best = 20;
    for (const m of marks) {
      const row = rowMap.get(m.time);
      if (!row) continue;
      let px = null;
      let py = null;
      try {
        px = chart.timeScale().timeToCoordinate(m.time);
        // 标记锚点：B 在当日最低价下方、S 在最高价上方（与图上箭头位置大致对齐）
        py = series.priceToCoordinate(m.side === 'B' ? row.low : row.high);
      } catch (err) { px = null; }
      if (px == null || py == null) continue;
      const ay = py + (m.side === 'B' ? 14 : -14);
      const d = Math.hypot(px - mx, ay - my);
      if (d <= best) { best = d; hit = m; }
    }
    if (!hit) { tip.style.display = 'none'; return; }
    let color = '#f43f5e';
    let head = '';
    let body = '';
    let badge = '';
    const kv = (k, v, clsName) => `<div class="tip-kv"><span>${esc(k)}</span><b class="${clsName || ''}">${v}</b></div>`;
    if (hit.side === 'Y') {
      // 结构起点大阳：动态计算当日涨幅 / 量能倍数 / 防守位
      const row = rowMap.get(hit.time);
      const idx = rows.findIndex((r) => String(r.date) === hit.time);
      const prev = idx > 0 ? rows[idx - 1] : null;
      const pct = prev && prev.close > 0 ? ((row.close - prev.close) / prev.close) * 100 : null;
      const avgVol = idx >= 60 ? rows.slice(idx - 60, idx).reduce((s, r) => s + (r.volume || 0), 0) / 60 : null;
      const volX = avgVol ? row.volume / avgVol : null;
      head = `大阳 · ${hit.strategy}（结构起点）`;
      color = '#f5c542';
      body = kv('触发时间', `${esc(hit.time)} 收盘（大阳线确认）`)
        + kv('当日表现', `${pct != null ? (pct >= 0 ? '+' : '') + pct.toFixed(2) : '--'}% · 收 ${n2(row.close)} · 量能 ${volX != null ? volX.toFixed(1) : '--'}×60日均量`)
        + kv('防守位', `大阳线最低 ${n2(row.low)}`)
        + `<div class="tip-desc" style="--trc:#f5c542">后续回调进入击球区后触发买入（见 B 标记）</div>`;
    } else if (hit.side === 'B') {
      color = hit.grade === 'weak' ? '#f59e0b' : '#f43f5e';
      head = `B 买入 · ${hit.strategy}`;
      badge = hit.filled === false ? '未成交·仅信号回放' : hit.filled ? '模拟已买入' : '';
      body = kv('触发时间', esc(markBuyTime(hit)))
        + kv('成交价', n2(hit.price), 'num')
        + kv('触发条件', esc(buyCondName(hit)))
        + `<div class="tip-desc" style="--trc:${color}">${esc(markBuySummary(hit))}</div>`;
    } else {
      const cond = sellCondName(hit.exit, exitText);
      head = `S 卖出 · ${hit.strategy}`;
      color = '#10b981';
      badge = hit.filled === false ? '未成交·仅信号回放' : hit.filled ? '模拟已成交' : '';
      body = kv('触发时间', esc(markSellTime(hit)))
        + kv('成交价', n2(hit.price), 'num')
        + kv('触发条件', esc(cond))
        + `<div class="tip-desc" style="--trc:${color}">${esc(markSellSummary(hit, cond))}</div>`;
    }
    tip.innerHTML = `<b><i style="background:${color}"></i>${esc(head)}${badge ? `<span class="tip-badge${hit.filled === false ? ' warn' : ''}">${esc(badge)}</span>` : ''}</b>${body}`;
    tip.style.display = 'block';
    const tw = tip.offsetWidth || 260;
    tip.style.left = `${Math.min(Math.max(mx - tw / 2, 8), Math.max(box.clientWidth - tw - 8, 8))}px`;
    tip.style.top = `${Math.max(my - tip.offsetHeight - 14, 4)}px`;
  };
  const onLeave = () => { tip.style.display = 'none'; };
  box.addEventListener('mousemove', onMove);
  box.addEventListener('mouseleave', onLeave);
  lwcTradeHoverCleanup = () => {
    box.removeEventListener('mousemove', onMove);
    box.removeEventListener('mouseleave', onLeave);
    tip.remove();
  };
}

const parseStopLines = (s) => {
  if (!s) return null;
  try {
    const a = JSON.parse(s);
    return Array.isArray(a) && a.length ? a : null;
  } catch (err) {
    return null;
  }
};

// 悬停 K 线图上的条件线：命中（±6px）显示点位值与设置理由
function bindStopLineHover(series, lines) {
  const box = $('#stockChart');
  if (!box) return;
  const tip = document.createElement('div');
  tip.className = 'stop-tip';
  box.appendChild(tip);
  const onMove = (e) => {
    const rect = box.getBoundingClientRect();
    const y = e.clientY - rect.top;
    const x = e.clientX - rect.left;
    let hit = null;
    for (const L of lines) {
      let cy = null;
      try { cy = series.priceToCoordinate(L.price); } catch (err) { cy = null; }
      if (cy != null && Math.abs(cy - y) <= 6) { hit = L; break; }
    }
    if (!hit) { tip.style.display = 'none'; return; }
    tip.innerHTML = `<b><i style="background:${hit.color}"></i>${esc(hit.label)}${hit.strategy ? ` · ${esc(hit.strategy)}` : ''}</b>
      ${tradeReasonHtml('S', hit.label, hit.price, hit.reason)}`;
    tip.style.display = 'block';
    const tw = tip.offsetWidth || 240;
    tip.style.left = `${Math.min(Math.max(x - tw / 2, 8), Math.max(box.clientWidth - tw - 8, 8))}px`;
    tip.style.top = `${Math.max(y - tip.offsetHeight - 14, 4)}px`;
  };
  const onLeave = () => { tip.style.display = 'none'; };
  box.addEventListener('mousemove', onMove);
  box.addEventListener('mouseleave', onLeave);
  lwcStopHoverCleanup = () => {
    box.removeEventListener('mousemove', onMove);
    box.removeEventListener('mouseleave', onLeave);
    tip.remove();
  };
}

// 双击日K：载入该日分时并在弹窗内切到分时视图（当日 1 分钟；更早降级为 5/15/30/60 分钟）
async function openDayMinute(date) {
  const code = (modalData && (modalData.code || (modalData.quote && modalData.quote.code))) || stockLiveCode;
  if (!code) return;
  setCandleInfo('', null);
  setCandleInfo(`正在加载 ${date} 分时走势…`);
  try {
    const d = await api(`/api/minutes?code=${code}&date=${date}`);
    if (!d || !d.points || d.points.length < 2) {
      setCandleInfo(`${date} 分时不可用：${(d && d.note) || '该日无分钟数据'}`);
      return;
    }
    modalData.minute = { date: d.date, gran: d.gran, prevClose: d.prevClose, points: d.points, historical: true };
    modalPeriod = 'minute';
    $$('#periodTabs button').forEach((b) => b.classList.toggle('on', b.dataset.period === 'minute'));
    renderModalChart();
  } catch (err) {
    setCandleInfo(`${date} 分时加载失败：${err.message}`);
  }
}

// 买卖标记战法筛选下拉：按该股交易标记 / 止盈止损线所属战法动态生成选项
function renderMarkFilter(strategies) {
  const wrap = $('#markFilterWrap');
  const sel = $('#markFilter');
  if (!wrap || !sel) return;
  if (!strategies.length || !['day', 'minute'].includes(modalPeriod)) {
    wrap.hidden = true;
    return;
  }
  wrap.hidden = false;
  if (lwcMarkStrategy !== 'all' && !strategies.includes(lwcMarkStrategy)) lwcMarkStrategy = 'all';
  const key = strategies.join('|');
  if (sel.dataset.opts !== key) {
    sel.innerHTML = `<option value="all">全部战法</option>${strategies.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('')}`;
    sel.dataset.opts = key;
  }
  sel.value = lwcMarkStrategy;
}

function renderModalChart() {
  const box = $('#stockChart');
  const legend = $('#stockLegend');
  if (!modalData || !box) return;
  if (typeof LightweightCharts === 'undefined') {
    box.innerHTML = '<div class="chart-loading">图表库未加载，请刷新页面重试</div>';
    return;
  }
  // 定时刷新重绘前保存当前缩放范围，重绘后恢复，避免每分钟刷新打断浏览
  let prevRange = null;
  if (lwcChart && modalPeriod !== 'minute') {
    try { prevRange = lwcChart.timeScale().getVisibleLogicalRange(); } catch (e) { prevRange = null; }
  }
  disposeChart();
  lwcRows = [];
  lwcMinuteMarkers = null; // 重绘前释放上一张分时图的标记
  box.innerHTML = '';
  klineTipClosed = false; // 重新打开或切换标的时恢复弹框
  klineTipKey = null;
  clearTimeout(klineTipTimer);
  const height = window.innerWidth <= 640 ? 300 : 380;
  const chart = LightweightCharts.createChart(box, { ...CHART_OPTS, width: box.clientWidth || 900, height });
  lwcChart = chart;
  // 买卖标记战法筛选：选项来自该股全部交易标记 + 条件止损线所属战法
  const markStrategies = [];
  const addMarkStrategy = (name) => { if (name && !markStrategies.includes(name)) markStrategies.push(name); };
  (lwcTradeMarks || []).forEach((m) => addMarkStrategy(m.strategy));
  (lwcStopLines || []).forEach((L) => addMarkStrategy(L && L.strategy));
  renderMarkFilter(markStrategies);

  if (modalPeriod === 'minute') {
    const m = modalData.minute;
    const pts = (m && m.points) || [];
    if (pts.length < 2) {
      // 兜底：/api/stock 里的分时可能抓取失败（为空），改用 /api/minutes 重新取当日分时
      const fCode = (modalData && (modalData.code || (modalData.quote && modalData.quote.code))) || stockLiveCode;
      const fToday = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
      if (fCode && !(m && m._fromApi)) {
        api(`/api/minutes?code=${fCode}&date=${fToday}`)
          .then((d) => {
            if (d && d.points && d.points.length >= 2) {
              modalData.minute = { date: d.date, gran: d.gran, prevClose: d.prevClose, points: d.points, _fromApi: true };
              if (modalPeriod === 'minute') renderModalChart();
            } else {
              box.innerHTML = `<div class="chart-loading">暂无分时数据（${esc((d && d.note) || '该日无分钟数据')}）</div>`;
            }
          })
          .catch((err) => { box.innerHTML = `<div class="chart-loading">暂无分时数据（${esc(err.message)}）</div>`; });
        return;
      }
      box.innerHTML = '<div class="chart-loading">暂无分时数据（可能非交易日）</div>';
      return;
    }
    const base = /^\d{4}-\d{2}-\d{2}$/.test(m.date || '') ? m.date : new Date().toISOString().slice(0, 10);
    const [by, bm, bd] = base.split('-').map(Number);
    const line = [];
    const vols = [];
    let prevVol = 0;
    pts.forEach((p) => {
      if (!p.price) return;
      const [hh, mi] = String(p.t).split(':').map(Number);
      if (!Number.isFinite(hh) || !Number.isFinite(mi)) return;
      // 北京时间 UTC+8，手动换算避免部分移动端无法解析带时区的字符串
      const ts = Math.floor(Date.UTC(by, bm - 1, bd, hh - 8, mi) / 1000);
      if (!Number.isFinite(ts)) return;
      line.push({ time: ts, value: p.price });
      const dv = Math.max(0, p.vol - prevVol);
      prevVol = p.vol;
      lwcVolMap.set(String(ts), dv);
      vols.push({ time: ts, value: dv, color: p.price >= (m.prevClose || p.price) ? 'rgba(244,63,94,.55)' : 'rgba(16,185,129,.55)' });
    });
    if (line.length < 2) {
      box.innerHTML = '<div class="chart-loading">分时数据不足，暂无法绘图</div>';
      return;
    }
    const area = chart.addSeries(LightweightCharts.AreaSeries, {
      lineColor: '#22d3ee', topColor: 'rgba(34,211,238,.28)', bottomColor: 'rgba(34,211,238,0)',
      lineWidth: 2, priceLineVisible: false, lastValueVisible: true,
      priceFormat: { type: 'price', precision: 2, minMove: 0.01 }
    });
    area.setData(line);
    // 该日的模拟交易买卖点：在分时曲线上标 B/S，并把买入理由带出来（悬停显示）
    const mDate = String(m.date || '');
    const mCode = (modalData && (modalData.code || (modalData.quote && modalData.quote.code))) || stockLiveCode;
    const allDayMarks = mCode && mDate ? tradeMarksFor(mCode).filter((x) => x.time === mDate) : [];
    const dayMarks = lwcMarkStrategy === 'all' ? allDayMarks : allDayMarks.filter((x) => x.strategy === lwcMarkStrategy);
    const buys = dayMarks.filter((x) => x.side === 'B');
    const sells = dayMarks.filter((x) => x.side === 'S');
    const findTs = (price, below) => {
      if (price != null) {
        const hit = line.find((p) => (below ? p.value <= price : p.value >= price));
        if (hit) return hit.time;
      }
      return line.length ? line[0].time : null;
    };
    const minMarkers = [];
    for (const b of buys) {
      const ts = findTs(b.price, true);
      if (ts != null) minMarkers.push({ time: ts, position: 'belowBar', color: '#22d3ee', shape: 'arrowUp', text: `B ${b.price != null ? Number(b.price).toFixed(2) : ''}`, _mk: b });
    }
    for (const s of sells) {
      const ts = findTs(s.price, false);
      if (ts != null) minMarkers.push({ time: ts, position: 'aboveBar', color: '#f43f5e', shape: 'arrowDown', text: `S ${s.price != null ? Number(s.price).toFixed(2) : ''}`, _mk: s });
    }
    if (minMarkers.length) {
      minMarkers.sort((a, b) => a.time - b.time);
      const plain = minMarkers.map(({ _mk, ...rest }) => rest);
      try {
        // v5 用 createSeriesMarkers（series.setMarkers 已移除）；旧版回退 setMarkers
        if (typeof LightweightCharts.createSeriesMarkers === 'function') {
          lwcMinuteMarkers = LightweightCharts.createSeriesMarkers(area, plain);
        } else if (typeof area.setMarkers === 'function') {
          area.setMarkers(plain);
        }
      } catch (e) {}
    }
    if (m.prevClose) area.createPriceLine({ price: m.prevClose, color: '#5d6b81', lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: '昨收' });
    const vol = chart.addSeries(LightweightCharts.HistogramSeries, { priceFormat: { type: 'volume' }, priceScaleId: '' });
    chart.priceScale('').applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
    vol.setData(vols);
    chart.timeScale().applyOptions({ timeVisible: true, secondsVisible: false });
    lwcSeries = { area, vol };
    chart.subscribeCrosshairMove((param) => {
      if (!param || !param.time || !param.point) {
        setCandleInfo(minMarkers.length ? '分时走势 · 箭头处为模拟交易买卖点（悬停查看理由）' : '分时走势 · 滚轮 / 双指缩放 · 拖拽平移');
        return;
      }
      // 悬停在 B/S 标记附近 → 直接显示该笔交易的理由
      const near = minMarkers.find((k) => Math.abs(Number(k.time) - Number(param.time)) <= 120);
      if (near && near._mk) {
        const mk = near._mk;
        const isBuy = mk.side === 'B';
        const cond = isBuy ? buyCondName(mk) : sellCondName(mk.exit, (S.trades && S.trades.exitText) || {});
        const fillNote = mk.filled === false ? ' · 模拟未成交（仅信号回放）' : mk.filled ? ' · 模拟已成交' : '';
        const timeTxt = isBuy ? markBuyTime(mk) : markSellTime(mk);
        const summary = isBuy ? markBuySummary(mk) : markSellSummary(mk, cond);
        setCandleInfo(`${isBuy ? 'B 买入' : 'S 卖出'} · ${mk.strategy || ''}${fillNote} · ${cond} · 触发 ${timeTxt} · 价 ${mk.price != null ? n2(mk.price) : '--'} · ${summary}`);
        return;
      }
      const d = param.seriesData.get(area);
      setCandleInfo('', d ? { time: param.time, value: d.value } : null, param.point);
    });
    chart.timeScale().fitContent();
    legend.innerHTML = `<span>${esc(m.date || '当日')} · <b style="color:#22d3ee">${esc(m.gran || '分时')}</b> · 昨收 <b class="num">${m.prevClose ? m.prevClose.toFixed(2) : '--'}</b></span>
      <span>最新 <b class="num">${line.length ? line[line.length - 1].value.toFixed(2) : '--'}</b></span>
      <span>分时区间 <b class="num">${line.length ? Math.min(...line.map((p) => p.value)).toFixed(2) + ' ~ ' + Math.max(...line.map((p) => p.value)).toFixed(2) : '--'}</b></span>
      <span style="color:#6f8199">双击日K可回看任一日分时</span>`;
    if (minMarkers.length) {
      const parts = [];
      buys.forEach((b) => parts.push(`<span style="color:#fb7185;background:rgba(251,113,133,.12);padding:2px 6px;border-radius:5px">${esc(tradeReasonText('B', buyCondName(b), b.price, b.strategy || ''))}</span>`));
      sells.forEach((s) => parts.push(`<span style="color:#34d399;background:rgba(52,211,153,.12);padding:2px 6px;border-radius:5px">${esc(tradeReasonText('S', sellCondName(s.exit), s.price, s.strategy || ''))}</span>`));
      legend.innerHTML += parts.join(' ');
    }
  } else {
    let rows = modalData[modalPeriod] || [];
    if (modalPeriod === 'day') rows = dropPhantomBar(rows, modalData);
    lwcRows = rows;
    if (rows.length < 2) {
      box.innerHTML = '<div class="chart-loading">暂无K线数据</div>';
      return;
    }
    const candles = rows.map((r, i) => {
      if (i > 0 && rows[i - 1].close > 0) lwcPrevClose.set(String(r.date), rows[i - 1].close);
      return { time: r.date, open: r.open, high: r.high, low: r.low, close: r.close };
    });
    // 日K最后一根与右上角现价同一口径：行情快照正是该交易日时，昨收直接取行情 prevClose，
    // 避免因日K重复/缺行导致「昨收取到自身收盘」而算出恒为 +0.00% 的涨跌幅
    if (modalPeriod === 'day') {
      const qday = quoteTradeDay(modalData);
      const lastRow = rows[rows.length - 1];
      const qprev = Number((modalData.quote && modalData.quote.prevClose) || 0);
      if (qday && lastRow && String(lastRow.date) === qday && qprev > 0) lwcPrevClose.set(String(lastRow.date), qprev);
    }
    const vols = rows.map((r) => {
      lwcVolMap.set(String(r.date), r.volume);
      return { time: r.date, value: r.volume, color: r.close >= r.open ? 'rgba(244,63,94,.5)' : 'rgba(16,185,129,.5)' };
    });
    const candle = chart.addSeries(LightweightCharts.CandlestickSeries, {
      upColor: '#f43f5e', downColor: '#10b981', borderUpColor: '#f43f5e', borderDownColor: '#10b981',
      wickUpColor: '#f43f5e', wickDownColor: '#10b981', priceFormat: { type: 'price', precision: 2, minMove: 0.01 }
    });
    candle.setData(candles);
    // 标记：参考大阳（三阴池跳转）+ 模拟交易买卖点 B/S（仅模拟交易表格跳转）
    let markNote = '';
    const dateSet = new Set(rows.map((r) => String(r.date)));
    const marks = [];
    const allTradeMarks = modalPeriod === 'day' ? (lwcTradeMarks || []).filter((m) => dateSet.has(m.time)) : []; // 买卖点仅在日K标注
    const tradeMarks = lwcMarkStrategy === 'all' ? allTradeMarks : allTradeMarks.filter((m) => m.strategy === lwcMarkStrategy);
    if (tradeMarks.length) {
      for (const m of tradeMarks) {
        if (m.side === 'Y') { // 结构起点大阳：每次三阴出手的大阳线都标出，串起「大阳 → 买入 → 卖出」完整链路
          marks.push({ time: m.time, position: 'aboveBar', color: '#f5c542', shape: 'arrowDown', size: 1, text: '大阳' });
          continue;
        }
        const buy = m.side === 'B';
        const weak = buy && m.grade === 'weak';   // 三阴战法信号强度：强=红（满仓）/ 弱=琥珀（半仓）；其他战法无分级
        marks.push({
          time: m.time,
          position: buy ? 'belowBar' : 'aboveBar',
          color: weak ? '#f59e0b' : buy ? '#f43f5e' : '#10b981',
          shape: buy ? 'arrowUp' : 'arrowDown',
          size: 2,
          text: buy ? `${m.grade ? (weak ? '弱' : '强') + ' ' : ''}B ${n2(m.price)}` : `S ${n2(m.price)}`
        });
      }
      const strongBuys = tradeMarks.filter((m) => m.side === 'B' && m.grade === 'strong').length;
      const weakBuys = tradeMarks.filter((m) => m.side === 'B' && m.grade === 'weak').length;
      const sells = tradeMarks.filter((m) => m.side === 'S').length;
      const bigs = tradeMarks.filter((m) => m.side === 'Y').length;
      if (bigs) markNote += `<span><i style="background:#f5c542"></i>大阳 ${bigs}</span>`;
      if (strongBuys) markNote += `<span><i style="background:#f43f5e"></i>B 强信号（满仓） ${strongBuys}</span>`;
      if (weakBuys) markNote += `<span><i style="background:#f59e0b"></i>B 弱信号（半仓） ${weakBuys}</span>`;
      markNote += `<span><i style="background:#10b981"></i>S 卖出 ${sells}</span>`;
    }
    if (lwcMarkStrategy !== 'all') markNote += `<span style="color:#fbbf24">已筛选：${esc(lwcMarkStrategy)}</span>`;
    const showRefBig = lwcMarkStrategy === 'all' || lwcMarkStrategy === lwcMarkRefStrategy;
    if (showRefBig && lwcMarkDate && dateSet.has(String(lwcMarkDate)) && !tradeMarks.some((m) => m.side === 'Y' && String(m.time) === String(lwcMarkDate))) {
      marks.push({ time: lwcMarkDate, position: 'aboveBar', color: '#f5c542', shape: 'arrowDown', size: 2, text: '大阳' });
      markNote += `<span><i style="background:#f5c542"></i>参考大阳 ${esc(lwcMarkDate)}</span>`;
    }
    if (marks.length) {
      marks.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
      try {
        LightweightCharts.createSeriesMarkers(candle, marks);
      } catch (err) { /* 标记失败不影响绘图 */ }
    }
    if (tradeMarks.length) bindTradeMarkHover(chart, candle, tradeMarks, rows); // 悬停显示战法与买卖触发理由
    // 出手池信号 / 模拟交易持仓：画止损条件线（仅止损位，悬停显示点位与理由）
    let stopNote = '';
    if (lwcStopLines && lwcStopLines.length) {
      const drawn = lwcStopLines.filter((L) => L && Number(L.price) > 0 && (lwcMarkStrategy === 'all' || !L.strategy || L.strategy === lwcMarkStrategy));
      drawn.forEach((L) => {
        try {
          candle.createPriceLine({ price: L.price, color: L.color, lineWidth: 1, lineStyle: LightweightCharts.LineStyle.Dashed, axisLabelVisible: true, title: L.label });
        } catch (err) { /* 画线失败不影响主图 */ }
      });
      if (drawn.length) {
        stopNote = drawn.map((L) => `<span><i style="background:${L.color}"></i>${esc(L.label)} ${n2(L.price)}</span>`).join('');
        bindStopLineHover(candle, drawn);
      }
    }
    const vol = chart.addSeries(LightweightCharts.HistogramSeries, { priceFormat: { type: 'volume' }, priceScaleId: '', lastValueVisible: false, priceLineVisible: false });
    chart.priceScale('').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    vol.setData(vols);
    const mas = {};
    getMaConfig().forEach((c, i) => {
      if (!c.on || !(c.n >= 2)) return;
      const n = Math.round(c.n);
      const s = maSeries(rows, n);
      const line = chart.addSeries(LightweightCharts.LineSeries, {
        color: MA_COLORS[i], lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false
      });
      const data = [];
      rows.forEach((r, idx) => {
        if (s[idx] == null) return;
        data.push({ time: r.date, value: s[idx] });
        const cur = lwcMaValues.get(r.date) || {};
        cur[n] = s[idx];
        lwcMaValues.set(r.date, cur);
      });
      line.setData(data);
      mas[n] = { series: line, color: MA_COLORS[i] };
    });
    lwcSeries = { candle, vol, mas };
    lwcLegend = { rows, markNote, stopNote };
    chart.subscribeCrosshairMove((param) => {
      if (!param || !param.time || !param.point) {
        setCandleInfo('', rows[rows.length - 1] ? { time: rows[rows.length - 1].date, ...rows[rows.length - 1] } : null);
        updateMaLegend(rows[rows.length - 1] ? rows[rows.length - 1].date : null);
        return;
      }
      const d = param.seriesData.get(candle);
      setCandleInfo('', d ? { time: param.time, ...d } : null, param.point);
      updateMaLegend(param.time);
    });
    // 双击某根日K → 弹窗查看该日分时（当日为 1 分钟，更早按可回溯范围降级为 5/15/30/60 分钟）
    if (modalPeriod === 'day') {
      chart.subscribeDblClick((param) => {
        if (!param || !param.time) return;
        openDayMinute(String(param.time));
      });
    }
    // 默认只展示最近一段，保留完整历史供缩放，避免几百根挤在一起看不清
    if (prevRange) {
      chart.timeScale().setVisibleLogicalRange(prevRange); // 定时刷新：恢复用户当前缩放位置
    } else {
      const visible = { day: 120, week: 80, month: 48 }[modalPeriod] || 120;
      if (rows.length > visible) {
        chart.timeScale().setVisibleLogicalRange({ from: rows.length - visible, to: rows.length - 1 });
      } else {
        chart.timeScale().fitContent();
      }
    }
    const last = rows[rows.length - 1];
    setCandleInfo('', { time: last.date, ...last });
    updateMaLegend(last.date);
  }

  if (typeof ResizeObserver !== 'undefined') {
    lwcResizeObserver = new ResizeObserver(() => {
      if (!lwcChart || !box.clientWidth) return;
      lwcChart.applyOptions({ width: box.clientWidth });
    });
    lwcResizeObserver.observe(box);
  }
  chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
    const el = $('#chartRange');
    if (!el || !range) return;
    let n = Math.max(1, Math.round(range.to - range.from));
    if (lwcRows.length) n = Math.min(n, lwcRows.length);
    el.textContent = `显示 ${n} 根`;
  });
}

function updateStockNav() {
  const prev = $('#prevStock');
  const next = $('#nextStock');
  if (prev) prev.disabled = modalIndex <= 0;
  if (next) next.disabled = modalIndex < 0 || modalIndex >= modalList.length - 1;
}

// 详情页基本信息：所属板块/概念/市值/估值/风险
function fillStockInfo(d, q) {
  const el = $('#stockInfo');
  if (!el) return;
  const bi = d.boardInfo || {};
  const risk = d.risk || {};
  const sector = d.sector || bi.industry || '--';
  const concepts = (bi.boards || []).filter((b) => b !== sector && !sector.includes(b));
  const riskCls = risk.level === '高' ? 'rd' : risk.level === '中' ? 'am' : 'gn';
  const cap = (v) => (v > 0 ? `${Number(v).toFixed(1)} 亿` : '--');
  const numOr = (v, suffix = '') => (v == null ? '--' : `${n2(v)}${suffix}`);
  el.innerHTML = `
    <div class="mi-item"><span class="mi-k">所属板块</span><span class="mi-v">${esc(sector)}${d.isMainTheme ? '<span class="tag rd" style="margin-left:6px">主流题材</span>' : ''}</span></div>
    <div class="mi-item"><span class="mi-k">概念板块</span><span class="mi-v">${concepts.length ? concepts.slice(0, 8).map((b) => `<span class="tag">${esc(b)}</span>`).join('') : '--'}</span></div>
    <div class="mi-item"><span class="mi-k">市值</span><span class="mi-v">总 ${cap(q && q.totalCap)} · 流通 ${cap(q && q.floatCap)}</span></div>
    <div class="mi-item"><span class="mi-k">估值/活跃度</span><span class="mi-v">PE ${numOr(q && q.pe)} · PB ${numOr(q && q.pb)} · 换手 ${numOr(q && q.turnover, '%')} · 量比 ${numOr(q && q.volRatio)}</span></div>
    <div class="mi-item"><span class="mi-k">风险</span><span class="mi-v"><span class="tag ${riskCls}">${esc(risk.level || '--')}风险</span>${(risk.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('') || '<span style="color:#6f8199">暂无显著风险</span>'}</span></div>`;
}

// 详情页「分战法平仓记录」折叠栏：买入/卖出价格与时间、离场原因、盈亏金额与比例
function fillStockTrades(code) {
  const el = $('#stockTrades');
  if (!el) return;
  const t = S.trades || {};
  const exitText = t.exitText || {};
  const rows = (t.closed || []).filter((x) => x.code === code);
  if (!rows.length) {
    el.innerHTML = '<div class="st-head">历史平仓记录 <span>该标的暂无模拟平仓记录</span></div>';
    return;
  }
  const groups = new Map();
  for (const x of rows) {
    const sid = x.strategyId || 'sanyin';
    if (!groups.has(sid)) groups.set(sid, { name: x.strategyName || '涨停回调战法', list: [] });
    groups.get(sid).list.push(x);
  }
  let html = '';
  for (const g of groups.values()) {
    g.list.sort((a, b) => (a.sellDate < b.sellDate ? 1 : -1));
    const total = g.list.reduce((s, x) => s + (Number(x.pnl) || 0), 0);
    const wins = g.list.filter((x) => x.pnl > 0).length;
    html += `<details class="st-group"><summary>
      <span class="st-g-name">${esc(g.name)}</span>
      <span class="st-g-meta">平仓 ${g.list.length} 笔 · 胜 ${wins} 负 ${g.list.length - wins} · 合计 <b class="num ${cls(total)}">${total >= 0 ? '+' : ''}¥${n2(total)}</b></span>
      <span class="st-g-arrow">展开 / 收起</span></summary>
      <div class="st-table-wrap"><table class="st-table"><thead><tr>
        <th>买入时间</th><th>买入价</th><th>卖出时间</th><th>卖出价</th><th>持有</th><th>盈亏金额</th><th>盈亏比例</th><th>买卖理由</th>
      </tr></thead><tbody>
      ${g.list.map((x) => `<tr class="clickable" data-trade-focus="${esc(x.buyDate || '')}|${esc(x.sellDate || '')}" title="点击把 K 线定位到该笔交易（买点前 40 根 ~ 卖点后 20 根）">
        <td>${esc(x.buyDate || '--')}</td><td class="num">${n2(x.buyPrice)}${buyModeTag(x)}</td>
        <td>${esc(x.sellDate || '--')}</td><td class="num">${n2(x.sellPrice)}</td>
        <td class="num">${x.holdDays != null ? `${x.holdDays} 日` : '--'}</td>
        <td class="num ${cls(x.pnl)}">${x.pnl >= 0 ? '+' : ''}¥${n2(x.pnl)}</td>
        <td class="num ${cls(x.pnlPct)}">${pctTxt(x.pnlPct)}</td>
        <td class="st-reason">
          ${(() => {
            const bm = { time: x.buyDate, strategyId: x.strategyId, buyMode: x.buyMode, actionLow: x.actionLow, defend: x.defend, reason: x.buyReason || '' };
            const sm = { time: x.sellDate, price: x.sellPrice, exit: x.exit, trailLine: x.trailLine, peakPct: x.peakPct, actionLow: x.actionLow, holdDays: x.holdDays, reason: x.sellReason || '' };
            const sCond = sellCondName(x.exit, exitText);
            return `<div class="trade-reason-box compact" style="--trc:#fb7185">
              <div class="trade-reason-head"><b>B 买入</b> · ${esc(buyCondName(x))} · <span class="num">${n2(x.buyPrice)}</span></div>
              <div class="trade-reason-detail"><b>触发时间</b> ${esc(markBuyTime(bm))}｜${esc(markBuySummary(bm))}</div>
            </div>
            <div class="trade-reason-box compact" style="--trc:#34d399">
              <div class="trade-reason-head"><b>S 卖出</b> · ${esc(sCond)} · <span class="num">${n2(x.sellPrice)}</span></div>
              <div class="trade-reason-detail"><b>触发时间</b> ${esc(markSellTime(sm))}｜${esc(markSellSummary(sm, sCond))}</div>
            </div>`;
          })()}
        </td>
      </tr>`).join('')}
      </tbody></table></div></details>`;
  }
  el.innerHTML = `<div class="st-head">历史平仓记录 <span>共 ${rows.length} 笔 · 点击战法展开明细，点击某笔交易定位 K 线位置</span></div>${html}`;
}

// 历史平仓列表点击某笔 → 日 K 视野移到该笔买入日前后（买点前 40 根、卖点后 20 根）
function focusChartOnTrade(buyDate, sellDate) {
  if (!buyDate) return;
  if (modalPeriod !== 'day') {
    modalPeriod = 'day';
    $$('#periodTabs button').forEach((b) => b.classList.toggle('on', b.dataset.period === 'day'));
    renderModalChart();
  }
  const rows = lwcRows || [];
  const idx = rows.findIndex((r) => String(r.date) === String(buyDate));
  if (idx < 0 || !lwcChart) { toast('该笔交易日期不在当前 K 线区间内'); return; }
  const endIdx = sellDate ? rows.findIndex((r) => String(r.date) === String(sellDate)) : -1;
  lwcChart.timeScale().setVisibleLogicalRange({
    from: Math.max(0, idx - 40),
    to: Math.min(rows.length - 1, (endIdx >= 0 ? endIdx : idx) + 20)
  });
}

async function openStock(code, name, opts = {}) {
  const modal = $('#stockModal');
  disposeChart();
  lwcFloatShares = null; // 换手率估算基准：随新标的重新计算
  lwcMarkDate = opts.markDate || null; // 仅从三阴池卡片跳转时带参考大阳日期，翻页/其他入口自动清除
  lwcStopLines = Array.isArray(opts.stopLines) ? opts.stopLines : null; // 出手池/持仓跳转时带条件止损线，其他入口自动清除
  lwcTradeMarksMode = !!opts.tradeMarks; // 战法池 / 模拟交易 / 卖出挂单入口显示买卖点 B/S/Y
  lwcTradeMarks = lwcTradeMarksMode ? tradeMarksFor(code) : [];
  lwcMarkStrategy = 'all'; // 切换标的时重置买卖标记筛选
  lwcMarkRefStrategy = opts.markStrategy || null;
  modal.classList.add('open');
  document.body.style.overflow = 'hidden';
  $('#stockName').textContent = name || code.toUpperCase();
  $('#stockMeta').textContent = `${code.toUpperCase()} · 加载中…`;
  $('#stockPrice').textContent = '--';
  $('#stockPct').textContent = '--';
  $('#stockPct').className = 'num';
  $('#stockChart').innerHTML = '<div class="chart-loading">正在加载分时与 K 线数据…</div>';
  $('#stockLegend').innerHTML = '';
  $('#stockInfo').innerHTML = '<div class="mi-loading">板块与风险信息加载中…</div>';
  fillStockTrades(code);
  if (!opts.keepPeriod) {
    modalPeriod = 'day';
    $$('#periodTabs button').forEach((b) => b.classList.toggle('on', b.dataset.period === 'day'));
  }
  updateStockNav();
  try {
    const d = await api(`/api/stock/${code}`);
    modalData = d;
    const q = d.quote;
    lwcFloatShares = q && q.floatCap > 0 && q.price > 0 ? (q.floatCap * 1e8) / q.price : null;
    if (q) {
      $('#stockName').textContent = q.name || name || code;
      $('#stockMeta').textContent = `${code.toUpperCase()} · 最高 ${n2(q.high)} · 最低 ${n2(q.low)} · 换手 ${n2(q.turnover)}% · 量比 ${n2(q.volRatio)} · 成交额 ${cny(q.amount)}`;
      $('#stockPrice').textContent = n2(q.price);
      const el = $('#stockPct');
      el.textContent = pctTxt(q.changePct);
      el.className = `num ${cls(q.changePct)}`;
    }
    fillStockInfo(d, q);
    renderModalChart();
    startStockLive(code); // 每 60 秒拉取实时行情，K 线最后一根动态刷新
  } catch (err) {
    $('#stockChart').innerHTML = `<div class="chart-loading">行情加载失败：${esc(err.message)}</div>`;
    const infoEl = $('#stockInfo');
    if (infoEl) infoEl.innerHTML = '<div class="mi-loading">板块与风险信息加载失败</div>';
  }
}

// —— 详情弹窗盘中动态刷新：每 60 秒重拉 /api/stock，K 线最后一根、头部价格、分时同步更新 ——
function stopStockLive() {
  if (stockLiveTimer) clearInterval(stockLiveTimer);
  stockLiveTimer = null;
  stockLiveCode = null;
}

function startStockLive(code) {
  stopStockLive();
  stockLiveCode = code;
  stockLiveTimer = setInterval(async () => {
    if (stockLiveCode !== code) return stopStockLive();
    if (!modalData) return stopStockLive();
    try {
      const d = await api(`/api/stock/${code}`);
      if (stockLiveCode !== code || !modalData) return;
      modalData = d;
      const q = d.quote;
      if (q) {
        $('#stockMeta').textContent = `${code.toUpperCase()} · 最高 ${n2(q.high)} · 最低 ${n2(q.low)} · 换手 ${n2(q.turnover)}% · 量比 ${n2(q.volRatio)} · 成交额 ${cny(q.amount)}`;
        $('#stockPrice').textContent = n2(q.price);
        const el = $('#stockPct');
        el.textContent = pctTxt(q.changePct);
        el.className = `num ${cls(q.changePct)}`;
      }
      renderModalChart();
    } catch (e) { /* 单次失败静默，下一轮自动重试 */ }
  }, 60 * 1000);
}

function closeStock() {
  stopStockLive();
  disposeChart();
  $('#stockModal').classList.remove('open');
  if (!$('#themeModal') || !$('#themeModal').classList.contains('open')) document.body.style.overflow = '';
  modalData = null;
}

// —— 板块涨停个股弹窗 ——
const sealTime = (v) => {
  if (!v) return '--:--';
  const s = String(v).replace(/\D/g, '').padStart(6, '0');
  return `${s.slice(0, 2)}:${s.slice(2, 4)}`;
};

function themeStockRows(t) {
  const stocks = t.stocks || [];
  if (!stocks.length) return '<div class="mi-loading">该板块今日涨停个股明细暂缺</div>';
  return stocks.map((s, i) => `<div class="ts-row clickable" data-stock="${esc(s.code)}" data-name="${esc(s.name)}">
    <span class="ts-idx">${i + 1}</span>
    <b class="ts-name">${esc(s.name)}</b>
    <span class="ts-code">${esc(String(s.code).toUpperCase())}</span>
    <span class="tag rd ts-boards">${s.boards > 1 ? `${s.boards} 连板` : '首板'}</span>
    <span class="ts-seal">${sealTime(s.firstSeal)}</span>
    <span class="num ts-amt">${s.amount ? cny(s.amount) : '--'}</span>
  </div>`).join('');
}

function openTheme(name) {
  const th = S.dragonTheme || {};
  const t = (th.mainThemes || []).find((x) => x.name === name);
  if (!t) { toast('板块数据尚未加载，请稍后再试'); return; }
  $('#themeName').textContent = t.name;
  $('#themeMeta').textContent = `${th.date || ''} · 涨停 ${t.count} 家 · 最高 ${t.maxBoards} 板 · 龙头 ${t.leader || '--'}${t.leaderBoards ? `（${t.leaderBoards}板）` : ''}`;
  $('#themeStrength').innerHTML = `<b>${t.strength}</b><small>强度</small>`;
  $('#themeIndustries').innerHTML = (t.industries || []).map((s) => `<span class="tag cy">${esc(s)}</span>`).join('') || '<span class="tag">--</span>';
  $('#themeStocks').innerHTML = themeStockRows(t);
  $('#themeCount').textContent = String((t.stocks || []).length);
  $('#themeModal').classList.add('open');
  document.body.style.overflow = 'hidden';
}

function closeTheme() {
  $('#themeModal').classList.remove('open');
  if (!$('#stockModal').classList.contains('open')) document.body.style.overflow = '';
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if ($('#stockModal').classList.contains('open')) closeStock();
  else if ($('#themeModal').classList.contains('open')) closeTheme();
});

// 页码输入框回车快速跳转
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.target.id !== 'poolJump') return;
  const jumpBtn = document.querySelector('[data-pool-jump]');
  if (jumpBtn) jumpBtn.click();
});

// 每页显示数量切换
document.addEventListener('change', (e) => {
  const tsel = e.target.closest('[data-trade-strategy]');
  if (tsel) {
    S.tradeStrategy = tsel.value;
    S.tradeListLimit = 60;
    render();
    return;
  }
  const sel = e.target.closest('[data-pool-size]');
  if (!sel) return;
  S.poolPageSize = Number(sel.value) || 12;
  S.poolPage = 1;
  render();
});

document.addEventListener('toggle', (e) => {
  const d = e.target;
  if (!d || !d.matches) return;
  if (d.matches('details.st-rules')) {
    const id = d.dataset.rules;
    if (d.open) S.rulesOpen.add(id); else S.rulesOpen.delete(id);
  } else if (d.matches('details[data-fold]')) {
    if (!S.fold) S.fold = {};
    S.fold[d.dataset.fold] = d.open;
  }
}, true);

document.addEventListener('click', (e) => {
  if (e.target.closest('#alertBtn')) {
    toggleAlertPanel();
    return;
  }
  if (e.target.closest('#maSetBtn')) {
    const panel = $('#maSetPanel');
    const open = !panel.classList.contains('open');
    panel.classList.toggle('open', open);
    e.target.closest('#maSetBtn').setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) renderMaSetPanel();
    return;
  }
  if (e.target.closest('[data-ma-reset]')) {
    saveMaConfig(MA_DEFAULT.map((x) => ({ ...x })));
    renderMaSetPanel();
    if (modalData && ['day', 'week', 'month'].includes(modalPeriod)) renderModalChart();
    return;
  }
  if (e.target.closest('[data-ma-done]')) {
    $('#maSetPanel').classList.remove('open');
    $('#maSetBtn').setAttribute('aria-expanded', 'false');
    return;
  }
  const alertReadAll = e.target.closest('[data-alert-read-all]');
  if (alertReadAll) {
    markAllAlertsRead();
    return;
  }
  const alertItem = e.target.closest('[data-alert-id]');
  if (alertItem) {
    markAlertRead(alertItem.dataset.alertId);
    closeAlertPanel();
    if (alertItem.dataset.url) {
      window.open(alertItem.dataset.url, '_blank', 'noopener');
      return;
    }
  }
  const thSort = e.target.closest('th[data-ts]');
  if (thSort) {
    const [tid, key] = thSort.dataset.ts.split(':');
    const cur = S.tradeSort[tid];
    S.tradeSort[tid] = cur && cur.key === key ? { key, dir: cur.dir === 1 ? -1 : 1 } : { key, dir: 1 };
    render();
    return;
  }
  const thOrder = e.target.closest('th[data-os]');
  if (thOrder) {
    const [side, key] = thOrder.dataset.os.split(':');
    if (!S.orderSort) S.orderSort = {};
    const cur = S.orderSort[side];
    S.orderSort[side] = cur && cur.key === key ? { key, dir: cur.dir === 1 ? -1 : 1 } : { key, dir: 1 };
    if (S.orderPage) S.orderPage[side] = 1; // 换排序回到第 1 页
    render();
    return;
  }
  const thLiveOps = e.target.closest('th[data-los]');
  if (thLiveOps) {
    const key = thLiveOps.dataset.los;
    const cur = S.liveOpsSort;
    S.liveOpsSort = cur && cur.key === key ? { key, dir: cur.dir === 1 ? -1 : 1 } : { key, dir: 1 };
    S.liveOpsPage = 1; // 换排序回到第 1 页
    render();
    return;
  }
  const rangeBtn = e.target.closest('[data-trade-range]');
  if (rangeBtn) {
    S.tradeRange = rangeBtn.dataset.tradeRange;
    S.tradeListLimit = 60;
    render();
    return;
  }
  if (e.target.closest('[data-close-modal]')) {
    const m = e.target.closest('.modal');
    if (m && m.id === 'themeModal') closeTheme();
    else closeStock();
    return;
  }
  const theme = e.target.closest('[data-theme]');
  if (theme) {
    e.preventDefault();
    openTheme(theme.dataset.theme);
    return;
  }
  const zoomBtn = e.target.closest('[data-zoom]');
  if (zoomBtn) {
    if (!lwcChart) return;
    const mode = zoomBtn.dataset.zoom;
    const ts = lwcChart.timeScale();
    if (mode === 'reset') {
      ts.fitContent();
      return;
    }
    const range = ts.getVisibleLogicalRange();
    if (!range) return;
    const center = (range.from + range.to) / 2;
    const half = ((range.to - range.from) / 2) * (mode === 'in' ? 0.75 : 1.3);
    ts.setVisibleLogicalRange({ from: center - half, to: center + half });
    return;
  }
  const period = e.target.closest('[data-period]');
  if (period) {
    const per = period.dataset.period;
    modalPeriod = per;
    $$('#periodTabs button').forEach((b) => b.classList.toggle('on', b === period));
    // 从「历史某日分时」切回分时页：恢复当日分时
    if (per === 'minute' && modalData && modalData.minute && modalData.minute.historical) {
      const code = modalData.code || (modalData.quote && modalData.quote.code) || stockLiveCode;
      const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
      api(`/api/minutes?code=${code}&date=${today}`)
        .then((d) => {
          if (d && d.points && d.points.length) modalData.minute = { date: d.date, gran: d.gran, prevClose: d.prevClose, points: d.points };
          else if (modalData.minute && modalData.minute.historical) modalData.minute = null;
          if (modalPeriod === 'minute') renderModalChart();
        })
        .catch(() => { if (modalPeriod === 'minute') renderModalChart(); });
      return;
    }
    renderModalChart();
    return;
  }
  const navBtn = e.target.closest('[data-stock-nav]');
  if (navBtn) {
    const dir = navBtn.dataset.stockNav === 'next' ? 1 : -1;
    const target = modalList[modalIndex + dir];
    if (target) {
      modalIndex += dir;
      openStock(target.code, target.name, { keepPeriod: true, markDate: target.bigDate || null, markStrategy: target.strategy || null, stopLines: target.stopLines || null, tradeMarks: lwcTradeMarksMode });
    }
    return;
  }
  const tradeFocus = e.target.closest('[data-trade-focus]');
  if (tradeFocus) {
    const [b, s] = String(tradeFocus.dataset.tradeFocus).split('|');
    const tr = tradeFocus.closest('tr');
    if (tr && tr.parentElement) {
      tr.parentElement.querySelectorAll('tr.sel').forEach((el) => el.classList.remove('sel'));
      tr.classList.add('sel');
    }
    focusChartOnTrade(b, s);
    return;
  }
  const stockBack = e.target.closest('[data-stock-back]');
  if (stockBack) {
    closeStock();
    return;
  }
  const stock = e.target.closest('[data-stock]');
  if (stock && !e.target.closest('button, a, select, input')) {
    e.preventDefault();
    const container = stock.closest('[data-stock-list]') || stock.closest('.list') || stock.parentElement;
    const siblings = container ? [...container.querySelectorAll('[data-stock]')] : [stock];
    const list = siblings.map((el) => ({ code: el.dataset.stock, name: el.dataset.name, bigDate: el.dataset.bigDate || null, strategy: el.dataset.strategy || null, stopLines: parseStopLines(el.dataset.stop), tradeMarks: !!el.dataset.tradeMarks }));
    modalList = list;
    modalIndex = list.findIndex((x) => x.code === stock.dataset.stock);
    openStock(stock.dataset.stock, stock.dataset.name, { markDate: stock.dataset.bigDate || null, markStrategy: stock.dataset.strategy || null, stopLines: parseStopLines(stock.dataset.stop), tradeMarks: !!stock.dataset.tradeMarks });
  }
});

function setView(id) {
  S.view = id;
  try { history.replaceState(null, '', `#${id}`); } catch (err) { /* 忽略 */ }
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

document.addEventListener('click', (e) => {
  const nav = e.target.closest('[data-nav]');
  if (nav) {
    if (nav.dataset.nav === 'strategy') S.poolFocus = null;
    setView(nav.dataset.nav);
    return;
  }
  const go = e.target.closest('[data-go]');
  if (go) {
    setView(go.dataset.go);
    return;
  }
  const filter = e.target.closest('[data-filter]');
  if (filter) {
    const group = filter.dataset.filter;
    S[group] = filter.dataset.val;
    loadNews().then(render).catch((err) => toast(err.message));
    return;
  }
  const hotOnly = e.target.closest('[data-hot-only]');
  if (hotOnly) {
    S.onlyHot = !S.onlyHot;
    render();
    return;
  }
  const tog = e.target.closest('[data-toggle-strategy]');
  if (tog) { toggleStrategy(tog.dataset.toggleStrategy); return; }
  const orderPageBtn = e.target.closest('[data-order-page]');
  if (orderPageBtn && !orderPageBtn.disabled) {
    const key = orderPageBtn.dataset.orderPage;
    const nav = orderPageBtn.dataset.orderNav;
    if (!S.orderPage) S.orderPage = { buy: 1, sell: 1 };
    S.orderPage[key] = (Number(S.orderPage[key]) || 1) + (nav === 'next' ? 1 : -1);
    // 只重绘挂单卡片，避免整页（数千节点）重建
    const pad = document.getElementById('orderPad');
    if (pad) pad.outerHTML = orderPadView();
    else render();
    return;
  }
  const moreBtn = e.target.closest('[data-trade-more]');
  if (moreBtn) {
    S.tradeListLimit = (Number(S.tradeListLimit) || 60) + 60;
    render();
    return;
  }
  // 盈亏日历：时间段 / 月度视图的日-周聚合切换（模拟与实盘各自独立记忆）
  const pcRange = e.target.closest('[data-pc-range]');
  if (pcRange) {
    if (!S.pc) S.pc = {};
    S.pc[pcRange.dataset.pcSrc] = { ...(S.pc[pcRange.dataset.pcSrc] || {}), range: pcRange.dataset.pcRange };
    render();
    return;
  }
  const pcMode = e.target.closest('[data-pc-mode]');
  if (pcMode) {
    if (!S.pc) S.pc = {};
    S.pc[pcMode.dataset.pcSrc] = { ...(S.pc[pcMode.dataset.pcSrc] || {}), mode: pcMode.dataset.pcMode };
    render();
    return;
  }
  const poolBtn = e.target.closest('[data-pool]');
  if (poolBtn) {
    S.poolFocus = { sid: poolBtn.dataset.sid, stage: poolBtn.dataset.pool };
    S.poolTab = poolBtn.dataset.pool === 'watch' ? 'watch' : 'action';
    S.poolExecFilter = 'all';
    S.poolPage = 1;
    if (S.view !== 'strategy') setView('strategy');
    else render();
    return;
  }
  const poolTab = e.target.closest('[data-pool-tab]');
  if (poolTab) {
    S.poolTab = poolTab.dataset.poolTab === 'watch' ? 'watch' : 'action';
    S.poolExecFilter = 'all';
    S.poolPage = 1;
    render();
    return;
  }
  const execFilterBtn = e.target.closest('[data-exec-filter]');
  if (execFilterBtn) {
    S.poolExecFilter = execFilterBtn.dataset.execFilter || 'all';
    S.poolPage = 1;
    render();
    return;
  }
  const poolPage = e.target.closest('[data-pool-page]');
  if (poolPage && !poolPage.disabled) {
    const pager = poolPage.closest('.pager');
    const pages = Number(pager && pager.dataset.pages) || 1;
    const cur = S.poolPage || 1;
    const v = poolPage.dataset.poolPage;
    const next = v === 'first' ? 1
      : v === 'last' ? pages
      : v === 'prev' ? cur - 1
      : v === 'next' ? cur + 1
      : Number(v) || 1;
    S.poolPage = Math.min(Math.max(1, next), pages);
    render();
    return;
  }
  const poolJump = e.target.closest('[data-pool-jump]');
  if (poolJump) {
    const pager = poolJump.closest('.pager');
    const pages = Number(pager && pager.dataset.pages) || 1;
    const input = $('#poolJump');
    const v = Number(input && input.value);
    if (Number.isFinite(v)) {
      S.poolPage = Math.min(Math.max(1, Math.round(v)), pages);
      render();
    }
    return;
  }
  const poolSid = e.target.closest('[data-pool-sid]');
  if (poolSid) {
    S.poolFocus = { sid: poolSid.dataset.poolSid, stage: null };
    S.poolPage = 1;
    render();
    return;
  }
  const poolClear = e.target.closest('[data-pool-clear]');
  if (poolClear) {
    S.poolFocus = null;
    S.poolPage = 1;
    render();
  }
});

// 点击面板外部关闭提醒中心 / 均线设置
document.addEventListener('click', (e) => {
  if (!e.target.closest('.alert-wrap')) closeAlertPanel();
  if (!e.target.closest('.ma-set-wrap')) {
    const maPanel = $('#maSetPanel');
    if (maPanel && maPanel.classList.contains('open')) {
      maPanel.classList.remove('open');
      const btn = $('#maSetBtn');
      if (btn) btn.setAttribute('aria-expanded', 'false');
    }
  }
});

document.addEventListener('change', (e) => {
  if (e.target.closest('#maSetPanel') && (e.target.matches('[data-ma-n]') || e.target.matches('[data-ma-on]'))) applyMaFromPanel();
  if (e.target.id === 'markFilter') {
    lwcMarkStrategy = e.target.value || 'all';
    if (modalData) renderModalChart();
  }
});

let searchTimer = null;
document.addEventListener('input', (e) => {
  if (e.target.id !== 'newsSearch') return;
  S.q = e.target.value.trim();
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    loadNews().then(render).catch(() => {});
  }, 350);
});

$('#refreshBtn').addEventListener('click', doRefresh);

setInterval(countdown, 1000);

// 30 秒轮询：采集状态与倒计时每次都取（避免盘前/休市打开页面时「采集中」横幅永久卡住）；
// 行情细节仅在交易时段拉取，数据更新后自动重绘
setInterval(async () => {
  try {
    const meta = await api('/api/meta');
    const prevRefreshing = !!(S.meta && S.meta.refreshing);
    const changed = meta.updatedAt !== S.lastUpdated;
    S.meta = meta;
    renderTop();
    countdown();
    if (meta.strategyScan && meta.strategyScan.trading) {
      const [sig, strat, dragon] = await Promise.all([api('/api/signals'), api('/api/strategies'), api('/api/dragon')]);
      if (dragon && dragon.theme && (!S.dragonTheme || dragon.theme.updatedAt !== S.dragonTheme.updatedAt)) {
        S.dragonTheme = dragon.theme;
        S.dragonPool = dragon.pool || S.dragonPool;
        renderPulseTheme();
        if (S.view === 'sentiment' || S.view === 'dragon') render();
      }
      if (sig.scannedAt && sig.scannedAt !== S.signalsUpdatedAt && !S.loading) {
        S.signals = sig.items || [];
        S.strategies = strat.items || [];
        S.signalsUpdatedAt = sig.scannedAt;
        if (S.view === 'strategy' || S.view === 'overview') render();
        // 模拟交易页：新扫描后同步账户数据（限频 2 分钟，避免反复拉大体积明细）
        if (S.view === 'trades' && Date.now() - (S.tradesSyncedAt || 0) > 120000) {
          S.tradesSyncedAt = Date.now();
          api('/api/trades').then((t) => { S.trades = t; render(); }).catch(() => {});
        }
      }
    }
    if (changed && !S.loading) await loadAll(true);
    else if (prevRefreshing && !meta.refreshing && !S.loading) render(); // 采集结束 → 清掉「正在采集」横幅
  } catch (err) {
    // 轮询失败静默处理
  }
}, 30000);

// 采集进行中：每 5 秒只轮询 meta，采集一结束就清掉「正在采集」横幅（冷启动首轮全量扫描较慢）
setInterval(async () => {
  if (!(S.meta && S.meta.refreshing) || S.loading) return;
  try {
    const meta = await api('/api/meta');
    S.meta = meta;
    renderTop();
    countdown();
    if (!meta.refreshing) {
      if (meta.updatedAt !== S.lastUpdated) await loadAll(true);
      else render();
    }
  } catch (err) {
    // 轮询失败静默处理
  }
}, 5000);

const initialView = location.hash.replace('#', '');
if (NAV.some((n) => n.id === initialView)) S.view = initialView;
const stockHash = location.hash.match(/stock=((?:sh|sz|bj)\d{6})(?::(minute|day|week|month))?/);
if (stockHash) setTimeout(async () => {
  const per = stockHash[2];
  await openStock(stockHash[1], undefined, { keepPeriod: !!per });
  if (per) {
    modalPeriod = per;
    $$('#periodTabs button').forEach((b) => b.classList.toggle('on', b.dataset.period === per));
    renderModalChart();
  }
}, 600);
window.addEventListener('hashchange', () => {
  const id = location.hash.replace('#', '');
  if (NAV.some((n) => n.id === id) && id !== S.view) {
    S.view = id;
    render();
  }
});

function initIcons() {
  const rb = $('#refreshBtn');
  if (rb) rb.innerHTML = `${icon('refresh-cw')}<span>刷新</span>`;
  const bell = $('#alertBtn');
  if (bell) bell.innerHTML = icon('bell');
  renderAlertBadge();
  const mc = $('.modal-close');
  if (mc) mc.innerHTML = icon('x');
  const pc = $('#pulseVol .pulse-vol-main .pulse-title');
  if (pc && !pc.querySelector('svg')) pc.insertAdjacentHTML('afterbegin', icon('activity'));
}

/* ================= 实盘记录（手工账本 + 周期复盘） ================= */
const LIVE_PERIODS = [['day', '每日复盘'], ['week', '每周复盘'], ['month', '每月复盘']];
const money = (v) => `¥${Math.round(Number(v) || 0).toLocaleString('zh-CN')}`;
const signed = (v) => `${Number(v) >= 0 ? '+' : '-'}${money(Math.abs(Number(v) || 0))}`;

/* ================= 盈亏日历（盈利日志：模拟交易 + 实盘记录共用） ================= */
// 口径：按「平仓日」归集已实现盈亏；收益率 = 区间已实现盈亏 / 区间平仓买入成本
// 时间段可扩展开关：往 PC_RANGES 增加一项，并在 pnlCalendarView 里补对应聚合分支即可
const PC_RANGES = [['week', '近一周'], ['month', '近一月'], ['year', '近一年']];
const PC_WEEKDAY = ['日', '一', '二', '三', '四', '五', '六'];
const PC_EMPTY = { pnl: 0, cost: 0, n: 0 };
const pcDay = (ds, n = 0) => {
  const d = new Date(`${ds}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const pcDow = (ds) => new Date(`${ds}T00:00:00Z`).getUTCDay(); // 0=周日
const pcMonday = (ds) => pcDay(ds, -((pcDow(ds) + 6) % 7)); // 所在周的周一
const pcMd = (ds) => ds.slice(5); // MM-DD
// 已平仓交易 → 按平仓日归集（盈亏 / 平仓成本 / 笔数）
function pcDaily(trades) {
  const m = new Map();
  for (const t of trades || []) {
    const d = String(t.sellDate || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    const pnl = Number(t.pnl) || 0;
    const cost = Number(t.cost != null ? t.cost
      : (t.costAmount != null ? t.costAmount : (Number(t.buyPrice) || 0) * (Number(t.shares) || 0))) || 0;
    const c = m.get(d) || { pnl: 0, cost: 0, n: 0 };
    c.pnl += pnl; c.cost += cost; c.n += 1;
    m.set(d, c);
  }
  return m;
}
const pcRangeSum = (m, from, to) => {
  let pnl = 0; let cost = 0; let n = 0;
  for (const [d, v] of m) {
    if (d < from || d > to) continue;
    pnl += v.pnl; cost += v.cost; n += v.n;
  }
  return { pnl, cost, n };
};
const pcRate = (v) => (v.cost > 0 ? +((v.pnl / v.cost) * 100).toFixed(2) : null);
const pcRateTxt = (v) => { const r = pcRate(v); return r == null ? '' : pctTxt(r); };
const pcAmt = (v) => (v.n ? `${v.pnl >= 0 ? '+' : '-'}${money(Math.abs(v.pnl))}` : '--');
const pcTone = (v) => (v.n ? cls(v.pnl) : 'pc-void');
const pcCell = (head, sub, v) => `<div class="pc-cell ${pcTone(v)}">
    <div class="pc-cd">${esc(head)}${sub ? `<span>${esc(sub)}</span>` : ''}</div>
    <div class="pc-cv">${pcAmt(v)}</div>
    <div class="pc-cp">${pcRateTxt(v)}</div>
  </div>`;

// src：'live'（实盘账本）| 'trades'（模拟账户），两者各有独立的时间段/聚合状态
function pnlCalendarView(src, trades) {
  if (!S.pc) S.pc = {};
  const st = S.pc[src] || {};
  const range = PC_RANGES.some(([k]) => k === st.range) ? st.range : 'week';
  const mode = st.mode === 'week' ? 'week' : 'day';
  const today = bjToday();
  const m = pcDaily(trades);
  let from = pcDay(today, -6);
  let body = '';
  if (range === 'week') {
    const days = [];
    for (let i = 6; i >= 0; i--) days.push(pcDay(today, -i));
    body = `<div class="pc-week">${days.map((d) => pcCell(pcMd(d), `周${PC_WEEKDAY[pcDow(d)]}`, m.get(d) || PC_EMPTY)).join('')}</div>`;
  } else if (range === 'month') {
    from = pcDay(today, -29);
    if (mode === 'week') {
      const rows = [];
      let ws = pcMonday(from);
      while (ws <= today) {
        const we = pcDay(ws, 6);
        const s0 = ws < from ? from : ws;
        const e0 = we > today ? today : we;
        const v = pcRangeSum(m, s0, e0);
        rows.push(`<div class="pc-wrow ${pcTone(v)}">
          <div class="pc-wl">${pcMd(s0)} ~ ${pcMd(e0)}<span>${pcDow(s0) === 1 ? '整周' : '跨期'}</span></div>
          <div class="pc-wv">${pcAmt(v)}</div>
          <div class="pc-wp">${pcRateTxt(v)}</div>
          <div class="pc-wn">${v.n ? `${v.n} 笔` : '--'}</div>
        </div>`);
        ws = pcDay(ws, 7);
      }
      body = `<div class="pc-weeks">${rows.join('')}</div>`;
    } else {
      const lead = (pcDow(from) + 6) % 7; // 周一为第一列，补齐首行空位
      const cells = [];
      for (let i = 0; i < lead; i++) cells.push('<div class="pc-cell pc-blank"></div>');
      for (let d = from; d <= today; d = pcDay(d, 1)) cells.push(pcCell(pcMd(d), '', m.get(d) || PC_EMPTY));
      body = `<div class="pc-grid">${['一', '二', '三', '四', '五', '六', '日'].map((w) => `<div class="pc-wh">周${w}</div>`).join('')}${cells.join('')}</div>`;
    }
  } else {
    const months = [];
    let y = Number(today.slice(0, 4));
    let mo = Number(today.slice(5, 7));
    for (let i = 0; i < 12; i++) {
      months.unshift(`${y}-${String(mo).padStart(2, '0')}`);
      mo -= 1;
      if (mo === 0) { mo = 12; y -= 1; }
    }
    from = `${months[0]}-01`;
    const monthly = new Map();
    for (const [d, v] of m) {
      const k = d.slice(0, 7);
      const c = monthly.get(k) || { pnl: 0, cost: 0, n: 0 };
      c.pnl += v.pnl; c.cost += v.cost; c.n += v.n;
      monthly.set(k, c);
    }
    body = `<div class="pc-year">${months.map((k) => pcCell(`${Number(k.slice(5, 7))}月`, k.slice(0, 4), monthly.get(k) || PC_EMPTY)).join('')}</div>`;
  }
  const total = pcRangeSum(m, from, today);
  const totalRate = pcRate(total);
  const ctrl = `<div class="pnl-cal-ctrl">
    <div class="seg">${PC_RANGES.map(([k, l]) => `<button data-pc-src="${src}" data-pc-range="${k}" class="${range === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    ${range === 'month' ? `<div class="seg"><button data-pc-src="${src}" data-pc-mode="day" class="${mode === 'day' ? 'on' : ''}">按日</button><button data-pc-src="${src}" data-pc-mode="week" class="${mode === 'week' ? 'on' : ''}">按周</button></div>` : ''}
  </div>`;
  const tip = total.n ? '' : `<div class="pc-tip">区间内暂无已平仓交易，平仓后当天自动计入（日历只显示已实现盈亏）。</div>`;
  return `<div class="card mt pnl-cal" id="pnlCal-${src}">
    <div class="card-h">
      <div><div class="card-t">盈亏日历 ${total.n ? `<span class="tag ${total.pnl >= 0 ? 'rd' : 'gn'}">${total.pnl >= 0 ? '盈' : '亏'} ${signed(total.pnl)}</span>` : ''}</div>
        <div class="card-s">按平仓日归集已实现盈亏 · 收益率＝区间盈亏 / 平仓买入成本 · 红盈绿亏 · ${esc(from)} ~ ${esc(today)}</div></div>
      ${ctrl}
    </div>
    <div class="pc-body">
      ${tip}${body}
      <div class="pc-total">区间合计 <b class="${cls(total.pnl)}">${total.n ? signed(total.pnl) : '--'}</b>
        · 收益率 <b class="${cls(totalRate || 0)}">${totalRate == null ? '--' : pctTxt(totalRate)}</b>
        · ${total.n} 笔已平仓</div>
    </div>
  </div>`;
}

const LIVE_OPS_DONE_KEY = 'qai_live_ops_done_v1'; // 今日操作提示确认记录：{ 'YYYY-MM-DD': { 操作key: 确认时间 } }
let liveOpsAt = null; // 操作提示最近一次盘中刷新时刻（ISO）

// 系统战法名列表（实盘战法下拉 / 操作提示筛选统一口径）
function systemStrategyNames() {
  const list = (S.trades && S.trades.strategies) || (S.strategies || []).map((s) => ({ id: s.id, name: s.name }));
  return [...new Set(list.map((s) => s.name).filter(Boolean))];
}

const LIVE_MAX_POS = 10;   // 实盘持仓上限（与模拟账户 maxPos 同口径）
const LIVE_BUDGET = 10000; // 实盘单笔计划金额（与模拟账户 posPct 同口径）
const LIVE_AUCTION_MIN = 9 * 60 + 25; // 9:25 集合竞价结束

// 交易阶段：weekend 休市 / pre 盘前（9:25 竞价未结束）/ trade 盘中 / after 收盘处理后（15:30 起）
const LIVE_CLOSE_MIN = 15 * 60 + 30; // 收盘处理线：15:30 后未点击「确认已完成操作」的条目不再展示
function livePhase() {
  const { day, mins } = bjClock();
  if (day === 0 || day === 6) return 'weekend';
  if (mins < LIVE_AUCTION_MIN) return 'pre';
  if (mins >= LIVE_CLOSE_MIN) return 'after';
  return 'trade';
}

// 实盘账户可开仓容量：持仓数量上限 + 可用资金双约束（每笔约 1 万元）
function liveCapacity() {
  const d = S.live || {};
  const sm = d.summary || {};
  const open = d.open || [];
  const known = !!S.live && !!d.summary;
  const openCount = open.length || Number(sm.openCount) || 0;
  const cash = Number(sm.cash) || 0;
  const slots = Math.max(0, LIVE_MAX_POS - openCount);
  const cashSlots = Math.max(0, Math.floor(cash / LIVE_BUDGET));
  return { known, open, openCount, cash, slots, cashSlots, cap: known ? Math.min(slots, cashSlots) : 0 };
}

// 今日出手指导：9:25 竞价后才判定；按大盘开盘绿盘门槛 + 实盘账户剩余仓位/资金给出是否出手及理由
function liveGuideView() {
  const dl = S.sanyinDayLimit || {};
  const ph = livePhase();
  const cap = liveCapacity();
  const today = bjToday();
  const acctTxt = cap.known
    ? `实盘持仓 ${cap.openCount}/${LIVE_MAX_POS} 只 · 可用资金 ${money(cap.cash)} · 剩余可开仓 ${cap.cap} 只`
    : '实盘账本加载中';
  const head = (tone, verdict, line) => `<div class="card mt live-guide ${tone}" id="liveGuideCard">
    <div class="card-h">
      <div><div class="card-t">今日出手指导</div>
        <div class="card-s">按大盘开盘绿盘门槛与实盘账户仓位/资金自动判定 · ${esc(today)}${liveOpsAt ? ` · 更新 ${esc(bjHm(liveOpsAt))}` : ''}</div></div>
      <span class="chip ${tone === 'ok' ? 'ok' : tone === 'err' ? 'err' : 'warn'}">${verdict}</span>
    </div>
    <div class="live-guide-reason">${esc(line)}</div>
  </div>`;
  if (ph === 'weekend') return head('warn', '休市', `今日休市，不建议出手（非交易日，下一个交易日再按规则执行；${acctTxt}）`);
  if (ph === 'pre') return head('warn', '等待竞价', `今日 9:25 集合竞价尚未结束，暂不生成出手指导（${acctTxt}）；9:25 竞价结束后立即更新`);
  if (!dl.date) return `<div class="card mt" id="liveGuideCard"><div class="card-h"><div><div class="card-t">今日出手指导</div></div></div><div class="empty">加载中…</div></div>`;
  const acts = (S.signals || []).filter((x) => x.strategyId === 'sanyin' && x.stage === 'action' && (x.actionDate || x.date) === today);
  const watch = (S.signals || []).filter((x) => x.strategyId === 'sanyin' && x.stage === 'watch').length;
  const th = dl.greenThresholdPct != null ? Number(dl.greenThresholdPct) : 0.2;
  const openPct = dl.greenOpenPct != null ? Number(dl.greenOpenPct) : null;
  const greenTxt = openPct != null && openPct < 0
    ? `沪深300 开盘低开 ${n2(Math.abs(openPct))}%${Math.abs(openPct) >= th ? `（超过 ${th}% 阈值）` : ''}`
    : `沪深300 开盘低开超 ${th}%`;
  if (dl.greenDay) return head('err', '不建议出手', `今日不建议出手，${greenTxt}，绿盘日不开新仓（持仓卖出不受影响；${acctTxt}）`);
  if (cap.known && cap.slots <= 0) return head('err', '不建议出手', `今日不建议出手，实盘持仓已满（${cap.openCount}/${LIVE_MAX_POS}），无新开仓额度；可用资金 ${money(cap.cash)}`);
  if (cap.known && cap.cashSlots <= 0) return head('err', '不建议出手', `今日不建议出手，实盘可用资金不足（${money(cap.cash)}，每笔约需 ${money(LIVE_BUDGET)}）`);
  if (acts.length) {
    return head('ok', '可出手', `今日可出手，涨停回调战法已触发 ${acts.length} 只出手信号；${acctTxt}，详见下方操作提示`);
  }
  return head('warn', '暂不出手', `今日暂不建议出手，暂未触发击球区达标信号（涨停回调战法观察池 ${watch} 只待命；${acctTxt}）`);
}

// 操作提示状态：ready/prep/holding/triggered 需用户操作（呼吸高亮）；cancel 为无需操作的结果
const LIVE_OP_STATUS = {
  ready: { text: '待挂单', cls: 'am', act: true },
  prep: { text: '预备', cls: 'cy', act: true },
  holding: { text: '挂单中', cls: '', act: true },
  triggered: { text: '已触发·立即执行', cls: 'rd', act: true },
  cancel: { text: '撤单不接', cls: '', act: false }
};
let liveOpsMeta = { sellMissing: 0, posFull: false, hidden: 0 };
// 确认记录统一为 { at }（历史数据可能带 label，仅作兼容读取，不再写入未成交标记）
const liveOpDoneInfo = (v) => (!v ? null : (typeof v === 'string' ? { at: v } : v));

// 今日操作提示：9:25 集合竞价结束后才生成，挂单价以竞价价格 + 战法买卖规则确定
//   买入：出手池达标 + 接近击球区的观察池，按买入规则与先到先得（今日触发顺序/距击球区远近）排序，
//        符合条件的全部列出，不按仓位/资金上限截断（仓位已满仅提示，不隐藏条目）
//   卖出：只针对实盘账本已持有标的（止损价优先，否则参考同标的战法卖出线），不凭空生成卖出标的
//   入账：盘中触发/疑似成交只做提醒，必须由用户点击「确认已完成操作」后才写入实盘账本
function liveOpsItems() {
  liveOpsMeta = { sellMissing: 0, posFull: false, hidden: 0 };
  const ph = livePhase();
  if (ph === 'weekend' || ph === 'pre') return [];
  const dl = S.sanyinDayLimit || {};
  const today = bjToday();
  const doneToday = readStore(LIVE_OPS_DONE_KEY, {})[today] || {};
  const out = [];
  const cap = liveCapacity();
  const sigByCode = new Map((S.signals || []).map((x) => [normCode(x.code), x]));
  const liveOpenCodes = new Set(cap.open.map((p) => normCode(p.code)));
  const boughtToday = new Set();
  for (const p of [...((S.live && S.live.open) || []), ...((S.live && S.live.closed) || [])]) {
    if (p.buyDate === today) boughtToday.add(normCode(p.code));
  }
  const auc = S.sanyinAuction && S.sanyinAuction.date === today ? S.sanyinAuction : null;
  const aucByCode = new Map(((auc && auc.items) || []).map((it) => [normCode(it.code), it]));
  const greenBlock = !!(dl.greenDay);
  // 仓位已满只作提示（不隐藏条目）：买入提示按规则全量列出，是否下单由用户自行判断
  const posFull = cap.known && cap.openCount >= LIVE_MAX_POS;
  const suggestShares = (px) => Math.max(100, Math.floor(LIVE_BUDGET / (Number(px) || 1) / 100) * 100);

  // ① 买入：出手池达标 → 挂单待成交（已成交/撤单/已持仓的不再提醒），按先到先得排序
  const actionPool = (S.signals || []).filter((x) => {
    if (x.stage !== 'action') return false;
    if (x.execState === 'bought') return false; // 已成交 → 不提醒
    if (x.strategyId === 'sanyin') {
      if (greenBlock) return false;
      if ((x.actionDate || x.date) !== today) return false; // 只提醒今日触发的出手信号
    }
    const c = normCode(x.code);
    if (liveOpenCodes.has(c) || boughtToday.has(c)) return false; // 实盘已持有/今日已买入
    return signalTriggerPx(x) > 0;
  }).sort((a, b) => (a.dayRank || 999) - (b.dayRank || 999));

  for (const x of actionPool) {
    const c = normCode(x.code);
    const zone = signalTriggerPx(x);
    const a = aucByCode.get(c);
    const curP = Number(x.price) > 0 ? Number(x.price) : null;
    // 挂单价按 9:25 集合竞价价格 + 战法买入规则确定：竞价价低于击球区 → 直接以竞价价挂单（开盘即成交）
    const aucP = a && Number(a.open) > 0 ? Number(a.open) : null;
    const refP = aucP != null ? aucP : curP;
    const px = buyOrderPx(zone, refP);
    const lowered = px < zone - 0.001;
    const dist = curP != null && zone > 0 ? +(((curP - zone) / zone) * 100).toFixed(2)
      : (x.zoneDistPct != null ? Number(x.zoneDistPct) : null);
    const base = {
      code: x.code, name: x.name,
      strategyName: x.strategyName || '涨停回调战法',
      price: px, zone, defense: Number(x.defense) || null,
      bigDate: x.bigDate || null,
      theme: typeof x.isMainTheme === 'boolean' ? x.isMainTheme : null,
      dist, shares: suggestShares(px), cur: curP
    };
    const key = `B|${x.strategyId || 'sanyin'}|${c}`;
    if (a && a.status === 'cancel') {
      out.push({
        ...base, key,
        side: 'B', group: 'buy-action', status: 'cancel',
        note: `9:25 开盘 ${n2(a.open)} 跌破防守价 ${n2(a.defense)} → 撤单不接`
      });
      continue;
    }
    // 9:25 竞价价已进入击球区 → 开盘即可成交（疑似成交）：只做提示，必须用户手动确认后才写入实盘账本
    if (a && a.status === 'hit') {
      out.push({
        ...base, key,
        side: 'B', group: 'buy-action', status: 'triggered',
        fill: Number(a.open) || px,
        note: `9:25 竞价 ${n2(a.open)} 已进入击球区 ${n2(zone)} → 开盘即可成交（疑似成交，请核对实际成交后点击确认入账）`
      });
      continue;
    }
    if (!doneToday[key] && !inDemandZone(curP, zone)) continue; // 未实操且现价已跌出需求区 → 移出
    const isSanyin = x.strategyId === 'sanyin';
    let note = `${buyCondName(x)}${isSanyin
      ? ` · 回落触及 ${n2(px)} 即成交，防守 ${n2(x.defense)}（跌破撤单）`
      : ' · 结构条件已成立，按现价买入'}`;
    if (lowered) note += ` · 原挂单 ${n2(zone)} 高于${aucP != null ? '集合竞价价' : '现价'} ${n2(refP)}，已同步下调为 ${n2(px)}`;
    if (a) note += ` · 9:25 开盘 ${n2(a.open)} 仍在上方，挂单有效`;
    if (x.execState === 'unfilled') note += ` · 模拟未成交：${x.execReason || '仓位/资金约束'}`;
    if (x.dayRank) note += ` · 今日第 ${x.dayRank}/${x.dayTotal || x.dayRank} 笔`;
    out.push({
      ...base, key,
      side: 'B', group: 'buy-action', status: 'ready', note, fill: null
    });
  }

  // ② 买入预备：挂单提醒同一数据源（观察池距击球区 ≤3%），竞价撤单的不再提醒；竞价已成交转为待确认
  const pad = orderPadData();
  const actionCodes = new Set(out.filter((it) => it.side === 'B').map((it) => normCode(it.code)));
  const prepPool = pad.buyList.filter((x) => {
    const c = normCode(x.code);
    if (x.stage === 'action') return false; // 出手池达标标的归入 ①，避免重复
    if (actionCodes.has(c) || greenBlock) return false;
    if (liveOpenCodes.has(c) || boughtToday.has(c)) return false;
    const a = pad.aucByCode.get(c);
    if (a && a.status === 'cancel') return false; // 竞价跌破防守价 → 撤单不接
    return true;
  });
  for (const x of prepPool) {
    const c = normCode(x.code);
    const sig = sigByCode.get(c) || {};
    const zone = Number(x.zonePx);
    const key = `B|prep|${c}`;
    const curP = Number(x.price) > 0 ? Number(x.price) : null;
    // 竞价后挂单价同样按集合竞价价格 + 买入规则确定（竞价价高于击球区 → 仍挂击球区等回落）
    const pa = pad.aucByCode.get(c);
    const paP = pa && Number(pa.open) > 0 ? Number(pa.open) : null;
    const refP = paP != null ? paP : (x.orderPx != null ? Number(x.orderPx) : curP);
    const px = buyOrderPx(zone, refP);
    // 9:25 竞价已进入击球区 → 开盘即可成交（疑似成交）：只做提示，必须用户手动确认后才写入实盘账本
    if (pa && pa.status === 'hit') {
      out.push({
        key,
        side: 'B', group: 'buy-watch', code: x.code, name: x.name,
        strategyName: x.strategyName || '涨停回调战法',
        price: px, zone, defense: Number(x.defense) || null, status: 'triggered',
        fill: paP || px,
        bigDate: x.bigDate || sig.bigDate || null,
        theme: typeof x.isMainTheme === 'boolean' ? x.isMainTheme
          : (typeof sig.isMainTheme === 'boolean' ? sig.isMainTheme : null),
        dist: x.zoneDistPct != null ? Number(x.zoneDistPct) : null,
        shares: suggestShares(px), cur: curP,
        note: `9:25 竞价 ${n2(paP)} 已进入击球区 ${n2(zone)} → 开盘即可成交（疑似成交，请核对实际成交后点击确认入账）`
      });
      continue;
    }
    if (!doneToday[key] && !inDemandZone(curP, zone)) continue; // 未实操且现价已跌出需求区 → 移出
    out.push({
      key,
      side: 'B', group: 'buy-watch', code: x.code, name: x.name,
      strategyName: x.strategyName || '涨停回调战法',
      price: px, zone, defense: Number(x.defense) || null, status: 'prep',
      bigDate: x.bigDate || sig.bigDate || null,
      theme: typeof x.isMainTheme === 'boolean' ? x.isMainTheme
        : (typeof sig.isMainTheme === 'boolean' ? sig.isMainTheme : null),
      dist: x.zoneDistPct != null ? Number(x.zoneDistPct) : null,
      shares: suggestShares(px), cur: curP,
      note: `现价 ${n2(x.price)}${paP != null ? `（9:25 竞价 ${n2(paP)}）` : ''}，距击球区 ${n2(x.zoneDistPct)}% → 提前挂条件单 ${n2(px)} 买入，回落触及即成交，防守 ${n2(x.defense)}`
    });
  }

  // ③ 卖出：只盯实盘已持有标的；卖出线优先用持仓止损价，未设则参考同标的战法卖出线
  const refSell = new Map();
  for (const it of pad.sellList) {
    if (it.line == null) continue;
    const c = normCode(it.x.code);
    if (!refSell.has(c)) refSell.set(c, it);
  }
  let sellMissing = 0;
  for (const p of cap.open) {
    const c = normCode(p.code);
    const stop = p.planStop != null && Number(p.planStop) > 0 ? Number(p.planStop) : null;
    const ref = refSell.get(c);
    const line = stop != null ? stop : (ref ? Number(ref.line) : null);
    const px = p.markPrice != null ? Number(p.markPrice) : null;
    if (line == null) { sellMissing++; continue; }
    // 9:25 集合竞价价优先判定：竞价即跌破卖出线 → 开盘挂单卖出（触发标记，仍需手动确认入账）
    const aucS = pad.aucByCode.get(c);
    const aucSP = aucS && Number(aucS.open) > 0 ? Number(aucS.open) : null;
    const hitAuc = aucSP != null && line > 0 && aucSP <= line;
    const hit = hitAuc || (px != null && px <= line);
    const label = stop != null ? '止损价' : (ref.mode === 'trail' ? '移动止盈线（参考同战法）' : '破位止损线（参考同战法）');
    const sig = sigByCode.get(c);
    out.push({
      key: `S|live|${c}|${p.buyDate || ''}`,
      side: 'S', group: 'sell', code: p.code, name: p.name,
      strategyName: p.strategy || '未指定战法',
      price: line, status: hit ? 'triggered' : 'holding',
      bigDate: p.bigDate || (sig && sig.bigDate) || null,
      theme: sig && typeof sig.isMainTheme === 'boolean' ? sig.isMainTheme : null,
      dist: px != null && line > 0 ? +(((px - line) / line) * 100).toFixed(2) : null,
      shares: Number(p.shares) || 0, cur: px,
      note: hit
        ? (hitAuc
          ? `实盘持仓 9:25 竞价 ${n2(aucSP)} 已跌破${label} → 开盘挂单卖出（${pctTxt(p.pnlPct)}，核对成交后点击确认入账）`
          : `实盘持仓现价 ${n2(px)} 已跌破${label} → 立即卖出（${pctTxt(p.pnlPct)}）`)
        : `实盘持仓 · ${label} · 现价 ${px != null ? n2(px) : '--'}，距卖出线 ${px != null && line > 0 ? `${n2(((px - line) / line) * 100)}%` : '--'}，跌破即挂单卖出`
    });
  }
  liveOpsMeta = { sellMissing, posFull, hidden: 0 };
  const order = { triggered: 0, ready: 1, prep: 2, holding: 3, cancel: 4 };
  return out.sort((a, b) => (order[a.status] - order[b.status]));
}

function liveOpsView() {
  const ph = livePhase();
  const strat = S.liveOpsStrategy || '涨停回调战法';
  const all = liveOpsItems();
  const doneMap = readStore(LIVE_OPS_DONE_KEY, {})[bjToday()] || {};
  const filtered = strat === 'all' ? all : all.filter((it) => it.strategyName === strat);
  // 15:30 收盘处理：只展示已点击「确认已完成操作」的条目；未确认的不再展示，也不写入实盘账本
  const items = ph === 'after' ? filtered.filter((it) => !!doneMap[it.key]) : filtered;
  liveOpsMeta.hidden = ph === 'after' ? filtered.length - items.length : 0;
  const need = (it) => LIVE_OP_STATUS[it.status].act && !doneMap[it.key];
  const pending = items.filter(need).length;
  const cnt = (list, st) => list.filter((it) => it.status === st && !doneMap[it.key]).length;
  const hot = cnt(items, 'triggered') + cnt(items, 'ready');
  const cap = liveCapacity();
  const names = [...new Set([...systemStrategyNames(), ...all.map((it) => it.strategyName)])].filter(Boolean);
  // 表头点击排序（S.liveOpsSort = { key, dir }）：未指定时保持默认顺序（已触发 > 待挂单 > 预备 > 挂单中 > 撤单）
  const ST_ORDER = { triggered: 0, ready: 1, prep: 2, holding: 3, cancel: 4 };
  const SORT_COLS = {
    name: (it) => it.name || it.code,
    guide: (it) => (it.side === 'B' ? 0 : 1e6) + (Number(it.price) || 0),
    reason: (it) => it.note || '',
    dist: (it) => (it.dist != null ? it.dist : null),
    bigDate: (it) => it.bigDate || null,
    shares: (it) => (it.shares != null ? it.shares : null),
    theme: (it) => (it.theme === true ? 2 : it.theme === false ? 1 : null),
    status: (it) => (ST_ORDER[it.status] != null ? ST_ORDER[it.status] : 9)
  };
  const sortState = S.liveOpsSort || null;
  const list = [...items];
  if (sortState && SORT_COLS[sortState.key]) {
    const get = SORT_COLS[sortState.key];
    const dir = sortState.dir === -1 ? -1 : 1;
    list.sort((a, b) => {
      const x = get(a); const y = get(b);
      if (x == null || y == null) return x === y ? 0 : (x == null ? 1 : -1);
      if (typeof x === 'number' && typeof y === 'number') return (x - y) * dir;
      return String(x).localeCompare(String(y), 'zh') * dir;
    });
  }
  const lh = (key, label) => {
    const on = !!(sortState && sortState.key === key);
    return `<th data-los="${key}" title="点击排序，再点切换升/降序">${label}<i class="si${on ? ' on' : ''}">${on ? (sortState.dir === 1 ? '▲' : '▼') : '↕'}</i></th>`;
  };
  // 分页：默认每页 10 条，可切换每页条数并翻页
  const PAGE_SIZES = [10, 20, 30, 50, 100];
  const pageSize = PAGE_SIZES.includes(Number(S.liveOpsPageSize)) ? Number(S.liveOpsPageSize) : 10;
  const pages = Math.max(1, Math.ceil(list.length / pageSize));
  const page = Math.min(Math.max(1, Number(S.liveOpsPage) || 1), pages);
  S.liveOpsPage = page;
  const shown = list.slice((page - 1) * pageSize, page * pageSize);
  const rows = shown.map((it) => {
    const st = LIVE_OP_STATUS[it.status];
    const doneInfo = liveOpDoneInfo(doneMap[it.key]);
    const done = !!doneInfo;
    const sideTxt = it.side === 'B' ? '买入' : '卖出';
    const isHot = it.status === 'triggered' || it.status === 'ready';
    const rowCls = st.act && !done ? `pending${isHot ? '' : ' cool'}` : 'settled';
    const themeTxt = it.theme === true ? '<span class="tag rd">是</span>'
      : it.theme === false ? '<span style="color:#7b8da4">否</span>'
        : '<span style="color:#5b7194">--</span>';
    return `<tr class="live-op-row clickable ${rowCls}" data-stock="${esc(it.code)}" data-name="${esc(it.name || '')}" data-big-date="${esc(it.bigDate || '')}" data-strategy="${esc(it.strategyName || '')}" data-trade-marks="1">
      <td><b>${esc(it.name || it.code)}</b> <span style="color:#6f8199">${esc(String(it.code).toUpperCase())}</span> <span class="tag">${esc(it.strategyName)}</span></td>
      <td><span class="tag ${it.side === 'B' ? 'rd' : 'gn'}">${sideTxt}</span> <b class="num">${n2(it.price)}</b> <span class="tag ${st.cls}">${st.text}</span></td>
      <td class="live-op-reason">${esc(it.note)}</td>
      <td class="num">${it.dist != null ? `${it.dist >= 0 ? '+' : ''}${n2(it.dist)}%` : '--'}</td>
      <td class="num">${it.bigDate ? esc(it.bigDate) : '--'}</td>
      <td class="num">${it.shares ? it.shares : '--'}</td>
      <td>${themeTxt}</td>
      <td>${st.act
        ? (doneInfo ? `<span class="live-op-done">已完成处理</span>`
          : `<span class="live-op-acts"><button class="btn sm primary live-op-btn" data-live-op-done="${esc(it.key)}">确认已完成操作</button></span>`)
        : '<span style="color:#5b7194">--</span>'}</td>
    </tr>`;
  }).join('');
  const pager = `<div class="live-ops-pager">
    <span>共 ${list.length} 条 · 第 ${page}/${pages} 页</span>
    <label>每页 <select class="trade-sel" data-live-ops-size aria-label="每页条数">${PAGE_SIZES.map((n) => `<option value="${n}"${pageSize === n ? ' selected' : ''}>${n}</option>`).join('')}</select> 条</label>
    <span class="live-ops-pager-btns">
      <button class="btn sm" data-live-ops-page="prev"${page <= 1 ? ' disabled' : ''}>‹ 上一页</button>
      <button class="btn sm" data-live-ops-page="next"${page >= pages ? ' disabled' : ''}>下一页 ›</button>
    </span>
  </div>`;
  const table = `<div class="st-table-wrap live-ops-tbl"><table class="st-table"><thead><tr>
      ${lh('name', '标的名称/编码')}
      ${lh('guide', '挂单买卖指导')}
      ${lh('reason', '挂单理由')}
      ${lh('dist', '距离')}
      ${lh('bigDate', '大阳线日期')}
      ${lh('shares', '建议股数')}
      ${lh('theme', '主流概念板块')}
      ${lh('status', '状态/操作')}
    </tr></thead><tbody>${rows}</tbody></table></div>${pager}`;
  const metaTxt = cap.known
    ? `实盘持仓 ${cap.openCount}/${LIVE_MAX_POS} 只 · 可用资金 ${money(cap.cash)}${liveOpsMeta.posFull ? ` · 仓位已满（${LIVE_MAX_POS} 只），买入提示仍全量列出，下单前请自行核对仓位/资金` : ` · 买入提示按观察池/出手池全量列出（不按仓位/资金截断）`}${liveOpsMeta.hidden ? ` · ${liveOpsMeta.hidden} 条未确认已隐藏` : ''}${liveOpsMeta.sellMissing ? ` · ${liveOpsMeta.sellMissing} 只实盘持仓未设止损价` : ''}`
    : '实盘账本加载中';
  const ready = ph === 'trade' || ph === 'after';
  let body;
  if (ph === 'pre') body = '<div class="empty">今日 9:25 集合竞价尚未结束，操作提示将在竞价结束后生成（9:25 后立即刷新，盘中每分钟刷新）</div>';
  else if (ph === 'weekend') body = '<div class="empty">今日休市，无操作提示</div>';
  else if (ph === 'after' && !items.length) body = `<div class="empty">15:30 收盘处理：仅展示已点击「确认已完成操作」的条目${liveOpsMeta.hidden ? `；今日另有 ${liveOpsMeta.hidden} 条未确认，已不再展示，也未写入实盘账本` : ''}</div>`;
  else if (items.length) body = table;
  else body = `<div class="empty">${strat === 'all'
    ? (liveOpsMeta.posFull ? '实盘持仓已满：买入提示仍按规则全量列出，下单前请自行核对仓位/资金；持仓卖出后额度自然恢复'
      : dlGreenBlock() ? '今日大盘绿盘不开新仓：无买入挂单需求，仅需盯实盘持仓卖出条件单'
        : '当前无出手池达标/接近击球区标的，实盘也无持仓卖出线')
    : '当前战法筛选下暂无操作提示'}</div>`;
  return `<div class="card mt live-ops" id="liveOpsCard">
    <div class="card-h">
      <div><div class="card-t">今日操作提示 ${ready ? `<span class="tag ${hot ? 'rd' : pending ? 'am' : 'gn'}">${pending ? `待处理 ${pending}` : (items.length ? '全部已处理' : '暂无提示')}</span>` : ''}
        ${ph === 'after' && liveOpsMeta.hidden ? `<span class="tag am">未确认 ${liveOpsMeta.hidden} 条已隐藏</span>` : ''}
        ${ready && pending ? `<span class="live-cd">已触发 ${cnt(items, 'triggered')} · 待挂单 ${cnt(items, 'ready')} · 预备 ${cnt(items, 'prep')} · 挂单中 ${cnt(items, 'holding')}</span>` : ''}</div>
        <div class="card-s">${esc(metaTxt)}。买入＝出手池达标/接近击球区（与挂单提醒同源，按 9:25 集合竞价价格与买入规则确定挂单价，符合条件全量列出），卖出＝仅实盘持仓、按卖出规则生成；点击表头可排序；盘中触发或疑似成交只做提醒，不会自动入账，须点击「确认已完成操作」后才写入下方实盘账本；15:30 后未确认的条目不再展示。9:25 竞价后立即刷新、盘中每分钟刷新${liveOpsAt ? ` · 更新 ${esc(bjHm(liveOpsAt))}` : ''}</div></div>
      <select class="trade-sel" data-live-ops-strategy aria-label="按战法筛选">
        <option value="all"${strat === 'all' ? ' selected' : ''}>全部战法</option>
        ${names.map((n) => `<option value="${esc(n)}"${strat === n ? ' selected' : ''}>${esc(n)}</option>`).join('')}
      </select>
    </div>
    ${body}
  </div>`;
}

const dlGreenBlock = () => !!(S.sanyinDayLimit && S.sanyinDayLimit.greenDay);

function liveView() {
  const tab = S.liveTab || 'positions';
  const tabs = `<div class="live-tabs">
    <button class="f-chip ${tab === 'positions' ? 'on' : ''}" data-live-tab="positions">持仓与记录</button>
    <button class="f-chip ${tab === 'review' ? 'on' : ''}" data-live-tab="review">周期复盘</button>
  </div>`;
  const head = `${liveGuideView()}${liveOpsView()}`;
  if (!S.live) return `${banner()}${head}<div class="card"><div class="empty">实盘账本加载中…</div></div>${tabs}`;
  return `${banner()}${head}${liveAccountView(S.live)}${tabs}${tab === 'review' ? liveReviewView() : `${pnlCalendarView('live', S.live.closed || [])}${liveBookView(S.live)}`}`;
}

function liveAccountView(d) {
  const s = d.summary || {};
  const kpi = (label, value, tone, sub) => `<div class="live-kpi">
    <small>${label}</small><b class="num ${tone || ''}">${value}</b>${sub ? `<span>${sub}</span>` : ''}</div>`;
  return `<div class="card">
    <div class="card-h">
      <div><div class="card-t">实盘账户</div><div class="card-s">总资产 = 初始本金 + 已实现盈亏 + 净浮动盈亏（已扣双边费用）</div></div>
      <label class="live-init">初始本金 <input type="number" step="1000" min="0" value="${Number(d.account.initialCapital) || 0}" data-live-init="1"></label>
    </div>
    <div class="live-kpis">
      ${kpi('总资产', money(s.equity), '', `累计 ${pctTxt(s.returnPct)}`)}
      ${kpi('持仓市值', money(s.marketValue), '', `${s.openCount || 0} 只在持 · 仓位 ${n2(s.positionPct)}%`)}
      ${kpi('浮动盈亏', signed(s.unrealized), cls(s.unrealized), '含预估卖出费用')}
      ${kpi('已实现盈亏', signed(s.realized), cls(s.realized), `${s.closedCount || 0} 笔已清仓 · 胜率 ${s.winRate == null ? '--' : `${n2(s.winRate)}%`}`)}
      ${kpi('今日盈亏', signed(s.todayPnl), cls(s.todayPnl), '按昨收计算')}
      ${kpi('可用现金', money(s.cash))}
    </div>
    ${s.cash < 0 ? `<div class="live-warn">⚠ 可用现金为负（${money(s.cash)}）：持仓成本已超过初始本金，请核对「初始本金」与各笔股数是否录入正确。</div>` : ''}
  </div>`;
}

function liveBookView(d) {
  const dr = S.liveDraft || {};
  const val = (k, def) => esc(dr[k] != null ? dr[k] : (def || ''));
  const ev = Number(d.summary && d.summary.equity) || 0;
  const open = d.open || [];
  const closed = d.closed || [];
  const curStrategy = dr.strategy != null ? String(dr.strategy) : '';
  const stratNames = [...new Set([...systemStrategyNames(), curStrategy].filter(Boolean))];
  const stratOpts = `<option value="">请选择战法</option>${stratNames.map((n) => `<option value="${esc(n)}"${curStrategy === n ? ' selected' : ''}>${esc(n)}</option>`).join('')}`;

  const form = `<div class="card mt">
    <div class="card-h"><div><div class="card-t">新增一笔</div><div class="card-s">代码填 6 位数字自动补市场前缀 · 卖出价留空=持仓中，填了即清仓</div></div>
      <button class="btn sm primary" data-live-add="1">${icon('plus')}加入账本</button></div>
    <div class="live-form">
      <label>代码<input data-live-draft="code" value="${val('code')}" placeholder="600000" inputmode="numeric"></label>
      <label>名称<input data-live-draft="name" value="${val('name')}" placeholder="留空自动补全"></label>
      <label>买入日<input data-live-draft="buyDate" type="date" value="${val('buyDate', todayStr())}"></label>
      <label>成本价<input data-live-draft="buyPrice" type="number" step="0.01" value="${val('buyPrice')}" placeholder="0.00"></label>
      <label>股数<input data-live-draft="shares" type="number" step="100" value="${val('shares')}" placeholder="100"></label>
      <label>止损价<input data-live-draft="planStop" type="number" step="0.01" value="${val('planStop')}" placeholder="可选"></label>
      <label>战法<select data-live-draft="strategy">${stratOpts}</select></label>
      <label class="wide">买入理由<input data-live-draft="reason" value="${val('reason')}" placeholder="为什么买，复盘时对照"></label>
    </div>
  </div>`;

  const openRows = open.map((p) => {
    const weight = ev > 0 ? (p.marketValue / ev) * 100 : 0;
    return `<tr>
      <td class="live-td-name"><div class="live-nm">${esc(p.name || p.code)}</div>
        <div class="live-cd">${esc(String(p.code).toUpperCase())}${p.strategy ? ` · ${esc(p.strategy)}` : ''}</div></td>
      <td class="num">${esc(p.buyDate)}</td>
      <td><input class="live-i" type="number" step="0.01" value="${n2(p.buyPrice)}" data-live-id="${p.id}" data-live-field="buyPrice"></td>
      <td><input class="live-i sm" type="number" step="100" value="${p.shares}" data-live-id="${p.id}" data-live-field="shares"></td>
      <td class="num">${n2(p.markPrice)}</td>
      <td class="num">${money(p.marketValue)}</td>
      <td class="num ${cls(p.pnl)}">${signed(p.pnl)}</td>
      <td class="num ${cls(p.pnlPct)}">${pctTxt(p.pnlPct)}</td>
      <td class="num">${n2(weight)}%</td>
      <td class="num">${p.holdDays}d</td>
      <td><input class="live-i sm" type="number" step="0.01" value="${p.planStop == null ? '' : n2(p.planStop)}" data-live-id="${p.id}" data-live-field="planStop" placeholder="未设">
        ${p.planStop != null ? `<div class="live-risk">距 ${n2(p.stopDistPct)}% · 风险 ${money(p.riskAmount)}</div>` : ''}</td>
      <td><input class="live-i sm" type="number" step="0.01" data-live-id="${p.id}" data-live-field="sellPrice" placeholder="清仓价"></td>
      <td><button class="icon-btn" data-live-del="${p.id}" title="删除">${icon('x')}</button></td>
    </tr>`;
  }).join('');

  const closedRows = closed.map((p) => `<tr>
      <td class="live-td-name"><div class="live-nm">${esc(p.name || p.code)}</div>
        <div class="live-cd">${esc(String(p.code).toUpperCase())}${p.strategy ? ` · ${esc(p.strategy)}` : ''}</div></td>
      <td class="num">${esc(p.buyDate)}</td>
      <td class="num">${n2(p.buyPrice)}</td>
      <td class="num">${esc(p.sellDate || '--')}</td>
      <td class="num">${n2(p.sellPrice)}</td>
      <td class="num">${p.shares}</td>
      <td class="num ${cls(p.pnl)}">${signed(p.pnl)}</td>
      <td class="num ${cls(p.pnlPct)}">${pctTxt(p.pnlPct)}</td>
      <td class="num">${p.holdDays}d</td>
      <td><button class="icon-btn" data-live-del="${p.id}" title="删除">${icon('x')}</button></td>
    </tr>`).join('');

  return `${form}
  <div class="card mt">
    <div class="card-h"><div><div class="card-t">持仓中 · ${open.length} 只</div>
      <div class="card-s">成本价 / 股数 / 止损价 可直接改，失焦自动保存；卖出价填入后自动归档</div></div>
      <button class="btn sm" data-live-refresh="1">${icon('refresh-cw')}刷新最新价</button></div>
    ${open.length ? `<div class="live-table-wrap"><table class="st-table live-table">
      <thead><tr><th>标的</th><th>买入日</th><th>成本价</th><th>股数</th><th>最新价</th><th>市值</th><th>浮动盈亏</th><th>收益率</th><th>仓位</th><th>持有</th><th>止损价</th><th>卖出价</th><th></th></tr></thead>
      <tbody>${openRows}</tbody></table></div>`
      : '<div class="empty">还没有持仓记录，用上面的表单加一笔试试</div>'}
  </div>
  <div class="card mt">
    <div class="card-h"><div><div class="card-t">已清仓 · ${closed.length} 笔</div><div class="card-s">已实现盈亏按卖出价扣双边费用计算</div></div></div>
    ${closed.length ? `<div class="live-table-wrap"><table class="st-table live-table">
      <thead><tr><th>标的</th><th>买入日</th><th>成本价</th><th>卖出日</th><th>卖出价</th><th>股数</th><th>已实现</th><th>收益率</th><th>持有</th><th></th></tr></thead>
      <tbody>${closedRows}</tbody></table></div>`
      : '<div class="empty">暂无清仓记录</div>'}
  </div>`;
}

function liveReviewView() {
  const period = S.reviewPeriod || 'week';
  const curStrat = S.reviewStrategy || 'all';
  // 战法名（账本自由文本）→ 稳定 ASCII 键，避免中文进 URL 查询串（服务端 strategyKey 同算法）
  const stratKey = (name) => {
    let h = 5381;
    const s = String(name || '');
    for (let i = 0; i < s.length; i++) h = (((h << 5) + h) + s.charCodeAt(i)) >>> 0;
    return h.toString(36);
  };
  const stratOpts = [...new Set([...((S.live && S.live.open) || []), ...((S.live && S.live.closed) || [])]
    .map((x) => String(x.strategy || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'zh'))
    .map((name) => ({ key: stratKey(name), name }));
  const head = `<div class="live-tabs">
    ${LIVE_PERIODS.map(([k, l]) => `<button class="f-chip ${period === k ? 'on' : ''}" data-review-period="${k}">${l}</button>`).join('')}
    <input class="live-date" type="date" value="${esc(S.reviewDate || todayStr())}" data-review-date="1">
    <select class="trade-sel" data-review-strategy aria-label="按战法筛选">
      <option value="all"${curStrat === 'all' ? ' selected' : ''}>全部战法</option>
      ${stratOpts.map((s) => `<option value="${esc(s.key)}"${curStrat === s.key ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}
    </select>
    <button class="btn sm" data-review-reload="1">${icon('refresh-cw')}重新生成</button>
  </div>`;
  const r = S.review;
  if (!r) return `${head}<div class="card mt"><div class="empty">${S.reviewLoading ? '正在生成复盘报告…' : '正在读取账本…'}</div></div>`;

  const st = r.stats || {};
  const stat = (label, value, tone) => `<div class="live-stat"><small>${label}</small><b class="num ${tone || ''}">${value}</b></div>`;
  const list = (arr, clsName, emptyText) => (arr && arr.length
    ? `<div class="live-list">${arr.map((x) => `<div class="live-item ${clsName}">
        <div class="live-item-t">${esc(x.title)}</div><div class="live-item-d">${esc(x.detail)}</div></div>`).join('')}</div>`
    : `<div class="empty">${emptyText}</div>`);

  return `${head}
  <div class="card mt">
    <div class="card-h"><div><div class="card-t">${esc(r.range.label)} · 复盘结论</div>
      <div class="card-s">共平仓 ${st.closedCount} 笔 · 本期新开 ${st.openedCount} 笔${r.strategy && r.strategy !== 'all' ? ` · 战法筛选：${esc(r.strategyName || '')}` : ''} · 报告由规则引擎依据账本数据生成</div></div>
      <span class="chip ${r.score >= 85 ? 'ok' : r.score >= 55 ? 'warn' : 'err'}">${esc(r.grade)} ${r.score} 分</span></div>
    <div class="live-score">
      <div class="live-score-bar"><i class="${r.score >= 85 ? 'ok' : r.score >= 55 ? 'mid' : 'low'}" style="width:${r.score}%"></i></div>
      <div class="live-score-note">纪律评分 ${r.score}/100 · 由止损执行、盈亏比、持有结构、仓位集中度等规则加权得出</div>
    </div>
    <div class="live-stats">
      ${stat('平仓笔数', st.closedCount)}
      ${stat('胜率', st.winRate == null ? '--' : `${n2(st.winRate)}%`, st.winRate >= 50 ? 'up' : 'down')}
      ${stat('盈亏比（按金额）', st.profitFactor == null ? '∞' : n2(st.profitFactor), st.profitFactor >= 1.5 ? 'up' : 'down')}
      ${stat('每笔期望', signed(st.expectancy), cls(st.expectancy))}
      ${stat('已实现盈亏', signed(st.realized), cls(st.realized))}
      ${stat('平均盈利', `${pctTxt(st.avgWinPct)}`, cls(st.avgWinPct))}
      ${stat('平均亏损', `${pctTxt(st.avgLossPct)}`, cls(st.avgLossPct))}
      ${stat('最大盈利', `${pctTxt(st.maxWin)}`, 'up')}
      ${stat('最大亏损', `${pctTxt(st.maxLoss)}`, 'down')}
      ${stat('平均持有（盈/亏）', `${n2(st.avgHoldWin)} / ${n2(st.avgHoldLoss)} 天`)}
    </div>
  </div>
  <div class="card mt">
    <div class="card-h">
      <div><div class="card-t">AI 深度复盘</div>
        <div class="card-s">大模型只解读账本数据，不预测行情、不推荐个股</div></div>
      <button class="btn sm primary" data-ai-review="1" ${S.aiLoading ? 'disabled' : ''}>${S.aiLoading ? '生成中…' : '生成 AI 复盘'}</button>
    </div>
    ${S.aiReview
      ? `<div class="live-ai">${mdLite(S.aiReview.text)}</div>
         <div class="live-ai-foot">${esc(S.aiReview.model)} · ${esc(S.aiReview.range ? S.aiReview.range.label : '')} · 生成于 ${esc((S.aiReview.generatedAt || '').slice(11, 16))}</div>`
      : `<div class="empty">${S.aiLoading ? '模型正在阅读本期账本，约需 10-30 秒…' : '点击右上角按钮，让模型结合本期统计与逐笔明细给出复盘解读'}</div>`}
  </div>
  <div class="grid g2 mt">
    <div class="card">
      <div class="card-h"><div><div class="card-t">做对了什么</div><div class="card-s">可复制的动作，继续保持</div></div>
        <span class="chip ok">${r.right.length} 条</span></div>
      ${list(r.right, 'good', '本期没有识别到明确的正向动作，先把记录补全')}
    </div>
    <div class="card">
      <div class="card-h"><div><div class="card-t">做错了什么</div><div class="card-s">按严重程度排序，逐条对照</div></div>
        <span class="chip ${r.wrong.length ? 'err' : 'ok'}">${r.wrong.length} 条</span></div>
      ${list(r.wrong, 'bad', '本期未发现明显问题')}
    </div>
  </div>
  <div class="card mt">
    <div class="card-h"><div><div class="card-t">怎么改进</div><div class="card-s">针对上面的问题给出的具体动作</div></div></div>
    ${list(r.advice, 'fix', '保持当前节奏即可')}
  </div>
  <div class="card mt">
    <div class="card-h"><div><div class="card-t">本期平仓明细</div><div class="card-s">复盘数据来源，逐笔可核对</div></div></div>
    ${r.closed.length ? `<div class="live-table-wrap"><table class="st-table live-table">
      <thead><tr><th>标的</th><th>战法</th><th>买入日</th><th>成本价</th><th>卖出日</th><th>卖出价</th><th>股数</th><th>已实现</th><th>收益率</th><th>持有</th></tr></thead>
      <tbody>${r.closed.map((p) => `<tr>
        <td class="live-td-name"><div class="live-nm">${esc(p.name || p.code)}</div><div class="live-cd">${esc(String(p.code).toUpperCase())}</div></td>
        <td>${esc(p.strategy || '--')}</td>
        <td class="num">${esc(p.buyDate)}</td><td class="num">${n2(p.buyPrice)}</td>
        <td class="num">${esc(p.sellDate || '--')}</td><td class="num">${n2(p.sellPrice)}</td>
        <td class="num">${p.shares}</td><td class="num ${cls(p.pnl)}">${signed(p.pnl)}</td>
        <td class="num ${cls(p.pnlPct)}">${pctTxt(p.pnlPct)}</td><td class="num">${p.holdDays}d</td></tr>`).join('')}</tbody>
    </table></div>` : '<div class="empty">本期没有平仓记录</div>'}
  </div>`;
}

// 极简 Markdown 渲染：只处理标题、列表和加粗，避免引入第三方库
function mdLite(text) {
  const esc_ = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const out = [];
  let inList = false;
  const closeList = () => { if (inList) { out.push('</ul>'); inList = false; } };
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const bold = (s) => s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    if (/^#{2,4}\s+/.test(line)) {
      closeList();
      out.push(`<h4 class="live-ai-h">${bold(esc_(line.replace(/^#{2,4}\s+/, '')))}</h4>`);
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      if (!inList) { out.push('<ul class="live-ai-ul">'); inList = true; }
      out.push(`<li>${bold(esc_(line.replace(/^[-*]\s+/, '')))}</li>`);
      continue;
    }
    closeList();
    out.push(`<p>${bold(esc_(line))}</p>`);
  }
  closeList();
  return out.join('');
}

async function loadAiReview() {
  S.aiLoading = true;
  S.aiReview = null;
  render();
  try {
    const body = { period: S.reviewPeriod, strategy: S.reviewStrategy || 'all' };
    if (S.reviewDate) body.date = S.reviewDate;
    S.aiReview = await liveReq('/api/live/review/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  } catch (err) {
    toast(err.message);
  } finally {
    S.aiLoading = false;
    render();
  }
}

async function liveReq(path, options) {
  const res = await fetch(path, options);
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `接口 ${path} 返回 ${res.status}`);
  return json;
}

// —— 模拟交易周期复盘：拉取规则引擎报告 / 大模型解读 ——
async function loadTradeReview(silent) {
  if (!silent) { S.trev = null; S.trevAi = null; }
  S.trevLoading = true;
  render();
  try {
    const q = new URLSearchParams({ period: S.trevPeriod || 'week', strategy: S.tradeStrategy || 'all' });
    if (S.trevDate) q.set('date', S.trevDate);
    S.trev = await liveReq(`/api/trades/review?${q}`);
  } catch (err) {
    toast(err.message);
  } finally {
    S.trevLoading = false;
    render();
  }
}

async function loadTradeAiReview() {
  S.trevAiLoading = true;
  S.trevAi = null;
  render();
  try {
    const body = { period: S.trevPeriod || 'week', strategyId: S.tradeStrategy || 'all' };
    if (S.trevDate) body.date = S.trevDate;
    S.trevAi = await liveReq('/api/trades/review/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  } catch (err) {
    toast(err.message);
  } finally {
    S.trevAiLoading = false;
    render();
  }
}

async function liveReload() {
  try {
    await syncLiveAccount(await liveReq('/api/live'));
  } catch (err) {
    toast(err.message);
    return;
  }
  if (S.liveTab === 'review') await loadReview(S.reviewPeriod, true);
  else render();
}

// —— 实盘账本本地备份：部署重启后服务端临时目录可能被清空，用浏览器备份自动恢复 ——
const LIVE_BACKUP_KEY = 'qai_live_backup_v1';
const LIVE_BACKUP_FIELDS = ['id', 'code', 'name', 'buyDate', 'buyPrice', 'shares', 'sellPrice', 'sellDate', 'planStop', 'planTarget', 'strategy', 'reason', 'note', 'lastPrice', 'lastPriceAt', 'createdAt'];
function backupLive() {
  const d = S.live;
  if (!d) return;
  const positions = [...(d.open || []), ...(d.closed || [])].map((p) => {
    const out = {};
    for (const k of LIVE_BACKUP_FIELDS) if (p[k] != null) out[k] = p[k];
    return out;
  });
  if (!positions.length) return; // 空账本不覆盖已有备份
  writeStore(LIVE_BACKUP_KEY, { at: new Date().toISOString(), account: d.account || null, positions });
}
// 服务端账本为空但本地有备份 → 自动回填（仅恢复，不新建）
async function restoreLiveBackup() {
  const b = readStore(LIVE_BACKUP_KEY, null);
  if (!b || !Array.isArray(b.positions) || !b.positions.length) return false;
  try {
    await liveReq('/api/live/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account: b.account, positions: b.positions })
    });
    S.live = await liveReq('/api/live');
    toast(`已从本地备份恢复实盘账本（${b.positions.length} 笔，备份于 ${String(b.at || '').slice(5, 16).replace('T', ' ')}）`);
    return true;
  } catch (err) {
    return false;
  }
}
async function syncLiveAccount(data) {
  S.live = data;
  if (!data) return;
  const count = ((data.open || []).length) + ((data.closed || []).length);
  if (!count && await restoreLiveBackup()) return;
  backupLive();
}

async function loadReview(period, silent) {
  if (period && period !== S.reviewPeriod) S.aiReview = null;
  S.reviewPeriod = period || 'week';
  if (!silent) { S.review = null; S.aiReview = null; render(); }
  S.reviewLoading = true;
  try {
    const q = new URLSearchParams({ period: S.reviewPeriod, strategy: S.reviewStrategy || 'all' });
    if (S.reviewDate) q.set('date', S.reviewDate);
    S.review = await liveReq(`/api/live/review?${q}`);
  } catch (err) {
    toast(err.message);
  } finally {
    S.reviewLoading = false;
    render();
  }
}

async function addLivePosition() {
  const dr = S.liveDraft || {};
  if (!dr.code || !dr.buyPrice || !dr.shares) { toast('代码、成本价、股数必填'); return; }
  try {
    await liveReq('/api/live/positions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: dr.code, name: dr.name, buyDate: dr.buyDate, buyPrice: dr.buyPrice,
        shares: dr.shares, planStop: dr.planStop, strategy: dr.strategy, reason: dr.reason
      })
    });
    S.liveDraft = {};
    await liveReload();
    toast('已加入账本');
  } catch (err) {
    toast(err.message);
  }
}

async function patchLive(id, body) {
  try {
    await liveReq(`/api/live/positions/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    S.live = await liveReq('/api/live');
    render();
    toast(body.sellPrice != null ? '已清仓，转入历史' : '已保存');
  } catch (err) {
    toast(err.message);
    await liveReload();
  }
}

async function deleteLive(id) {
  try {
    await liveReq(`/api/live/positions/${id}`, { method: 'DELETE' });
    await liveReload();
    toast('已删除');
  } catch (err) {
    toast(err.message);
  }
}

// 确认完成操作 → 仅在用户手动点击后写入实盘账本（买入建仓 / 卖出清仓）
// 系统检测到盘中触发或疑似成交时只更新提示状态，绝不自动写入实盘账本，须逐条手动确认
// 买入股数按每笔 1 万元口径取 100 股整数倍；实际成交价不同可到持仓里改
async function confirmLiveOp(key) {
  const item = liveOpsItems().find((it) => it.key === key);
  const store = readStore(LIVE_OPS_DONE_KEY, {});
  const day = bjToday();
  if (!store[day]) store[day] = {};
  // 仅记录确认时间（历史数据可能残留 label 字段，读取时兼容，不再写入未成交标记）
  store[day][key] = { at: new Date().toISOString() };
  writeStore(LIVE_OPS_DONE_KEY, store);
  if (!item) { render(); return; }
  const open = (S.live && S.live.open) || [];
  const c = normCode(item.code);
  try {
    if (item.side === 'B') {
      if (item.status === 'cancel') { render(); toast('已标记完成（开盘跌破防守价已撤单，未入账）'); return; }
      if (open.some((p) => normCode(p.code) === c)) { render(); toast('已标记完成（实盘账本已有该持仓）'); return; }
      const px = Number(item.fill) > 0 ? Number(item.fill) : Number(item.price);
      const shares = Math.max(100, Math.floor(10000 / px / 100) * 100);
      await liveReq('/api/live/positions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: item.code, name: item.name, buyDate: bjToday(), buyPrice: px, shares,
          planStop: item.defense || null, strategy: item.strategyName, reason: item.note
        })
      });
      await liveReload();
      toast(`已写入实盘买入：${item.name} ${n2(px)} × ${shares} 股`);
    } else {
      const target = open.find((p) => normCode(p.code) === c);
      if (!target) { render(); toast('已标记完成（实盘账本无该持仓，未写入）'); return; }
      await liveReq(`/api/live/positions/${target.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sellPrice: Number(item.price), sellDate: bjToday() })
      });
      await liveReload();
      toast(`已写入实盘卖出：${target.name} ${n2(item.price)}`);
    }
  } catch (err) {
    render();
    toast(`已完成标记，写入账本失败：${err.message}`);
    return;
  }
  render();
}

// —— 盘中实时刷新出手指导 / 操作提示：9:25 竞价后立即刷新一次，盘中每 1 分钟刷新 ——
// 只替换这两张卡片，避免打断持仓表格里正在编辑的输入框
let liveOpsLastAt = 0;
async function refreshLiveOps() {
  if (S.view !== 'live') return;
  try {
    const [sig, trades, live] = await Promise.all([
      api('/api/signals'), api('/api/trades'), api('/api/live').catch(() => null)
    ]);
    S.signals = sig.items || [];
    S.sanyinDayLimit = sig.dayLimit || S.sanyinDayLimit;
    S.sanyinAuction = sig.auction || S.sanyinAuction;
    S.signalsUpdatedAt = sig.scannedAt || S.signalsUpdatedAt;
    if (trades) S.trades = trades;
    if (live) { S.live = live; backupLive(); }
    liveOpsAt = new Date().toISOString();
    const g = document.getElementById('liveGuideCard');
    if (!g) { render(); return; }
    g.outerHTML = liveGuideView();
    const o = document.getElementById('liveOpsCard');
    if (o) o.outerHTML = liveOpsView();
  } catch (err) { /* 刷新失败静默，下一周期重试 */ }
}

setInterval(() => {
  if (S.view !== 'live') { liveOpsLastAt = 0; return; } // 离开实盘页重置，切回时立即刷新
  const { day, mins } = bjClock();
  if (day === 0 || day === 6) return;
  // 窗口 9:25 竞价后 – 15:32：15:30 进入收盘处理后仍刷新一次，让未确认条目按规则自动隐藏
  if (mins < LIVE_AUCTION_MIN || mins >= LIVE_CLOSE_MIN + 2) return;
  const auction = mins <= 9 * 60 + 31; // 竞价结果窗口加密到 15 秒
  if (Date.now() - liveOpsLastAt < (auction ? 15 * 1000 : 60 * 1000)) return;
  liveOpsLastAt = Date.now();
  refreshLiveOps();
}, 5000);

document.addEventListener('input', (e) => {
  const d = e.target.closest('[data-live-draft]');
  if (!d) return;
  if (!S.liveDraft) S.liveDraft = {};
  S.liveDraft[d.dataset.liveDraft] = d.value;
});

document.addEventListener('change', async (e) => {
  const trevDate = e.target.closest('[data-trev-date]');
  if (trevDate) {
    S.trevDate = trevDate.value || null;
    await loadTradeReview();
    return;
  }
  const trevStrat = e.target.closest('[data-trev-strategy]');
  if (trevStrat) {
    S.tradeStrategy = trevStrat.value || 'all';
    await loadTradeReview();
    return;
  }
  const init = e.target.closest('[data-live-init]');
  if (init) {
    try {
      await liveReq('/api/live/account', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initialCapital: Number(init.value) || 0 })
      });
      await liveReload();
      toast('初始本金已更新');
    } catch (err) { toast(err.message); }
    return;
  }
  const dateInp = e.target.closest('[data-review-date]');
  if (dateInp) {
    S.reviewDate = dateInp.value || null;
    await loadReview(S.reviewPeriod);
    return;
  }
  const revStrat = e.target.closest('[data-review-strategy]');
  if (revStrat) {
    S.reviewStrategy = revStrat.value || 'all';
    S.aiReview = null;
    await loadReview(S.reviewPeriod);
    return;
  }
  const opsStrat = e.target.closest('[data-live-ops-strategy]');
  if (opsStrat) {
    S.liveOpsStrategy = opsStrat.value || '涨停回调战法';
    S.liveOpsPage = 1;
    render();
    return;
  }
  const padStratSel = e.target.closest('[data-order-strat]');
  if (padStratSel) {
    S.orderPadStrategy = padStratSel.value || '涨停回调战法';
    if (!S.orderPage) S.orderPage = { buy: 1, sell: 1 };
    S.orderPage.buy = 1;
    S.orderPage.sell = 1;
    render();
    return;
  }
  const opsSize = e.target.closest('[data-live-ops-size]');
  if (opsSize) {
    S.liveOpsPageSize = Math.max(1, Number(opsSize.value) || 10);
    S.liveOpsPage = 1;
    render();
    return;
  }
  const draftSel = e.target.closest('select[data-live-draft]');
  if (draftSel) {
    if (!S.liveDraft) S.liveDraft = {};
    S.liveDraft[draftSel.dataset.liveDraft] = draftSel.value;
    return;
  }
  const field = e.target.closest('[data-live-field]');
  if (!field) return;
  const v = String(field.value).trim();
  await patchLive(field.dataset.liveId, { [field.dataset.liveField]: v });
});

document.addEventListener('click', async (e) => {
  const tradeTab = e.target.closest('[data-trade-tab]');
  if (tradeTab) {
    S.tradeTab = tradeTab.dataset.tradeTab;
    render();
    if (S.tradeTab === 'review' && !S.trev) await loadTradeReview(true);
    return;
  }
  const trevPer = e.target.closest('[data-trev-period]');
  if (trevPer) {
    if (trevPer.dataset.trevPeriod !== S.trevPeriod) S.trevAi = null;
    S.trevPeriod = trevPer.dataset.trevPeriod;
    await loadTradeReview();
    return;
  }
  if (e.target.closest('[data-trev-reload]')) {
    await loadTradeReview();
    return;
  }
  if (e.target.closest('[data-trev-ai]')) {
    if (!S.trevAiLoading) await loadTradeAiReview();
    return;
  }
  const tab = e.target.closest('[data-live-tab]');
  if (tab) {
    S.liveTab = tab.dataset.liveTab;
    render();
    if (S.liveTab === 'review' && !S.review) await loadReview(S.reviewPeriod);
    return;
  }
  const opDone = e.target.closest('[data-live-op-done]');
  if (opDone) {
    await confirmLiveOp(opDone.dataset.liveOpDone);
    return;
  }
  const opPage = e.target.closest('[data-live-ops-page]');
  if (opPage) {
    const dir = opPage.dataset.liveOpsPage === 'next' ? 1 : -1;
    S.liveOpsPage = Math.max(1, (Number(S.liveOpsPage) || 1) + dir);
    render();
    return;
  }
  const per = e.target.closest('[data-review-period]');
  if (per) {
    await loadReview(per.dataset.reviewPeriod);
    return;
  }
  if (e.target.closest('[data-review-reload]')) {
    await loadReview(S.reviewPeriod);
    return;
  }
  if (e.target.closest('[data-ai-review]')) {
    if (!S.aiLoading) await loadAiReview();
    return;
  }
  if (e.target.closest('[data-live-add]')) {
    await addLivePosition();
    return;
  }
  if (e.target.closest('[data-live-refresh]')) {
    try {
      const r = await liveReq('/api/live/prices', { method: 'POST' });
      S.live = r.data;
      render();
      toast(`已刷新 ${r.updated} 只最新价`);
    } catch (err) { toast(err.message); }
    return;
  }
  const del = e.target.closest('[data-live-del]');
  if (del) await deleteLive(del.dataset.liveDel);
});

/* ================= 长期定投：个人定投记录表 + 周期报表 ================= */
const DCA_PERIODS = [{ k: 'daily', t: '每日' }, { k: 'weekly', t: '每周' }, { k: 'monthly', t: '每月' }, { k: 'yearly', t: '每年' }];
const DCA_TABS = [{ k: 'book', t: '持仓明细' }, { k: 'perf', t: '表现分析' }, { k: 'report', t: '周期报告' }];
const DCA_CATS = ['债券', '黄金', '股票', '现金', '其他'];
const DCA_COLORS = ['#22d3ee', '#8b9dff', '#f5a524', '#34d399', '#f472b6', '#60a5fa', '#a78bfa', '#fb7185', '#facc15', '#2dd4bf'];

function dcaNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
function dcaMoney(v) { return dcaNum(v).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function dcaShort(v) { const n = dcaNum(v); return Math.abs(n) >= 10000 ? `${(n / 10000).toFixed(2)} 万` : dcaMoney(n); }
function dcaSigned(v) { const n = dcaNum(v); return `${n > 0 ? '+' : ''}${dcaMoney(n)}`; }
function dcaPct(v) { const n = dcaNum(v); return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`; }
function dcaTone(v) { const n = dcaNum(v); return n > 0 ? 'up' : n < 0 ? 'down' : 'flat'; }
function dcaWhen(iso) {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '尚未刷新';
  const d = new Date(t);
  const pad = (x) => String(x).padStart(2, '0');
  const diff = Math.max(0, Date.now() - t);
  const rel = diff < 60000 ? '刚刚' : diff < 3600000 ? `${Math.floor(diff / 60000)} 分钟前`
    : diff < 86400000 ? `${Math.floor(diff / 3600000)} 小时前` : `${Math.floor(diff / 86400000)} 天前`;
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}（${rel}）`;
}

async function dcaReq(path, options) {
  const res = await fetch(path, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `接口异常 ${res.status}`);
  return data;
}

async function loadDca() {
  if (S.dcaLoading) return;
  S.dcaLoading = true;
  try {
    S.dca = await api('/api/dca');
  } catch (err) {
    toast(`定投账本读取失败：${err.message}`);
  } finally {
    S.dcaLoading = false;
  }
  if (S.view === 'dca') render();
}

async function loadDcaReport(period) {
  const per = period || S.dcaPeriod;
  if (S.dcaReportLoading) return;
  S.dcaReportLoading = true;
  if (!S.dcaReportTried) S.dcaReportTried = {};
  S.dcaReportTried[per] = true;
  try {
    S.dcaReport = await dcaReq(`/api/dca/report?period=${encodeURIComponent(per)}`);
  } catch (err) {
    toast(`报表生成失败：${err.message}`);
  } finally {
    S.dcaReportLoading = false;
  }
  if (S.view === 'dca') render();
}

// 报表按周期懒加载：渲染期不直接请求，推迟到下一个宏任务，避免渲染-请求互相触发
function dcaEnsureReport() {
  const per = S.dcaPeriod;
  if (S.dcaTab === 'book' || S.dcaReportLoading) return;
  if (S.dcaReport && S.dcaReport.period === per) return;
  if (S.dcaReportTried && S.dcaReportTried[per]) return;
  setTimeout(() => { loadDcaReport(per).catch(() => {}); }, 0);
}

function dcaDraftVal(k) { return S.dcaDraft && S.dcaDraft[k] != null ? S.dcaDraft[k] : ''; }

/* ---------- 视图 ---------- */
function dcaView() {
  const d = S.dca;
  if (!d) {
    return `<div class="card"><div class="card-h"><div class="card-t">长期定投</div><div class="card-s">个人定投记录表 · 周期报表</div></div><div class="empty">正在读取定投账本…</div></div>`;
  }
  dcaEnsureReport();
  return `<div class="dca">${dcaHero(d)}${dcaKpis(d)}${dcaTabBar()}${dcaTabBody(d)}</div>`;
}

function dcaHero(d) {
  const at = d.refreshedAt;
  const next = d.nextRefreshAt;
  const err = d.refreshError ? `<span class="dca-warn" title="${esc(d.refreshError)}">行情刷新异常</span>` : '';
  return `<section class="card dca-hero">
    <div class="dca-hero-l">
      <div class="dca-plan">${esc(d.name || '长期定投')}</div>
      <div class="dca-note">${esc(d.note || '')}</div>
    </div>
    <div class="dca-hero-r">
      <div class="dca-refresh-line"><i class="dca-live"></i>数据最后刷新 <b>${esc(dcaWhen(at))}</b> ${err}</div>
      <div class="dca-refresh-sub">行情每 ${Math.round((d.refreshIntervalMs || 3600000) / 60000)} 分钟自动刷新${next ? ` · 下次 ${esc(dcaWhen(next).replace(/（.*）/, ''))}` : ''}${d.snapshotDays ? ` · 已积累 ${d.snapshotDays} 天快照` : ''}</div>
      <button class="btn sm" data-dca-refresh>立即刷新行情</button>
    </div>
  </section>`;
}

function dcaKpis(d) {
  const s = d.summary || {};
  const cards = [
    { l: '总市值', v: dcaShort(s.totalValue), s: `${s.count || 0} 个标的`, tone: '' },
    { l: '投入成本', v: dcaShort(s.totalCost), s: `底仓目标 ${dcaShort(s.totalBase)}`, tone: '' },
    { l: '累计盈亏', v: dcaSigned(s.totalProfit), s: dcaPct(s.totalProfitPct), tone: dcaTone(s.totalProfit) },
    { l: '已收分红', v: dcaMoney(s.totalDividend), s: '累计现金分红', tone: 'flat' },
    { l: dcaNum(s.gapToBase) >= 0 ? '距底仓空间' : '超出底仓', v: dcaShort(Math.abs(dcaNum(s.gapToBase))), s: `占目标 ${dcaPct(s.totalBase > 0 ? (s.totalValue / s.totalBase) * 100 : 0)}`, tone: '' }
  ];
  return `<div class="dca-kpis">${cards.map((c) => `<div class="dca-kpi"><div class="dca-kpi-l">${c.l}</div><div class="dca-kpi-v ${c.tone}">${c.v}</div><div class="dca-kpi-s">${c.s}</div></div>`).join('')}</div>`;
}

function dcaTabBar() {
  const per = S.dcaTab === 'book' ? '' : `<div class="dca-periods">${DCA_PERIODS.map((p) => `<button class="dca-p ${S.dcaPeriod === p.k ? 'on' : ''}" data-dca-period="${p.k}">${p.t}</button>`).join('')}</div>`;
  return `<div class="dca-tabs"><div class="dca-tabs-l">${DCA_TABS.map((t) => `<button class="dca-tab ${S.dcaTab === t.k ? 'on' : ''}" data-dca-tab="${t.k}">${t.t}</button>`).join('')}</div>${per}</div>`;
}

function dcaTabBody(d) {
  if (S.dcaTab === 'perf') return dcaPerfView(d);
  if (S.dcaTab === 'report') return dcaReportView(d);
  return dcaBookView(d);
}

/* ---------- 持仓明细（可编辑记录表） ---------- */
// 可写公式的数值字段（与后端 NUM_FIELDS 保持一致）
const DCA_NUM_FIELDS = ['costPrice', 'shares', 'costManual', 'valueManual', 'dividend', 'basePosition', 'positionCap', 'targetPct'];
const DCA_FX_HINT = '支持公式：+1000 在当前值上加 1000，-500 在当前值上减 500，=1000*1.1 按四则运算计算';

function dcaInp(it, field, w, opts) {
  const o = opts || {};
  const raw = o.val != null ? o.val : it[field];
  const val = raw == null ? '' : raw;
  const tipTxt = [o.tip || '', DCA_NUM_FIELDS.includes(field) ? DCA_FX_HINT : ''].filter(Boolean).join('；');
  const tip = tipTxt ? ` title="${esc(tipTxt)}"` : '';
  return `<input class="dca-i${o.cls ? ` ${o.cls}` : ''}" style="width:${w}px" data-dca-field="${field}" data-dca-id="${it.id}" data-dca-was="${esc(val)}" inputmode="${o.mode || 'text'}" value="${esc(val)}"${tip}>`;
}
function dcaCatSel(it) {
  return `<select class="dca-i dca-sel" data-dca-field="category" data-dca-id="${it.id}">${DCA_CATS.map((c) => `<option ${c === it.category ? 'selected' : ''}>${c}</option>`).join('')}</select>`;
}

function dcaBookView(d) {
  const items = d.items || [];
  const s = d.summary || {};
  const rows = items.map((it) => `<tr>
    <td>${dcaCatSel(it)}</td>
    <td>${dcaInp(it, 'name', 100)}</td>
    <td>${dcaInp(it, 'code', 62)}</td>
    <td>${dcaInp(it, 'plan', 118)}</td>
    <td>${dcaInp(it, 'gridStep', 62)}</td>
    <td>${dcaInp(it, 'refIndex', 82)}</td>
    <td class="num dca-price" title="${it.quotable ? `行情刷新于 ${esc(dcaWhen(it.priceAt))}` : '手动维护，不参与行情刷新'}">${it.quotable ? (it.price == null ? '--' : n2(it.price)) : '—'}</td>
    <td>${dcaInp(it, 'costPrice', 74, { mode: 'decimal' })}</td>
    <td>${dcaInp(it, 'shares', 66, { mode: 'decimal' })}</td>
    <td>${dcaInp(it, 'costManual', 92, { mode: 'decimal', cls: 'dca-auto', val: it.costAmount, tip: '按成本价×股数自动计算；手动改这里则以你填的金额为准，清空恢复自动' })}</td>
    <td>${dcaInp(it, 'valueManual', 96, { mode: 'decimal', cls: 'dca-auto', val: it.marketValue, tip: it.quotable ? '每 60 分钟按现价×股数刷新；手动改这里则固定为手动持仓量，清空恢复自动' : '无行情标的，按手动持仓量计算' })}</td>
    <td class="num ${dcaTone(it.profit)}" title="市值 ${dcaMoney(it.marketValue)} · 成本 ${dcaMoney(it.costAmount)}">${dcaSigned(it.profit)}</td>
    <td class="num ${dcaTone(it.profit)}">${dcaPct(it.profitPct)}</td>
    <td>${dcaInp(it, 'dividend', 74, { mode: 'decimal' })}</td>
    <td>${dcaInp(it, 'basePosition', 84, { mode: 'decimal' })}</td>
    <td>${dcaInp(it, 'positionCap', 84, { mode: 'decimal' })}</td>
    <td class="num ${dcaNum(it.gapToBase) <= 0 ? 'down' : ''}" title="距持仓上限 ${dcaMoney(it.gapToCap)}">${dcaMoney(it.gapToBase)}</td>
    <td>${dcaInp(it, 'targetPct', 60, { mode: 'decimal' })}</td>
    <td class="num">${n2(it.latestPct)}%</td>
    <td class="dca-ops"><button class="icon-btn dca-del" data-dca-del="${it.id}" title="删除该标的">✕</button></td>
  </tr>`).join('');

  const total = `<tr class="dca-total">
    <td>合计</td><td colspan="8">${items.length} 个标的 · 现价自动取行情</td>
    <td class="num">${dcaMoney(s.totalCost)}</td><td class="num">${dcaMoney(s.totalValue)}</td>
    <td class="num ${dcaTone(s.totalProfit)}">${dcaSigned(s.totalProfit)}</td>
    <td class="num ${dcaTone(s.totalProfit)}">${dcaPct(s.totalProfitPct)}</td>
    <td class="num">${dcaMoney(s.totalDividend)}</td>
    <td class="num">${dcaMoney(s.totalBase)}</td><td class="num">${dcaMoney(s.totalCap)}</td>
    <td class="num">${dcaMoney(s.gapToBase)}</td>
    <td class="num">${n2(s.totalTargetPct)}</td><td class="num">100.00%</td><td></td>
  </tr>`;

  return `<section class="card">
    <div class="card-h"><div class="card-t">定投记录表</div><div class="card-s">成本价、股数、持仓量、分红、底仓、目标占比可直接修改，改完即时保存；数值框支持公式：+1000 加、-500 减、=1000*1.1 按表达式算</div></div>
    <div class="st-table-wrap dca-wrap">
      <table class="st-table dca-table">
        <thead><tr>
          <th>分类</th><th>标的</th><th>编码</th><th>定投计划</th><th>网格步长</th><th>参考指标</th><th class="num">现价</th>
          <th>成本价</th><th>股数</th><th class="num">成本金额</th><th class="num">最新持仓量</th><th class="num">盈亏</th><th class="num">盈亏%</th>
          <th>已收分红</th><th>底仓</th><th>持仓上限</th><th class="num">距底仓</th><th>目标占比</th><th class="num">最新占比</th><th></th>
        </tr></thead>
        <tbody>${rows}${total}</tbody>
      </table>
    </div>
    ${dcaAddForm()}
  </section>`;
}

function dcaAddForm() {
  const f = (k, label, w) => `<label class="dca-af"><span>${label}</span><input data-dca-draft="${k}" inputmode="text" style="width:${w}px" value="${esc(dcaDraftVal(k))}"></label>`;
  return `<div class="dca-add">
    <div class="dca-add-h">新增标的</div>
    <div class="dca-add-row">
      <label class="dca-af"><span>分类</span><select data-dca-draft="category">${DCA_CATS.map((c) => `<option ${dcaDraftVal('category') === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      ${f('name', '标的', 110)}${f('code', '编码', 70)}${f('plan', '定投计划', 130)}${f('gridStep', '网格步长', 70)}${f('refIndex', '参考指标', 90)}
      ${f('costPrice', '成本价', 80)}${f('shares', '股数', 70)}${f('costManual', '成本金额', 90)}${f('valueManual', '最新持仓量', 96)}${f('basePosition', '底仓', 90)}${f('positionCap', '持仓上限', 90)}${f('targetPct', '目标占比', 70)}
      <button class="btn primary sm" data-dca-add>添加</button>
    </div>
  </div>`;
}

/* ---------- 表现分析 ---------- */
function dcaPerfView(d) {
  const s = d.summary || {};
  const rep = S.dcaReport && S.dcaReport.period === S.dcaPeriod ? S.dcaReport : null;
  const pieSrc = S.dcaPieMode === 'item'
    ? (d.items || []).filter((x) => x.marketValue > 0).map((x) => ({ name: x.name, value: x.marketValue, pct: x.latestPct })).sort((a, b) => b.value - a.value)
    : (s.byCategory || []).map((c) => ({ name: c.category, value: c.value, pct: c.pct }));
  const latest = rep && rep.buckets && rep.buckets.length ? rep.buckets[0] : null;
  return `<div class="dca-perf">
    <section class="card">
      <div class="card-h"><div class="card-t">市值结构</div>
        <div class="dca-pie-switch">
          <button class="dca-p ${S.dcaPieMode === 'category' ? 'on' : ''}" data-dca-pie="category">按分类</button>
          <button class="dca-p ${S.dcaPieMode === 'item' ? 'on' : ''}" data-dca-pie="item">按标的</button>
        </div>
      </div>
      ${dcaPieBlock(pieSrc, s.totalValue)}
    </section>
    <section class="card">
      <div class="card-h"><div class="card-t">收益趋势</div><div class="card-s">${rep ? esc(rep.sourceLabel || '') : '正在生成…'} · 纵轴为收益金额（盈亏）</div></div>
      ${rep ? dcaLineBlock(rep) : `<div class="empty">正在计算账户历史净值…</div>`}
    </section>
    <section class="card dca-span2">
      <div class="card-h"><div class="card-t">标的表现（${esc((rep && rep.periodLabel) || '本周')}）</div><div class="card-s">按区间市值变化排序，手动标的按录入持仓量计</div></div>
      ${latest ? dcaContribTable(latest) : `<div class="empty">暂无区间数据</div>`}
    </section>
  </div>`;
}

function dcaPieBlock(list, totalValue) {
  const sum = list.reduce((a, b) => a + dcaNum(b.value), 0) || 1;
  const parts = [];
  let ang = -Math.PI / 2;
  const cx = 110;
  const cy = 110;
  const r = 92;
  const ir = 58;
  if (list.length === 1) {
    parts.push(`<circle cx="${cx}" cy="${cy}" r="${(r + ir) / 2}" fill="none" stroke="${DCA_COLORS[0]}" stroke-width="${r - ir}" opacity=".9"></circle>`);
  } else {
    list.forEach((it, i) => {
      if (!(dcaNum(it.value) > 0)) return;
      const a = (dcaNum(it.value) / sum) * Math.PI * 2;
      const a0 = ang;
      const a1 = ang + a;
      ang = a1;
      const large = a > Math.PI ? 1 : 0;
      const d = [
        `M ${(cx + r * Math.cos(a0)).toFixed(2)} ${(cy + r * Math.sin(a0)).toFixed(2)}`,
        `A ${r} ${r} 0 ${large} 1 ${(cx + r * Math.cos(a1)).toFixed(2)} ${(cy + r * Math.sin(a1)).toFixed(2)}`,
        `L ${(cx + ir * Math.cos(a1)).toFixed(2)} ${(cy + ir * Math.sin(a1)).toFixed(2)}`,
        `A ${ir} ${ir} 0 ${large} 0 ${(cx + ir * Math.cos(a0)).toFixed(2)} ${(cy + ir * Math.sin(a0)).toFixed(2)}`,
        'Z'
      ].join(' ');
      parts.push(`<path d="${d}" fill="${DCA_COLORS[i % DCA_COLORS.length]}" fill-opacity=".85" stroke="rgba(6,10,18,.6)" stroke-width="1"><title>${esc(it.name)} ${((dcaNum(it.value) / sum) * 100).toFixed(2)}%</title></path>`);
    });
  }
  const legend = list.map((it, i) => `<div class="dca-lg">
      <i style="background:${DCA_COLORS[i % DCA_COLORS.length]}"></i>
      <span class="dca-lg-n" title="${esc(it.name)}">${esc(it.name)}</span>
      <span class="dca-lg-p">${((dcaNum(it.value) / sum) * 100).toFixed(2)}%</span>
      <span class="dca-lg-v">${dcaShort(it.value)}</span>
    </div>`).join('');
  return `<div class="dca-pie">
    <svg viewBox="0 0 220 220" class="dca-pie-svg" role="img" aria-label="市值结构饼图">
      ${parts.join('')}
      <text x="${cx}" y="${cy - 6}" text-anchor="middle" class="dca-pie-t1">总市值</text>
      <text x="${cx}" y="${cy + 16}" text-anchor="middle" class="dca-pie-t2">${esc(dcaShort(totalValue))}</text>
    </svg>
    <div class="dca-legend">${legend}</div>
  </div>`;
}

// 折线图：纵轴画的是「收益金额（盈亏）」——总收益 = 市值 + 已收分红 - 成本金额，各标的曲线同理；
// 纵轴零点即投入成本基准线（市值 = 成本 - 已收分红 时盈亏为 0），固定按天（逐日）取点，未更新表格的日期沿用最近一次保存的前值
const DCA_TOTAL_KEY = '__total__';
// 纵轴刻度文案：绝对值 ≥ 1 万按万、否则按元，始终带正负号
function dcaProfitAxis(v) {
  const n = dcaNum(v);
  const abs = Math.abs(n);
  const body = abs >= 10000 ? `${(abs / 10000).toFixed(2)}万` : `${Math.round(abs)}元`;
  return `${n > 0 ? '+' : n < 0 ? '-' : ''}${body}`;
}
// 图例与浮层的收益金额文案：带符号、千分位
function dcaProfitText(v) {
  const n = dcaNum(v);
  const abs = Math.abs(n);
  const body = abs >= 10000 ? `${(abs / 10000).toFixed(2)} 万` : abs.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n > 0 ? '+' : n < 0 ? '-' : ''}${body}`;
}
function dcaLineBlock(rep) {
  const pts = dcaDailyPoints(rep.points || []);
  if (pts.length < 2) {
    return `<div class="empty">快照数据不足：需自 ${esc(String(rep.start || '2026-12-25'))} 起积累至少 2 个交易日（当前 ${pts.length} 个），保存记录表或刷新行情后逐日累积</div>`;
  }
  if (!S.dcaLineHidden || typeof S.dcaLineHidden !== 'object') S.dcaLineHidden = {};
  const hid = S.dcaLineHidden;
  const curvesAll = rep.curves && rep.curves.length
    ? rep.curves
    : [...new Set([].concat(...pts.map((x) => Object.keys(x.items || {}))))].map((id) => ({ id, name: id }));
  // 某标的某日的收益金额（盈亏）；后端未提供 profitItems 时退回按市值画（兼容旧数据）
  const profitOf = (x, id) => {
    const pi = x && x.profitItems ? x.profitItems : null;
    return pi && pi[id] !== undefined ? dcaNum(pi[id]) : dcaNum((x && x.items) || {})[id] || 0;
  };
  const curves = curvesAll
    .map((c, i) => {
      const vals = pts.map((x) => profitOf(x, c.id));
      // 配色从第 2 个色号开始，避免与总收益曲线的青色撞色
      return { id: c.id, name: c.name || c.id, category: c.category, vals, max: Math.max(...vals), min: Math.min(...vals), color: DCA_COLORS[(i + 1) % DCA_COLORS.length] };
    })
    .filter((c) => Math.abs(c.max) > 0.005 || Math.abs(c.min) > 0.005);
  const showTotal = !hid[DCA_TOTAL_KEY];
  const W = 780;
  const H = 268;
  const pl = 76;
  const pr = 14;
  const pt = 14;
  const pb = 26;
  const vals = pts.map((x) => dcaNum(x.profit));
  // 值域必须包含 0，保证成本基准线（盈亏 0）始终在可视范围内
  const pool = [0];
  if (showTotal) pool.push(...vals);
  curves.forEach((c) => {
    if (!hid[c.id]) pool.push(...c.vals);
  });
  let min = Math.min(...pool);
  let max = Math.max(...pool);
  if (!(max > min)) max = min + (Math.abs(min) * 0.02 || 1);
  const span = max - min || 1;
  min -= span * 0.14;
  max += span * 0.14;
  const X = (i) => pl + (i / Math.max(1, pts.length - 1)) * (W - pl - pr);
  const Y = (v) => pt + (1 - (v - min) / (max - min || 1)) * (H - pt - pb);
  const Y0 = Y(0);
  const pathOf = (arr) => arr.map((v, i) => `${i ? 'L' : 'M'} ${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join(' ');
  const totalLine = pathOf(vals);
  const totalArea = showTotal ? `${totalLine} L ${X(pts.length - 1).toFixed(1)} ${Y0.toFixed(1)} L ${pl} ${Y0.toFixed(1)} Z` : '';
  // 投入成本基准线：收益金额口径下就是纵轴 0 刻度
  const zeroLine = `<line x1="${pl}" y1="${Y0.toFixed(1)}" x2="${W - pr}" y2="${Y0.toFixed(1)}" stroke="#8b9dff" stroke-width="1.1" stroke-dasharray="5 4" opacity=".75"><title>投入成本基准线：盈亏 0（市值 = 成本 - 已收分红）</title></line>`;
  const grid = [0, 0.25, 0.5, 0.75, 1].map((g) => {
    const v = max - (max - min) * g;
    const y = pt + (H - pt - pb) * g;
    return `<line x1="${pl}" y1="${y.toFixed(1)}" x2="${W - pr}" y2="${y.toFixed(1)}" stroke="rgba(31,44,67,.85)" stroke-width="1"/>
      <text x="${pl - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="dca-axis">${dcaProfitAxis(v)}</text>`;
  }).join('');
  // 交易日少时按实际点数取刻度，避免同一标签重复；标签统一 MM-DD
  const xTicks = Math.max(2, Math.min(6, pts.length));
  const usedIdx = new Set();
  const xlabels = Array.from({ length: xTicks }, (_, i) => {
    const idx = pts.length <= xTicks ? i : Math.round((i / (xTicks - 1)) * (pts.length - 1));
    if (usedIdx.has(idx)) return '';
    usedIdx.add(idx);
    return `<text x="${X(idx).toFixed(1)}" y="${H - 8}" text-anchor="middle" class="dca-axis">${pts[idx].date.slice(5)}</text>`;
  }).join('');
  const first = vals[0];
  const lastV = vals[vals.length - 1];
  const chg = lastV - first;
  const firstCost = dcaNum(pts[0].cost);
  const chgPct = firstCost > 0 ? (chg / firstCost) * 100 : 0;
  const curvePaths = curves.map((c) => (hid[c.id]
    ? ''
    : `<path d="${pathOf(c.vals)}" fill="none" stroke="${c.color}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" opacity=".92"><title>${esc(c.name)}</title></path>`)).join('');
  const lgItem = (key, name, color, value, on, extra) => `<button type="button" class="dca-lgi ${on ? 'on' : 'off'}" data-dca-line="${key}" title="点击${on ? '隐藏' : '显示'}「${esc(name)}」曲线">
      <i style="background:${color}"></i><span class="dca-lg-n">${esc(name)}</span><span class="dca-lgv">${value}</span>${extra || ''}</button>`;
  const legend = [
    lgItem(DCA_TOTAL_KEY, '总收益', '#22d3ee', dcaProfitText(lastV), showTotal),
    ...curves.map((c) => lgItem(esc(c.id), c.name, c.color, dcaProfitText(c.vals[c.vals.length - 1]), !hid[c.id]))
  ].join('');
  const offCount = (showTotal ? 0 : 1) + curves.filter((c) => hid[c.id]).length;
  // 悬停交互所需的高亮点（总收益 + 各可见标的），初始不显示，由 attachDcaChartHover 驱动
  const hlDots = [
    showTotal ? `<circle class="dca-hl" data-hl="${DCA_TOTAL_KEY}" r="3.8" fill="#22d3ee" stroke="#0b1520" stroke-width="1.4"/>` : '',
    ...curves.filter((c) => !hid[c.id]).map((c) => `<circle class="dca-hl" data-hl="${esc(c.id)}" r="3.2" fill="${c.color}" stroke="#0b1520" stroke-width="1.2"/>`)
  ].join('');
  // 供悬停交互读取的绘图数据（几何、值域、可见性）
  S.dcaChartData = { pts, curves, hid, showTotal, geom: { W, H, pl, pr, pt, pb, min, max } };
  return `<div class="dca-chart" data-dca-chart="1">
    <div class="dca-chart-meta">
      <span><b class="dca-gran">按天</b>总收益区间变化 <b class="${dcaTone(chg)}">${dcaSigned(chg)}</b>（${dcaPct(chgPct)}）· 纵轴为收益金额</span>
      <span class="dca-legend-inline"><i class="dca-sw" style="background:#8b9dff;height:0;border-top:1px dashed #8b9dff"></i>投入成本基准（盈亏 0）</span>
    </div>
    <svg viewBox="0 0 ${W} ${H}" class="dca-line" role="img" aria-label="账户与标的收益趋势（纵轴为收益金额）">
      <defs><linearGradient id="dcaFill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#22d3ee" stop-opacity=".26"/><stop offset="100%" stop-color="#22d3ee" stop-opacity="0"/>
      </linearGradient></defs>
      ${grid}
      ${totalArea ? `<path d="${totalArea}" fill="url(#dcaFill)"/>` : ''}
      ${zeroLine}
      ${curvePaths}
      ${showTotal ? `<path d="${totalLine}" fill="none" stroke="#22d3ee" stroke-width="2.1" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${X(pts.length - 1).toFixed(1)}" cy="${Y(lastV).toFixed(1)}" r="3.4" fill="#22d3ee"/>` : ''}
      ${hlDots}
      <line class="dca-cross" x1="${pl}" y1="${pt}" x2="${pl}" y2="${H - pb}" stroke="#7dd3fc" stroke-width="1" stroke-dasharray="4 3"/>
      ${xlabels}
    </svg>
    <div class="dca-tip" aria-hidden="true"></div>
    <div class="dca-chart-legend">${legend}</div>
    <div class="dca-chart-note">口径：纵轴为收益金额（盈亏 = 市值 + 已收分红 − 成本金额），零点虚线即投入成本基准线（盈亏 0），零轴以上为浮盈、以下为浮亏；横轴为交易日（MM-DD），${esc(pts[0].date)} 至 ${esc(pts[pts.length - 1].date)} 共 ${pts.length} 个交易日；每日数值取自记录表当日快照，某日未修改表格则沿用最近一次保存的前值${rep.carriedDays ? `（当前 ${rep.carriedDays} 天为前值延续）` : ''}，曲线不中断、不跳变；保存表格编辑即在当日写入快照（仅交易日写入，周末与节假日只更新表格不新增点），交易日末点与记录表盈亏合计一致；点击图例可单独显示/隐藏曲线${offCount ? `，已隐藏 ${offCount} 条` : ''}</div>
  </div>`;
}


// 折线图悬停交互：竖向参考线跟随光标、高亮当日各曲线数据点、光标旁浮层按当日日期列出总收益与各标的数值（降序）
// 移动端点击（pointerdown）同样唤出同一浮层，触摸抬起后延时自动收起
function attachDcaChartHover() {
  const wrap = document.querySelector('.dca-chart[data-dca-chart]');
  const data = S.dcaChartData;
  if (!wrap || !data || !data.pts || data.pts.length < 2) return;
  const svg = wrap.querySelector('svg.dca-line');
  const tip = wrap.querySelector('.dca-tip');
  const cross = wrap.querySelector('.dca-cross');
  if (!svg || !tip || !cross) return;
  const { W, H, pl, pr, pt, pb, min, max } = data.geom;
  const pts = data.pts;
  const step = (W - pl - pr) / Math.max(1, pts.length - 1);
  const dots = [...wrap.querySelectorAll('.dca-hl')];
  const dotMap = new Map(dots.map((d) => [d.getAttribute('data-hl'), d]));
  const X = (i) => pl + i * step;
  const Y = (v) => pt + (1 - (v - min) / ((max - min) || 1)) * (H - pt - pb);
  const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  let hideTimer = 0;
  const hide = () => {
    window.clearTimeout(hideTimer);
    hideTimer = 0;
    tip.classList.remove('on');
    cross.classList.remove('on');
    dots.forEach((d) => d.classList.remove('on'));
  };
  const showAt = (clientX, clientY) => {
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const vbX = ((clientX - rect.left) / rect.width) * W;
    let idx = Math.round((vbX - pl) / step);
    idx = Math.max(0, Math.min(pts.length - 1, idx));
    const x = X(idx);
    cross.setAttribute('x1', x.toFixed(1));
    cross.setAttribute('x2', x.toFixed(1));
    cross.classList.add('on');
    // 当天各曲线数值：均为收益金额（盈亏），总收益置顶逻辑由排序统一处理，标的按数值降序
    const rows = [];
    if (data.showTotal) rows.push({ name: '总收益', v: dcaNum(pts[idx].profit), color: '#22d3ee', on: true });
    data.curves.forEach((c) => rows.push({ name: c.name || c.id, v: dcaNum(c.vals[idx]), color: c.color, on: !data.hid[c.id] }));
    rows.sort((a, b) => (b.v || 0) - (a.v || 0));
    dots.forEach((d) => d.classList.remove('on'));
    data.curves.forEach((c) => {
      if (data.hid[c.id]) return;
      const dot = dotMap.get(String(c.id));
      if (!dot) return;
      dot.setAttribute('cx', x.toFixed(1));
      dot.setAttribute('cy', Y(dcaNum(c.vals[idx])).toFixed(1));
      dot.classList.add('on');
    });
    if (data.showTotal) {
      const dot = dotMap.get(DCA_TOTAL_KEY);
      if (dot) {
        dot.setAttribute('cx', x.toFixed(1));
        dot.setAttribute('cy', Y(dcaNum(pts[idx].profit)).toFixed(1));
        dot.classList.add('on');
      }
    }
    const date = String(pts[idx].date || '');
    const wd = WD[new Date(`${date}T00:00:00`).getDay()] || '';
    tip.innerHTML = `<div class="dca-tip-d">${esc(date)}<span>${wd}</span>${pts[idx].carried ? '<em>沿用前值</em>' : ''}</div>`
      + rows.map((r) => `<div class="dca-tip-row${r.on ? '' : ' off'}"><i style="background:${r.color}"></i><span class="n">${esc(r.name)}</span><span class="v">${dcaProfitText(r.v)}</span></div>`).join('');
    // 跟随光标：贴光标右侧，越界时翻转到左侧并夹在容器内
    const wrect = wrap.getBoundingClientRect();
    const px = clientX - wrect.left;
    const py = clientY - wrect.top;
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    let left = px + 16;
    if (left + tw > wrect.width - 6) left = px - tw - 16;
    left = Math.max(6, Math.min(left, Math.max(6, wrect.width - tw - 6)));
    let top = py - th / 2;
    top = Math.max(4, Math.min(top, Math.max(4, wrect.height - th - 4)));
    tip.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0)`;
    tip.classList.add('on');
  };
  svg.addEventListener('pointermove', (e) => { window.clearTimeout(hideTimer); showAt(e.clientX, e.clientY); });
  svg.addEventListener('pointerdown', (e) => { window.clearTimeout(hideTimer); showAt(e.clientX, e.clientY); });
  svg.addEventListener('pointerup', (e) => {
    if (e.pointerType === 'touch') { window.clearTimeout(hideTimer); hideTimer = window.setTimeout(hide, 2600); }
  });
  svg.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') hide(); });
  svg.addEventListener('pointercancel', hide);
}

// 折线图数据：固定按天（逐日）绘制，仅按日期升序去重，不再按周/月/年聚合成周期末值
function dcaDailyPoints(points) {
  if (!points || !points.length) return [];
  const seen = new Set();
  const out = [];
  points.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).forEach((p) => {
    if (!p || !p.date || seen.has(p.date)) return;
    seen.add(p.date);
    out.push(p);
  });
  return out;
}

function dcaContribTable(b) {
  const row = (arr, tone) => (arr || []).map((x) => `<tr>
      <td>${esc(x.name)}</td><td>${esc(x.category || '')}</td>
      <td class="num">${dcaMoney(x.from)}</td><td class="num">${dcaMoney(x.to)}</td>
      <td class="num ${tone}">${dcaSigned(x.change)}</td>
      <td class="num ${tone}">${dcaPct(x.from > 0 ? (x.change / x.from) * 100 : 0)}</td>
    </tr>`).join('');
  return `<div class="st-table-wrap">
    <table class="st-table dca-ctable">
      <thead><tr><th>标的</th><th>分类</th><th class="num">期初市值</th><th class="num">期末市值</th><th class="num">区间变化</th><th class="num">变化率</th></tr></thead>
      <tbody>
        <tr class="dca-sub"><td colspan="6">贡献前列</td></tr>${row(b.top, 'up') || '<tr><td colspan="6" class="empty">—</td></tr>'}
        <tr class="dca-sub"><td colspan="6">拖累前列</td></tr>${row(b.bottom, 'down') || '<tr><td colspan="6" class="empty">—</td></tr>'}
      </tbody>
    </table>
  </div>`;
}

/* ---------- 周期报告 ---------- */
function dcaReportView(d) {
  const rep = S.dcaReport && S.dcaReport.period === S.dcaPeriod ? S.dcaReport : null;
  if (!rep) {
    return `<section class="card"><div class="card-h"><div class="card-t">${esc((DCA_PERIODS.find((p) => p.k === S.dcaPeriod) || {}).t || '')}投资报告</div></div><div class="empty">正在生成投资报告…</div></section>`;
  }
  const buckets = rep.buckets || [];
  const latest = buckets[0];
  const lines = (rep.lines || []).map((t) => `<p>${esc(t)}</p>`).join('');
  const rows = buckets.map((b) => `<tr>
      <td>${esc(b.label)}</td>
      <td class="num">${dcaMoney(b.startTotal)}</td>
      <td class="num">${dcaMoney(b.endTotal)}</td>
      <td class="num ${dcaTone(b.change)}">${dcaSigned(b.change)}</td>
      <td class="num ${dcaTone(b.change)}">${dcaPct(b.changePct)}</td>
      <td class="dca-btop">${esc(((b.top || [])[0] || {}).name || '—')}</td>
      <td class="dca-bbot">${esc(((b.bottom || [])[0] || {}).name || '—')}</td>
    </tr>`).join('');
  const badge = latest ? `<span class="dca-badge">本期 ${dcaSigned(latest.change)}</span>` : '';
  return `<div class="dca-report">
    <section class="card">
      <div class="card-h">
        <div class="card-t">${esc(rep.periodLabel)}投资报告 ${badge}</div>
        <div class="card-s">${esc(rep.sourceLabel || '')} · 统计口径 ${esc(rep.unit || '')}${rep.source === 'estimate' ? ' · 估算' : ''}</div>
      </div>
      <div class="dca-report-body">${lines || '<div class="empty">暂无报告内容</div>'}</div>
    </section>
    <section class="card">
      <div class="card-h"><div class="card-t">${esc(rep.periodLabel)}明细</div><div class="card-s">最近 ${buckets.length} 个周期，贡献/拖累取该周期变化最大的标的</div></div>
      <div class="st-table-wrap">
        <table class="st-table dca-ctable">
          <thead><tr><th>周期</th><th class="num">期初市值</th><th class="num">期末市值</th><th class="num">区间变化</th><th class="num">变化率</th><th>最大贡献</th><th>最大拖累</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="7" class="empty">暂无数据</td></tr>'}</tbody>
        </table>
      </div>
    </section>
  </div>`;
}

/* ---------- 交互 ---------- */
async function dcaPatch(id, patch) {
  try {
    const r = await dcaReq(`/api/dca/items/${encodeURIComponent(id)}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch)
    });
    S.dca = r.data;
    render();
    toast('已保存');
  } catch (err) {
    toast(err.message);
  }
}

async function dcaAddItem() {
  const dr = S.dcaDraft || {};
  if (!String(dr.name || '').trim()) { toast('请先填写标的名称'); return; }
  try {
    const r = await dcaReq('/api/dca/items', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(dr)
    });
    S.dca = r.data;
    S.dcaDraft = null;
    render();
    toast('已新增标的');
  } catch (err) {
    toast(err.message);
  }
}

async function dcaDeleteItem(id) {
  const it = ((S.dca && S.dca.items) || []).find((x) => x.id === id);
  const name = it ? it.name : '该标的';
  if (!window.confirm(`确认删除「${name}」这条定投记录？此操作只影响本表，不影响其他模块数据。`)) return;
  try {
    const r = await dcaReq(`/api/dca/items/${encodeURIComponent(id)}`, { method: 'DELETE' });
    S.dca = r.data;
    render();
    toast('已删除');
  } catch (err) {
    toast(err.message);
  }
}

async function dcaRefreshPrices() {
  try {
    toast('正在刷新行情…');
    const r = await dcaReq('/api/dca/refresh', { method: 'POST' });
    S.dca = r.data || S.dca;
    S.dcaReport = null;
    S.dcaReportTried = {};
    render();
    const bad = (r.failed || []).length;
    toast(r.error ? `刷新失败：${r.error}` : `已刷新 ${r.updated || 0} 个标的现价${bad ? `，${bad} 个未取到行情` : ''}`);
  } catch (err) {
    toast(err.message);
  }
}

document.addEventListener('click', (e) => {
  const tab = e.target.closest('[data-dca-tab]');
  if (tab) {
    S.dcaTab = tab.dataset.dcaTab;
    render();
    if (S.dcaTab !== 'book') dcaEnsureReport();
    return;
  }
  const per = e.target.closest('[data-dca-period]');
  if (per) {
    S.dcaPeriod = per.dataset.dcaPeriod;
    S.dcaReport = null;
    render();
    dcaEnsureReport();
    return;
  }
  const pie = e.target.closest('[data-dca-pie]');
  if (pie) { S.dcaPieMode = pie.dataset.dcaPie; render(); return; }
  const lg = e.target.closest('[data-dca-line]');
  if (lg) {
    if (!S.dcaLineHidden || typeof S.dcaLineHidden !== 'object') S.dcaLineHidden = {};
    const key = lg.dataset.dcaLine;
    if (S.dcaLineHidden[key]) delete S.dcaLineHidden[key];
    else S.dcaLineHidden[key] = 1;
    render();
    return;
  }
  if (e.target.closest('[data-dca-refresh]')) { dcaRefreshPrices(); return; }
  if (e.target.closest('[data-dca-add]')) { dcaAddItem(); return; }
  const del = e.target.closest('[data-dca-del]');
  if (del) { dcaDeleteItem(del.dataset.dcaDel); }
});

document.addEventListener('input', (e) => {
  const d = e.target.closest('[data-dca-draft]');
  if (!d) return;
  if (!S.dcaDraft) S.dcaDraft = {};
  S.dcaDraft[d.dataset.dcaDraft] = d.value;
});

// 四则运算求值：支持 + - * / ( ) 与小数，不使用 eval；非法表达式抛出可读错误
function dcaEvalArith(src) {
  const s = String(src == null ? '' : src).replace(/\s+/g, '');
  if (!s) throw new Error('表达式为空');
  if (!/^[0-9+\-*/().]+$/.test(s)) throw new Error('仅支持数字与 + - * / ( )');
  let i = 0;
  const peek = () => s[i];
  function number() {
    if (peek() === '(') {
      i++;
      const v = expr();
      if (s[i] !== ')') throw new Error('括号不匹配');
      i++;
      return v;
    }
    if (peek() === '-' || peek() === '+') {
      const sign = s[i++] === '-' ? -1 : 1;
      return sign * number();
    }
    const st = i;
    while (i < s.length && /[0-9.]/.test(s[i])) i++;
    if (st === i) throw new Error(`第 ${i + 1} 位无法识别`);
    const v = Number(s.slice(st, i));
    if (!Number.isFinite(v)) throw new Error('数字格式有误');
    return v;
  }
  function term() {
    let v = number();
    while (peek() === '*' || peek() === '/') {
      const op = s[i++];
      const b = number();
      if (op === '/') {
        if (b === 0) throw new Error('除数不能为 0');
        v /= b;
      } else v *= b;
    }
    return v;
  }
  function expr() {
    let v = term();
    while (peek() === '+' || peek() === '-') {
      const op = s[i++];
      const b = term();
      v = op === '+' ? v + b : v - b;
    }
    return v;
  }
  const out = expr();
  if (i !== s.length) throw new Error(`第 ${i + 1} 位多出字符「${s[i]}」`);
  if (!Number.isFinite(out)) throw new Error('计算结果无效');
  return Math.round(out * 100) / 100;
}

// 单元格输入解析：+N 相对增量、-N 相对减量、=表达式、普通数字；base 为单元格当前显示值
function dcaResolveCell(raw, base) {
  const s = String(raw == null ? '' : raw)
    .trim()
    .replace(/[，,\s]/g, '')
    .replace(/＋/g, '+')
    .replace(/[－—]/g, '-')
    .replace(/[＊×]/g, '*')
    .replace(/[／÷]/g, '/');
  if (!s) return 0;
  if (s[0] === '=') return dcaEvalArith(s.slice(1));
  if (s[0] === '+' || s[0] === '-') {
    const v = dcaEvalArith(s.slice(1));
    return Math.round((dcaNum(base) + (s[0] === '-' ? -v : v)) * 100) / 100;
  }
  return dcaEvalArith(s);
}

document.addEventListener('change', (e) => {
  const f = e.target.closest('[data-dca-field]');
  if (!f) return;
  const raw = String(f.value == null ? '' : f.value).trim();
  const was = String(f.dataset.dcaWas || '');
  const field = f.dataset.dcaField;
  const isFx = raw[0] === '=' || raw[0] === '+' || raw[0] === '-' || raw[0] === '＋' || raw[0] === '－';
  if (!DCA_NUM_FIELDS.includes(field)) {
    if (raw === was) return;
    dcaPatch(f.dataset.dcaId, { [field]: raw });
    return;
  }
  let val;
  try {
    val = dcaResolveCell(raw, was);
  } catch (err) {
    // 非法表达式：还原单元格且不落库
    f.value = was;
    toast(`公式有误：${err.message}`);
    return;
  }
  if (!isFx && raw === was) return; // 派生值未改动时不落库，避免把自动计算固化成手动值
  if (Number(val) === Number(was === '' ? 0 : was)) {
    f.value = isFx ? String(val) : was;
    return;
  }
  dcaPatch(f.dataset.dcaId, { [field]: val });
});

/* ================= 启动（放在文件末尾：确保所有 const/let 已初始化，避免渲染时命中暂时性死区） ================= */
renderNav();
initIcons();
render();
loadPulse();
setInterval(loadPulse, 10000);
loadAll();
