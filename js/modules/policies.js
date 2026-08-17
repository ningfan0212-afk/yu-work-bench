// 每日新闻：按日期倒序展示资讯卡片，支持标签筛选、日期筛选、添加、编辑、删除。
import { api } from '../api.js';
import { esc, openModal, icon, confirmDialog } from './util.js';

let filterTag = '';
let dateRange = 'all'; // all | today | week | month | custom
let dateFrom = '';
let dateTo = '';

function allTags(items) {
  const set = new Set();
  items.forEach(p => (p.tags || []).forEach(t => set.add(t)));
  return Array.from(set);
}

function inRange(dateStr, range, from, to) {
  if (!dateStr) return range !== 'today' && range !== 'week' && range !== 'month'; // 无日期仅"全部"显示
  const today = new Date();
  const d = new Date(dateStr);
  if (isNaN(d)) return true;
  if (range === 'today') {
    return d.toDateString() === today.toDateString();
  }
  if (range === 'week') {
    const start = new Date(today); start.setDate(today.getDate() - 6);
    start.setHours(0, 0, 0, 0);
    return d >= start && d <= today;
  }
  if (range === 'month') {
    const start = new Date(today.getFullYear(), today.getMonth(), 1);
    return d >= start && d <= today;
  }
  if (range === 'custom') {
    const f = from ? new Date(from) : null;
    const t = to ? new Date(to) : null;
    if (f && d < f) return false;
    if (t && d > t) return false;
    return true;
  }
  return true;
}

function openPolicyModal(it, view, actions, ctx) {
  const isEdit = !!it;
  openModal({
    title: isEdit ? '编辑政策' : '添加政策',
    submitText: isEdit ? '保存' : '添加',
    fields: [
      { name: 'date', label: '日期', type: 'date', value: it ? it.date : new Date().toISOString().slice(0, 10) },
      { name: 'title', label: '标题', value: it ? it.title : '' },
      { name: 'source', label: '来源', value: it ? it.source : '' },
      { name: 'tags', label: '标签(逗号分隔)', value: it ? (it.tags || []).join(', ') : '' },
      { name: 'summary', label: '摘要', type: 'textarea', rows: 4, value: it ? it.summary : '' },
      { name: 'url', label: '原文链接', placeholder: '可选，如 https://', value: it ? it.url : '' },
    ],
    onSubmit: async (v) => {
      v.tags = (v.tags || '').split(',').map(t => t.trim()).filter(Boolean);
      if (isEdit) await api('/policies/' + it.id, { method: 'PUT', body: v });
      else await api('/policies', { method: 'POST', body: v });
      render(view, actions, ctx);
    },
  });
}

function confirmDelete(id, view, actions, ctx, items) {
  const p = items.find(x => String(x.id) === id);
  confirmDialog({
    title: '删除该政策？',
    message: '「' + (p ? p.title : '') + '」将被永久删除，无法恢复。',
    okText: '删除', danger: true,
    onOk: async () => { await api('/policies/' + id, { method: 'DELETE' }); render(view, actions, ctx); },
  });
}

export async function render(view, actions, ctx) {
  const data = await api('/policies');
  const items = (data.items || []).slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const tags = allTags(items);
  const filtered = items
    .filter(p => !filterTag || (p.tags || []).includes(filterTag))
    .filter(p => inRange(p.date, dateRange, dateFrom, dateTo));

  const addBtn = document.createElement('button');
  addBtn.className = 'btn';
  addBtn.innerHTML = icon('plus', 'btn-ico') + ' 添加政策';
  addBtn.onclick = () => openPolicyModal(null, view, actions, ctx);
  actions.innerHTML = '';
  actions.appendChild(addBtn);

  const dateChips = [
    { k: 'all', label: '全部' },
    { k: 'today', label: '今天' },
    { k: 'week', label: '近7天' },
    { k: 'month', label: '本月' },
    { k: 'custom', label: '自定义' },
  ];

  view.innerHTML = `
    <div class="proj-toolbar">
      <div class="chips">
        <button class="chip ${!filterTag ? 'active' : ''}" data-tag="">全部</button>
        ${tags.map(t => `<button class="chip ${filterTag === t ? 'active' : ''}" data-tag="${esc(t)}">${esc(t)}</button>`).join('')}
      </div>
      <div class="proj-stat"><span class="tag">共 ${filtered.length} 条</span></div>
    </div>
    <div class="proj-toolbar">
      <div class="chips">
        ${dateChips.map(c => `<button class="chip ${dateRange === c.k ? 'active' : ''}" data-range="${c.k}">${c.label}</button>`).join('')}
      </div>
      <div class="date-range-inputs" style="display:flex;gap:6px;align-items:center;">
        <input type="date" id="pol-date-from" value="${esc(dateFrom)}" title="开始日期" style="background:var(--panel-2);border:1px solid var(--border);color:var(--text);border-radius:8px;padding:4px 8px;font-size:12px;">
        <span style="color:var(--muted);font-size:12px;">至</span>
        <input type="date" id="pol-date-to" value="${esc(dateTo)}" title="结束日期" style="background:var(--panel-2);border:1px solid var(--border);color:var(--text);border-radius:8px;padding:4px 8px;font-size:12px;">
      </div>
    </div>
    ${filtered.length ? filtered.map(p => `
      <div class="card policy">
        <div class="p-head">
          <span class="p-date">${esc(p.date)}</span>
          <span class="p-title">${esc(p.title)}</span>
          ${(p.tags || []).map(t => `<span class="tag">${esc(t)}</span>`).join('')}
        </div>
        <p class="p-summary">${esc(p.summary || '')}</p>
        <div class="policy-foot">
          ${p.source ? `<span class="p-source">${icon('building', 'btn-ico')} ${esc(p.source)}</span>` : ''}
          <span class="policy-ops">
            ${p.url ? `<a class="btn ghost sm" href="${esc(p.url)}" target="_blank" rel="noopener">${icon('external', 'btn-ico')}原文</a>` : ''}
            <button class="btn ghost sm" data-edit="${p.id}">${icon('edit', 'btn-ico')}编辑</button>
            <button class="btn danger sm" data-del="${p.id}">${icon('trash', 'btn-ico')}删除</button>
          </span>
        </div>
      </div>`).join('') : '<div class="empty-state"><div class="empty-ico">' + icon('policies') + '</div><div class="empty-title">暂无政策</div><div class="empty-sub">点击右上角「添加政策」开始收录</div></div>'}`;

  view.querySelectorAll('.chip[data-tag]').forEach(ch => ch.onclick = () => { filterTag = ch.dataset.tag; render(view, actions, ctx); });
  view.querySelectorAll('.chip[data-range]').forEach(ch => ch.onclick = () => { dateRange = ch.dataset.range; if (dateRange !== 'custom') { dateFrom = ''; dateTo = ''; } render(view, actions, ctx); });
  const fEl = view.querySelector('#pol-date-from');
  const tEl = view.querySelector('#pol-date-to');
  if (fEl) fEl.onchange = () => { dateFrom = fEl.value; dateRange = 'custom'; render(view, actions, ctx); };
  if (tEl) tEl.onchange = () => { dateTo = tEl.value; dateRange = 'custom'; render(view, actions, ctx); };
  view.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => { const it = items.find(x => String(x.id) === b.dataset.edit); openPolicyModal(it, view, actions, ctx); });
  view.querySelectorAll('[data-del]').forEach(b => b.onclick = () => confirmDelete(b.dataset.del, view, actions, ctx, items));
}
