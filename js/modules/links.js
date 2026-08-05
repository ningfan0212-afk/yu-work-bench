// 常用网站：邮箱/日历/百度等快捷入口（新窗口打开），支持增删自定义链接与搜索。
import { api } from '../api.js';
import { esc, openModal, icon, confirmDialog } from './util.js';

let searchTerm = '';

function linkIcon(l) {
  const n = (l.name || '').toLowerCase();
  if (n.includes('邮') || n.includes('mail') || n.includes('qq') || n.includes('foxmail')) return 'mail';
  if (n.includes('日历') || n.includes('cal') || n.includes('schedule')) return 'calendar';
  if (n.includes('知') || n.includes('专利') || n.includes('知识产权') || n.includes('ip')) return 'ip';
  return 'globe';
}
function hostOf(u) {
  try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return u || ''; }
}

function confirmDelete(id, view, actions, ctx) {
  confirmDialog({
    title: '删除该链接？', message: '此快捷入口将被永久删除。', okText: '删除', danger: true,
    onOk: async () => { await api('/links/' + id, { method: 'DELETE' }); render(view, actions, ctx); },
  });
}

export async function render(view, actions, ctx) {
  const btn = document.createElement('button');
  btn.className = 'btn';
  btn.innerHTML = icon('plus', 'btn-ico') + ' 添加链接';
  btn.onclick = () => openModal({
    title: '添加常用网站', submitText: '添加',
    fields: [
      { name: 'name', label: '名称', placeholder: '例如：企业邮箱' },
      { name: 'url', label: '网址', placeholder: 'https://' },
    ],
    onSubmit: async (v) => {
      if (!/^https?:\/\//.test(v.url)) throw new Error('网址需以 http(s):// 开头');
      await api('/links', { method: 'POST', body: v });
      render(view, actions, ctx);
    },
  });
  actions.innerHTML = '';
  actions.appendChild(btn);

  const data = await api('/links');
  const all = data.items || [];
  const items = searchTerm ? all.filter(l => (l.name || '').toLowerCase().includes(searchTerm.toLowerCase()) || (l.url || '').toLowerCase().includes(searchTerm.toLowerCase())) : all;

  view.innerHTML = `
    <div class="proj-toolbar">
      <div class="search-box">
        ${icon('search', 'btn-ico')}
        <input id="link-search" type="text" placeholder="搜索名称 / 网址" value="${esc(searchTerm)}"/>
      </div>
      <div class="proj-stat"><span class="tag">共 ${items.length} 个</span></div>
    </div>
    ${items.length ? '<div class="links-grid">' + items.map(l => `
      <div class="link-card">
        <div class="ico">${icon(linkIcon(l))}</div>
        <div class="name">${esc(l.name)}</div>
        <div class="url">${esc(hostOf(l.url))}</div>
        <div class="del">
          <button class="btn ghost sm" data-open="${encodeURIComponent(l.url)}">打开</button>
          ${l.builtin ? '' : `<button class="btn danger sm" data-del="${l.id}">删除</button>`}
        </div>
      </div>`).join('') + '</div>'
      : '<div class="empty-state"><div class="empty-ico">' + icon('links') + '</div><div class="empty-title">没有匹配的链接</div><div class="empty-sub">调整搜索，或点击右上角「添加链接」</div></div>'}`;

  const search = view.querySelector('#link-search');
  if (search) search.oninput = (e) => { searchTerm = e.target.value; render(view, actions, ctx); };
  view.querySelectorAll('[data-open]').forEach(b => b.onclick = () => window.open(decodeURIComponent(b.dataset.open), '_blank'));
  view.querySelectorAll('[data-del]').forEach(b => b.onclick = () => confirmDelete(b.dataset.del, view, actions, ctx));
}
