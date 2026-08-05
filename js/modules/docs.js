// 文档管理：文件列表（名称/类型/大小/所有者/更新时间/备注），支持新建、编辑、删除。
import { api } from '../api.js';
import { esc, openModal, icon, confirmDialog } from './util.js';

const TYPE_ICON = { doc: 'fileText', sheet: 'table', pdf: 'file', other: 'docs' };
const TYPE_LABEL = { doc: '文档', sheet: '表格', pdf: 'PDF', other: '其他' };
const fmtSize = (n) => n == null ? '' : (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
const fmtDate = (ts) => ts ? new Date(ts).toLocaleString('zh-CN') : '-';

function openDocModal(it, view, actions, ctx) {
  const isEdit = !!it;
  openModal({
    title: isEdit ? '编辑文档' : '新建文档',
    submitText: isEdit ? '保存' : '创建',
    fields: [
      { name: 'name', label: '文档名称', value: it ? it.name : '' },
      { name: 'type', label: '类型', type: 'select', options: [
        { value: 'doc', label: '文档 docx' }, { value: 'sheet', label: '表格 xlsx' },
        { value: 'pdf', label: 'PDF' }, { value: 'other', label: '其他' } ], value: it ? it.type : 'doc' },
      { name: 'size', label: '大小(bytes,可选)', type: 'number', placeholder: '如 102400', value: it ? it.size : '' },
      { name: 'owner', label: '所有者', value: it ? it.owner : '' },
      { name: 'note', label: '备注', type: 'textarea', rows: 2, value: it ? it.note : '' },
    ],
    onSubmit: async (v) => {
      v.size = v.size ? Number(v.size) : 0;
      if (isEdit) await api('/docs/' + it.id, { method: 'PUT', body: v });
      else await api('/docs', { method: 'POST', body: v });
      render(view, actions, ctx);
    },
  });
}

function confirmDelete(id, view, actions, ctx, items) {
  const d = items.find(x => String(x.id) === id);
  confirmDialog({
    title: '删除该文档？', message: '「' + (d ? d.name : '') + '」将被永久删除，无法恢复。', okText: '删除', danger: true,
    onOk: async () => { await api('/docs/' + id, { method: 'DELETE' }); render(view, actions, ctx); },
  });
}

export async function render(view, actions, ctx) {
  const btn = document.createElement('button');
  btn.className = 'btn';
  btn.innerHTML = icon('plus', 'btn-ico') + ' 新建文档';
  btn.onclick = () => openDocModal(null, view, actions, ctx);
  actions.innerHTML = '';
  actions.appendChild(btn);

  const data = await api('/docs');
  const items = data.items || [];
  view.innerHTML = items.length
    ? `<table><thead><tr><th>名称</th><th>类型</th><th>大小</th><th>所有者</th><th>更新时间</th><th>备注</th><th></th></tr></thead><tbody>` +
      items.map(d => `
        <tr>
          <td class="cell-name"><span class="t-icon">${icon(TYPE_ICON[d.type] || 'docs')}</span> ${esc(d.name)}</td>
          <td class="muted">${TYPE_LABEL[d.type] || d.type}</td>
          <td class="muted">${fmtSize(d.size)}</td>
          <td class="muted">${esc(d.owner || '-')}</td>
          <td class="muted">${fmtDate(d.updatedAt)}</td>
          <td class="muted doc-note">${esc(d.note || '-')}</td>
          <td>
            <button class="btn ghost sm" data-edit="${d.id}">${icon('edit', 'btn-ico')}</button>
            <button class="btn danger sm" data-del="${d.id}">${icon('trash', 'btn-ico')}</button>
          </td>
        </tr>`).join('') + '</tbody></table>'
    : `<div class="empty-state"><div class="empty-ico">${icon('docs')}</div><div class="empty-title">暂无文档</div><div class="empty-sub">点击右上角「新建文档」登记</div></div>`;

  view.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => { const it = items.find(x => String(x.id) === b.dataset.edit); openDocModal(it, view, actions, ctx); });
  view.querySelectorAll('[data-del]').forEach(b => b.onclick = () => confirmDelete(b.dataset.del, view, actions, ctx, items));
}
