// 知识产权 / 专利：政府项目申报第三方代理的「独立」资产管理板块。
// 交互沿用「项目进度」已验证的模式：类型 chips + 阶段 tab(带数量徽章) + 搜索 三重叠加过滤；
// 卡片含官文清单 checkbox（勾完末项弹推进确认）、推进/回退、编辑、删除二次确认；另含汇总视图。
import { api } from '../api.js';
import { esc, openModal, icon, confirmDialog } from './util.js';

// 知识产权类型 → 配色。
const TYPES = {
  invention: { label: '发明专利', color: '#6366f1' },
  utility: { label: '实用新型', color: '#8b5cf6' },
  design: { label: '外观设计', color: '#22d3ee' },
  softcopyright: { label: '软件著作权', color: '#34d399' },
  trademark: { label: '商标', color: '#f59e0b' },
};
const TYPE_LIST = Object.entries(TYPES).map(([k, v]) => ({ value: k, label: v.label, color: v.color }));

// 阶段（统一生命周期，覆盖各类知识产权主线）
const STAGE_KEYS = ['proposal', 'drafting', 'filing', 'examination', 'authorized', 'maintenance'];
const STAGE_LABEL = {
  proposal: '提案查新', drafting: '撰写交底', filing: '提交申请',
  examination: '审查阶段', authorized: '授权下证', maintenance: '年费维护',
};
const STAGE_TAB_LABEL = STAGE_LABEL; // 阶段 tab 使用统一标签

// 结案状态（非主线分支）：驳回 / 撤回 / 失效(年费断缴)
const OUTCOME = {
  '': { label: '正常', color: '#8b94a7' },
  rejected: { label: '已驳回', color: '#f87171' },
  abandoned: { label: '已撤回', color: '#fbbf24' },
  expired: { label: '已失效', color: '#fb923c' },
};
const OUTCOME_LIST = [{ value: '', label: '正常(进行中)' }, { value: 'rejected', label: '已驳回' }, { value: 'abandoned', label: '已撤回' }, { value: 'expired', label: '已失效/断缴' }];

const typeOf = (k) => TYPES[k] || TYPES.invention;
const nextStageKey = (key) => { const i = STAGE_KEYS.indexOf(key); return i >= 0 && i < STAGE_KEYS.length - 1 ? STAGE_KEYS[i + 1] : null; };
const prevStageKey = (key) => { const i = STAGE_KEYS.indexOf(key); return i > 0 ? STAGE_KEYS[i - 1] : null; };

// 官文 / 手续清单：[{name, done}] <-> [ ]/[x] 文本
function parseDocList(text) {
  return String(text || '').split('\n').map(s => s.trim()).filter(Boolean).map(line => {
    const m = line.match(/^\[([ xX])\]\s*(.+)$/);
    if (m) return { name: m[2].trim(), done: m[1].toLowerCase() === 'x' };
    return { name: line, done: false };
  });
}
function docsToText(list) { return (list || []).map(m => (m.done ? '[x] ' : '[ ] ') + m.name).join('\n'); }
function docsDone(list) { const l = list || []; if (!l.length) return null; return l.filter(m => m.done).length + '/' + l.length; }
function docsAllDone(list) { const l = list || []; return l.length > 0 && l.every(m => m.done); }

// 截止日辅助
function daysUntil(dateStr) {
  if (!dateStr) return null;
  const d = new Date(dateStr + 'T00:00:00');
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return Math.round((d - today) / 86400000);
}
function dueChip(it) {
  if (!it.due) return '';
  const n = daysUntil(it.due);
  const prog = Number(it.progress) || 0;
  const overdue = n < 0 && prog < 100;
  const soon = n >= 0 && n <= 7;
  let cls = 'due-chip'; let text = '';
  if (overdue) { cls += ' due-overdue'; text = '官限逾期 ' + Math.abs(n) + ' 天'; }
  else if (n === 0) { cls += ' due-soon'; text = '官限今天截止'; }
  else if (soon) { cls += ' due-soon'; text = '官限 ' + n + ' 天后'; }
  else { text = '官限 ' + n + ' 天后'; }
  return '<span class="' + cls + '" title="官方期限 / 答复期限">' + icon('clock', 'btn-ico') + esc(text) + '</span>';
}
function annuityChip(it) {
  if (!it.annuityDue) return '';
  const n = daysUntil(it.annuityDue);
  const overdue = n < 0;
  const soon = n >= 0 && n <= 30;
  let cls = 'due-chip'; let text = '';
  if (overdue) { cls += ' due-overdue'; text = '年费逾期 ' + Math.abs(n) + ' 天'; }
  else if (n === 0) { cls += ' due-soon'; text = '年费今天截止'; }
  else if (soon) { cls += ' due-soon'; text = '年费 ' + n + ' 天后'; }
  else { text = '年费 ' + n + ' 天后'; }
  return '<span class="' + cls + '" title="年费缴纳截止">' + icon('clock', 'btn-ico') + esc(text) + '</span>';
}

let filterType = '';     // '' = 全部
let filterStage = '';    // '' = 全部
let searchTerm = '';
let viewMode = 'list';   // 'list' | 'summary'

function outcomeBadge(it) {
  if (!it.outcome) return '';
  const o = OUTCOME[it.outcome] || OUTCOME[''];
  return '<span class="badge outcome-badge" style="color:' + o.color + ';background:' + o.color + '22">' + esc(o.label) + '</span>';
}

function cardHtml(it) {
  const t = typeOf(it.type);
  const prog = Number(it.progress) || 0;
  const docs = docsDone(it.documents);
  const closed = !!it.outcome;
  const canAdvance = !closed && docsAllDone(it.documents) && nextStageKey(it.stage) != null && prog < 100;
  const canRollback = !closed && prevStageKey(it.stage) != null;
  return `<div class="task ip-card" style="--cat:${t.color}">
    <div class="card-head">
      <span class="cat-dot" style="background:${t.color}"></span>
      <div class="card-client">${esc(it.client || it.name || '未命名')}</div>
      ${dueChip(it)}${annuityChip(it)}
    </div>
    <div class="card-sub">${esc(t.label)} · 申请号 ${esc(it.applicationNo || '—')}</div>
    <div class="badge stage-badge clickable" data-jump-stage="${it.stage}" style="color:${t.color};background:${t.color}22" title="点击只看「${esc(STAGE_LABEL[it.stage])}」阶段">
      ${icon('flag', 'btn-ico')} ${esc(STAGE_LABEL[it.stage] || it.stage)}
    </div>
    ${outcomeBadge(it)}
    <div class="progress-bar"><span style="width:${prog}%;background:${t.color}"></span></div>
    <div class="card-meta">
      <span>${icon('user', 'btn-ico')} ${esc(it.owner || '—')}</span>
      <span>${icon('calendar', 'btn-ico')} 申请日 ${esc(it.filingDate || '—')}</span>
      ${it.applicant ? `<span>${icon('building', 'btn-ico')} ${esc(it.applicant)}</span>` : ''}
    </div>
    ${it.documents && it.documents.length ? `
      <div class="mat-block">
        <div class="mat-head">官文 / 手续清单 <span class="mat-count" data-matcount="${it.id}">${esc(docs)}</span></div>
        <div class="mat-list">
          ${it.documents.map((m, i) => `
            <label class="mat-item">
              <input type="checkbox" data-doc="${it.id}" data-idx="${i}" ${m.done ? 'checked' : ''} ${closed ? 'disabled' : ''}/>
              <span class="${m.done ? 'done' : ''}">${esc(m.name)}</span>
            </label>`).join('')}
        </div>
      </div>` : ''}
    ${it.note ? `<div class="card-note">${esc(it.note)}</div>` : ''}
    <div class="task-actions stage-actions">
      ${canAdvance ? `<button class="btn primary sm" data-advance="${it.id}">${icon('arrowRight', 'btn-ico')}推进下一阶段</button>` : ''}
      ${canRollback ? `<button class="btn ghost sm" data-rollback="${it.id}">${icon('arrowLeft', 'btn-ico')}回退上一阶段</button>` : ''}
      ${closed ? `<span class="closed-tip">${icon('info', 'btn-ico')}已结案（${esc((OUTCOME[it.outcome] || {}).label || '结案')}），不可推进/回退</span>` : ''}
    </div>
    <div class="task-actions">
      <button class="btn ghost sm" data-edit="${it.id}">${icon('edit', 'btn-ico')}编辑</button>
      <button class="btn danger sm" data-del="${it.id}">${icon('trash', 'btn-ico')}删除</button>
    </div>
  </div>`;
}

function openIpModal(it, view, actions, ctx) {
  const isEdit = !!it;
  openModal({
    title: isEdit ? '编辑知识产权' : '新建知识产权',
    submitText: isEdit ? '保存' : '创建',
    fields: [
      { name: 'client', label: '客户企业', placeholder: '如：深圳市XX科技有限公司', value: it ? it.client : '' },
      { name: 'type', label: '类型', type: 'select', options: TYPE_LIST, value: it ? it.type : (filterType || 'invention') },
      { name: 'name', label: '名称（专利/软著/商标名）', placeholder: '如：一种边缘计算低功耗推理方法', value: it ? it.name : '' },
      { name: 'applicationNo', label: '申请号 / 注册号', placeholder: '如：202610123456.7', value: it ? it.applicationNo : '' },
      { name: 'stage', label: '当前阶段', type: 'select', options: STAGE_KEYS.map(k => ({ value: k, label: STAGE_LABEL[k] })), value: it ? it.stage : 'proposal' },
      { name: 'outcome', label: '结案状态', type: 'select', options: OUTCOME_LIST, value: it ? (it.outcome || '') : '' },
      { name: 'applicant', label: '申请人', value: it ? it.applicant : '' },
      { name: 'inventor', label: '发明人 / 作者', value: it ? it.inventor : '' },
      { name: 'owner', label: '代理 / 对接人', value: it ? it.owner : '' },
      { name: 'filingDate', label: '申请日', type: 'date', value: it ? it.filingDate : '' },
      { name: 'due', label: '官方期限 / 答复期限', type: 'date', value: it ? it.due : '' },
      { name: 'annuityDue', label: '年费缴纳截止', type: 'date', value: it ? it.annuityDue : '' },
      { name: 'progress', label: '整体进度 (%)', type: 'number', value: it ? it.progress : 0 },
      { name: 'documents', label: '官文 / 手续清单（每行一项，行首 [x] 表示已完成）', type: 'textarea', rows: 5, value: it ? docsToText(it.documents) : '' },
      { name: 'note', label: '备注', type: 'textarea', rows: 2, value: it ? it.note : '' },
    ],
    onSubmit: async (v) => {
      const payload = {
        client: v.client, type: v.type, name: v.name, applicationNo: v.applicationNo,
        stage: v.stage, outcome: v.outcome || '', applicant: v.applicant, inventor: v.inventor,
        owner: v.owner, filingDate: v.filingDate, due: v.due, annuityDue: v.annuityDue,
        progress: Number(v.progress) || 0, documents: parseDocList(v.documents), note: v.note,
      };
      if (isEdit) await api('/ip/' + it.id, { method: 'PUT', body: payload });
      else await api('/ip', { method: 'POST', body: payload });
      render(view, actions, ctx);
    },
  });
}

function advanceStage(it, view, actions, ctx) {
  const next = nextStageKey(it.stage);
  if (!next) return;
  const nextLabel = STAGE_LABEL[next];
  const total = (it.documents || []).length;
  confirmDialog({
    title: '推进到下一阶段？',
    message: '「' + (it.name || it.client) + '」将进入「' + nextLabel + '」阶段。\n· 当前进度归零（0%）\n· 官文清单保留 ' + total + ' 项，但全部重置为未完成（请按新阶段手续逐项核对）。',
    okText: '确定推进',
    onOk: async () => {
      const resetDocs = (it.documents || []).map(m => ({ name: m.name, done: false }));
      await api('/ip/' + it.id, { method: 'PUT', body: { stage: next, progress: 0, documents: resetDocs } });
      render(view, actions, ctx);
    },
  });
}

function rollbackStage(it, view, actions, ctx) {
  const prev = prevStageKey(it.stage);
  if (!prev) return;
  const prevLabel = STAGE_LABEL[prev];
  confirmDialog({
    title: '回退到上一阶段？',
    message: '「' + (it.name || it.client) + '」将回到「' + prevLabel + '」阶段。\n· 当前进度归零（0%）\n· 官文清单全部重置为未完成。',
    okText: '确定回退',
    onOk: async () => {
      const resetDocs = (it.documents || []).map(m => ({ name: m.name, done: false }));
      await api('/ip/' + it.id, { method: 'PUT', body: { stage: prev, progress: 0, documents: resetDocs } });
      render(view, actions, ctx);
    },
  });
}

function confirmDelete(id, view, actions, ctx, items) {
  const it = items.find(x => String(x.id) === id);
  const name = it ? (it.name || it.client) : '';
  confirmDialog({
    title: '删除该知识产权？',
    message: '「' + name + '」将被永久删除，无法恢复。',
    okText: '删除',
    danger: true,
    onOk: async () => {
      await api('/ip/' + id, { method: 'DELETE' });
      render(view, actions, ctx);
    },
  });
}

// ---------- 汇总 ----------
function computeSummary(allItems) {
  const total = allItems.length;
  const active = allItems.filter(it => !it.outcome && Number(it.progress) < 100).length;
  const closed = allItems.filter(it => !!it.outcome).length;
  const overdueDue = allItems.filter(it => { const n = daysUntil(it.due); return n != null && n < 0 && !it.outcome && Number(it.progress) < 100; });
  const annuitySoon = allItems.filter(it => {
    const n = daysUntil(it.annuityDue);
    return n != null && (n < 0 || n <= 30);
  });
  const stageCounts = STAGE_KEYS.map(s => ({ key: s, label: STAGE_LABEL[s], count: allItems.filter(it => (filterType ? it.type === filterType : true) && it.stage === s.key).length }));
  const typeCounts = TYPE_LIST.map(c => ({ key: c.value, label: c.label, color: c.color, count: allItems.filter(it => it.type === c.value).length }));
  const ownerMap = new Map();
  allItems.forEach(it => {
    const o = it.owner || '未分配';
    const cur = ownerMap.get(o) || { name: o, total: 0, overdue: 0, active: 0 };
    cur.total++;
    if (!it.outcome && Number(it.progress) < 100) cur.active++;
    const n = daysUntil(it.due);
    if (n != null && n < 0 && !it.outcome && Number(it.progress) < 100) cur.overdue++;
    ownerMap.set(o, cur);
  });
  const pendingExam = allItems.filter(it => it.stage === 'examination' && !it.outcome && it.due && Number(it.progress) < 100)
    .sort((a, b) => daysUntil(a.due) - daysUntil(b.due)).slice(0, 6);
  const upcomingDue = allItems.filter(it => it.due && !it.outcome && Number(it.progress) < 100)
    .sort((a, b) => daysUntil(a.due) - daysUntil(b.due)).slice(0, 6);
  return { total, active, closed, overdueDue, annuitySoon, stageCounts, typeCounts, ownerMap, pendingExam, upcomingDue };
}

function focusItemHtml(it, kind, extra) {
  const t = typeOf(it.type);
  const n = daysUntil(kind === 'annuity' ? it.annuityDue : it.due);
  let badge = '';
  if (kind === 'overdue') badge = `<span class="badge focus-badge" style="background:#ef444422;color:#f87171">官限逾期 ${Math.abs(n)} 天</span>`;
  else if (kind === 'annuity') badge = n < 0 ? `<span class="badge focus-badge" style="background:#ef444422;color:#f87171">年费逾期 ${Math.abs(n)} 天</span>` : `<span class="badge focus-badge" style="background:#f59e0b22;color:#fbbf24">年费 ${n} 天后</span>`;
  else if (kind === 'exam') badge = `<span class="badge focus-badge" style="background:#6366f122;color:#818cf8">${n == null ? '待答复' : (n === 0 ? '今天' : n + ' 天后')}</span>`;
  else if (kind === 'due') badge = it.due ? `<span class="badge focus-badge" style="background:#22d3ee22;color:#22d3ee">${esc(it.due)}</span>` : '';
  return `<li class="focus-item" data-edit="${it.id}">
    <span class="cat-dot" style="background:${t.color}"></span>
    <div class="focus-main">
      <div class="focus-title">${esc(it.name || it.client || '未命名')}</div>
      <div class="focus-sub">${esc(t.label)} · ${esc(STAGE_LABEL[it.stage] || it.stage)} · ${esc(it.client || '—')}</div>
    </div>
    ${badge}
  </li>`;
}

function renderList(view, actions, ctx, allItems) {
  const filtered = allItems.filter(it => {
    if (filterType && it.type !== filterType) return false;
    if (filterStage && it.stage !== filterStage) return false;
    if (searchTerm) {
      const q = searchTerm.toLowerCase();
      if (!(it.client || '').toLowerCase().includes(q) && !(it.name || '').toLowerCase().includes(q) && !(it.applicationNo || '').toLowerCase().includes(q)) return false;
    }
    return true;
  });
  filtered.sort((a, b) => {
    const da = a.due ? new Date(a.due).getTime() : Infinity;
    const db = b.due ? new Date(b.due).getTime() : Infinity;
    return da - db;
  });
  const inType = filterType ? allItems.filter(it => it.type === filterType) : allItems;
  const stageCount = {}; STAGE_KEYS.forEach(k => stageCount[k] = 0);
  inType.forEach(it => { stageCount[it.stage] = (stageCount[it.stage] || 0) + 1; });
  const allCount = inType.length;

  view.innerHTML = `
    <div class="proj-toolbar">
      <div class="chips">
        <button class="chip ${!filterType ? 'active' : ''}" data-type="">全部</button>
        ${TYPE_LIST.map(c => `<button class="chip ${filterType === c.value ? 'active' : ''}" data-type="${c.value}">${esc(c.label)}</button>`).join('')}
      </div>
      <div class="search-box">
        ${icon('search', 'btn-ico')}
        <input id="ip-search" type="text" placeholder="搜索客户 / 名称 / 申请号" value="${esc(searchTerm)}"/>
      </div>
      <div class="proj-stat">
        <span class="tag">共 ${filtered.length} 项</span>
        ${filterType ? `<span class="tag" style="color:${TYPES[filterType].color}">${esc(TYPES[filterType].label)}</span>` : ''}
        ${filterStage ? `<span class="tag" style="color:#818cf8">${esc(STAGE_LABEL[filterStage])}</span>` : ''}
      </div>
    </div>
    <div class="stage-tabs" role="tablist">
      <button class="stage-tab ${!filterStage ? 'active' : ''}" data-stage="" role="tab">
        <span class="stage-tab-icon">${icon('layoutGrid', 'btn-ico')}</span>
        <span class="stage-tab-label">全部阶段</span>
        <span class="stage-tab-count">${allCount}</span>
      </button>
      ${STAGE_KEYS.map(k => `
        <button class="stage-tab ${filterStage === k ? 'active' : ''} ${stageCount[k] === 0 ? 'is-zero' : ''}" data-stage="${k}" role="tab" title="只看「${esc(STAGE_LABEL[k])}」阶段">
          <span class="stage-tab-icon">${icon('flag', 'btn-ico')}</span>
          <span class="stage-tab-label">${esc(STAGE_LABEL[k])}</span>
          <span class="stage-tab-count">${stageCount[k]}</span>
        </button>`).join('')}
    </div>
    ${filtered.length ? `
      <div class="proj-grid">
        ${filtered.map(cardHtml).join('')}
      </div>
    ` : `
      <div class="empty-state">
        <div class="empty-ico">${icon('ip')}</div>
        <div class="empty-title">${filterType || filterStage ? '没有符合条件的知识产权' : '还没有任何知识产权资产'}</div>
        <div class="empty-sub">${filterType || filterStage ? '调整筛选条件，或' : ''}点击右上角「新建知识产权」开始</div>
      </div>
    `}`;
  bindListEvents(view, actions, ctx, allItems);
}

function renderSummaryView(view, actions, ctx, allItems, sum) {
  const maxStage = Math.max(1, ...sum.stageCounts.map(s => s.count));
  const maxType = Math.max(1, ...sum.typeCounts.map(c => c.count));
  const owners = Array.from(sum.ownerMap.values()).sort((a, b) => b.active - a.active);

  view.innerHTML = `
    <div class="sum-grid">
      <div class="sum-col">
        <div class="stat-row">
          <div class="stat-card">
            <div class="stat-icon" style="background:#6366f122;color:#818cf8">${icon('ip', 'stat-ico')}</div>
            <div><div class="stat-num">${sum.total}</div><div class="stat-lbl">知识产权总数</div></div>
          </div>
          <div class="stat-card">
            <div class="stat-icon" style="background:#22d3ee22;color:#22d3ee">${icon('clock', 'stat-ico')}</div>
            <div><div class="stat-num">${sum.active}</div><div class="stat-lbl">进行中</div></div>
          </div>
          <div class="stat-card ${sum.overdueDue.length ? 'stat-warn' : ''}">
            <div class="stat-icon" style="background:#ef444422;color:#f87171">${icon('alertTriangle', 'stat-ico')}</div>
            <div><div class="stat-num">${sum.overdueDue.length}</div><div class="stat-lbl">官限逾期</div></div>
          </div>
          <div class="stat-card ${sum.annuitySoon.length ? 'stat-warn' : ''}">
            <div class="stat-icon" style="background:#f59e0b22;color:#fbbf24">${icon('clock', 'stat-ico')}</div>
            <div><div class="stat-num">${sum.annuitySoon.length}</div><div class="stat-lbl">年费临期/逾期</div></div>
          </div>
          <div class="stat-card">
            <div class="stat-icon" style="background:#64748b22;color:#94a3b8">${icon('checkCircle', 'stat-ico')}</div>
            <div><div class="stat-num">${sum.closed}</div><div class="stat-lbl">已结案</div></div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-title">阶段分布${filterType ? ' · ' + esc(typeOf(filterType).label) : ''}</div>
          <div class="bar-rows">
            ${sum.stageCounts.map(s => `
              <div class="bar-row">
                <div class="bar-label">${esc(s.label)}</div>
                <div class="bar-track"><div class="bar-fill" style="width:${(s.count / maxStage * 100).toFixed(1)}%"></div></div>
                <div class="bar-num">${s.count}</div>
              </div>`).join('')}
          </div>
        </div>

        <div class="panel">
          <div class="panel-title">类型分布</div>
          <div class="bar-rows">
            ${sum.typeCounts.map(c => `
              <div class="bar-row">
                <div class="bar-label"><span class="cat-dot" style="background:${c.color}"></span>${esc(c.label)}</div>
                <div class="bar-track"><div class="bar-fill" style="width:${(c.count / maxType * 100).toFixed(1)}%;background:${c.color}"></div></div>
                <div class="bar-num">${c.count}</div>
              </div>`).join('')}
          </div>
        </div>

        <div class="panel">
          <div class="panel-title">代理 / 对接人负载</div>
          <div class="owner-grid">
            ${owners.length ? owners.map(o => `
              <div class="owner-card ${o.overdue ? 'owner-warn' : ''}">
                <div class="owner-name">${icon('user', 'btn-ico')} ${esc(o.name)}</div>
                <div class="owner-stats">
                  <span class="tag">在办 ${o.active}</span>
                  <span class="tag">总计 ${o.total}</span>
                  ${o.overdue ? `<span class="tag tag-red">官限逾期 ${o.overdue}</span>` : ''}
                </div>
              </div>`).join('') : '<div class="muted" style="padding:8px 0;font-size:12px">暂无数据</div>'}
          </div>
        </div>
      </div>

      <div class="sum-col">
        <div class="panel focus-panel ${sum.overdueDue.length ? 'focus-warn' : ''}">
          <div class="panel-title">${icon('alertTriangle', 'btn-ico')} 官限已逾期 <span class="panel-count">${sum.overdueDue.length}</span></div>
          ${sum.overdueDue.length ? `<ul class="focus-list">${sum.overdueDue.map(it => focusItemHtml(it, 'overdue')).join('')}</ul>` : '<div class="muted" style="font-size:12px;padding:6px 0">无官限逾期 ✓</div>'}
        </div>

        <div class="panel focus-panel ${sum.annuitySoon.length ? 'focus-warn' : ''}">
          <div class="panel-title">${icon('clock', 'btn-ico')} 年费临期/逾期 <span class="panel-count">${sum.annuitySoon.length}</span></div>
          ${sum.annuitySoon.length ? `<ul class="focus-list">${sum.annuitySoon.map(it => focusItemHtml(it, 'annuity')).join('')}</ul>` : '<div class="muted" style="font-size:12px;padding:6px 0">无</div>'}
        </div>

        <div class="panel">
          <div class="panel-title">${icon('fileText', 'btn-ico')} 待答复审查意见 <span class="panel-count">${sum.pendingExam.length}</span></div>
          ${sum.pendingExam.length ? `<ul class="focus-list">${sum.pendingExam.map(it => focusItemHtml(it, 'exam')).join('')}</ul>` : '<div class="muted" style="font-size:12px;padding:6px 0">无在审待答复 ✓</div>'}
        </div>

        <div class="panel">
          <div class="panel-title">${icon('calendar', 'btn-ico')} 近期官限 Top 6</div>
          ${sum.upcomingDue.length ? `<ul class="focus-list">${sum.upcomingDue.map(it => focusItemHtml(it, 'due')).join('')}</ul>` : '<div class="muted" style="font-size:12px;padding:6px 0">无</div>'}
        </div>
      </div>
    </div>`;
  bindSummaryEvents(view, actions, ctx, allItems);
}

function bindListEvents(view, actions, ctx, allItems) {
  view.querySelectorAll('.chip').forEach(ch => { ch.onclick = () => { filterType = ch.dataset.type; render(view, actions, ctx); }; });
  view.querySelectorAll('.stage-tab').forEach(t => { t.onclick = () => { filterStage = t.dataset.stage; render(view, actions, ctx); }; });
  const search = view.querySelector('#ip-search');
  if (search) search.oninput = (e) => { searchTerm = e.target.value; render(view, actions, ctx); };
  view.querySelectorAll('[data-edit]').forEach(b => { b.onclick = () => { const it = allItems.find(x => String(x.id) === b.dataset.edit); openIpModal(it, view, actions, ctx); }; });
  view.querySelectorAll('[data-del]').forEach(b => { b.onclick = () => confirmDelete(b.dataset.del, view, actions, ctx, allItems); });
  view.querySelectorAll('[data-advance]').forEach(b => { b.onclick = () => { const it = allItems.find(x => String(x.id) === b.dataset.advance); advanceStage(it, view, actions, ctx); }; });
  view.querySelectorAll('[data-rollback]').forEach(b => { b.onclick = () => { const it = allItems.find(x => String(x.id) === b.dataset.rollback); rollbackStage(it, view, actions, ctx); }; });
  view.querySelectorAll('[data-doc]').forEach(cb => {
    cb.onchange = async () => {
      const id = cb.dataset.doc, idx = Number(cb.dataset.idx);
      const it = allItems.find(x => String(x.id) === id); if (!it || it.outcome) return;
      const before = docsAllDone(it.documents);
      it.documents = it.documents || [];
      it.documents[idx] = Object.assign({}, it.documents[idx], { done: cb.checked });
      const after = docsAllDone(it.documents);
      const span = cb.parentElement.querySelector('span');
      if (span) span.classList.toggle('done', cb.checked);
      const adv = view.querySelector('[data-advance="' + id + '"]');
      if (adv) { const canAdv = docsAllDone(it.documents) && nextStageKey(it.stage) != null && Number(it.progress) < 100; adv.style.display = canAdv ? '' : 'none'; }
      try { await api('/ip/' + id, { method: 'PUT', body: { documents: it.documents } }); } catch (e) {}
      const counter = view.querySelector('[data-matcount="' + id + '"]');
      if (counter) counter.textContent = docsDone(it.documents);
      if (!before && after && nextStageKey(it.stage) && Number(it.progress) < 100) advanceStage(it, view, actions, ctx);
    };
  });
  view.querySelectorAll('[data-jump-stage]').forEach(el => { el.onclick = (e) => { e.stopPropagation(); filterStage = el.dataset.jumpStage; render(view, actions, ctx); }; });
}

function bindSummaryEvents(view, actions, ctx, items) {
  view.querySelectorAll('.focus-item[data-edit]').forEach(li => { li.onclick = () => { const it = items.find(x => String(x.id) === li.dataset.edit); openIpModal(it, view, actions, ctx); }; });
}

export async function render(view, actions, ctx) {
  const data = await api('/ip');
  const allItems = data.items || [];

  actions.innerHTML = '';
  const tabGroup = document.createElement('div');
  tabGroup.className = 'view-tabs';
  tabGroup.innerHTML = `
    <button class="view-tab ${viewMode === 'list' ? 'active' : ''}" data-vm="list">${icon('layoutGrid', 'btn-ico')}资产</button>
    <button class="view-tab ${viewMode === 'summary' ? 'active' : ''}" data-vm="summary">${icon('barChart', 'btn-ico')}汇总</button>`;
  actions.appendChild(tabGroup);
  const newBtn = document.createElement('button');
  newBtn.className = 'btn';
  newBtn.innerHTML = icon('plus', 'btn-ico') + ' 新建知识产权';
  newBtn.onclick = () => openIpModal(null, view, actions, ctx);
  actions.appendChild(newBtn);
  tabGroup.querySelectorAll('.view-tab').forEach(b => { b.onclick = () => { viewMode = b.dataset.vm; render(view, actions, ctx); }; });

  if (viewMode === 'summary') {
    const sum = computeSummary(allItems);
    renderSummaryView(view, actions, ctx, allItems, sum);
  } else {
    renderList(view, actions, ctx, allItems);
  }
}
