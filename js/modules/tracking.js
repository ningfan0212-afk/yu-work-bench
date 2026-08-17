// 项目追踪模块：对标 tongzhi.nul-een.com「一杯咖啡满电出发」。
// 列表式布局 + 实时倒计时；订阅/自动化提醒闭环后续接入。
import { api } from '../api.js';
import { icon, esc, confirmDialog, openModal, toast } from './util.js';

const CATS = {
  fund:   { label: '资金类', color: '#378ADD' },
  honor:  { label: '荣誉类', color: '#7F77DD' },
  other:  { label: '其他类', color: '#888780' },
};

// 第一行：状态筛选（按图：全部/进行中/已截止/最近更新）
const STATUSES = [
  { k: 'all',     label: '全部项目' },
  { k: 'active',  label: '进行中' },
  { k: 'closed',  label: '已截止' },
  { k: 'recent',  label: '最近更新' },
];

// 第二行：区域筛选（按图：深圳 12 区 + 河套 + 其他部省市）
export const REGIONS = [
  { k: 'nanshan', label: '南山' },
  { k: 'baoan',   label: '宝安' },
  { k: 'guangming', label: '光明' },
  { k: 'longhua', label: '龙华' },
  { k: 'longgang', label: '龙岗' },
  { k: 'pingshan', label: '坪山' },
  { k: 'dapeng',  label: '大鹏' },
  { k: 'yantian', label: '盐田' },
  { k: 'shenshan', label: '深汕' },
  { k: 'luohu',   label: '罗湖' },
  { k: 'futian',  label: '福田' },
  { k: 'qianhai', label: '前海' },
  { k: 'hetao',   label: '河套' },
  { k: 'other',   label: '其他（部省市）' },
];
const REGION_LABEL = REGIONS.reduce((o, r) => (o[r.k] = r.label, o), {});

let items = [];
let filterCat = 'all';
let filterStatus = 'all';
let filterRegion = 'all';
let searchTerm = '';
let timer = null;

export async function render(root, actions, ctx) {
  await load();
  paint(root, actions);
  startTicker(root);
}

async function load() {
  const data = await api('/tracking');
  items = data.items || [];
}

function visible() {
  let list = items
    .filter(it => filterCat === 'all' || it.category === filterCat)
    .filter(it => filterRegion === 'all' || it.region === filterRegion)
    .filter(it => {
      if (!searchTerm) return true;
      const q = searchTerm.toLowerCase();
      return (it.title || '').toLowerCase().includes(q) || (it.dept || '').toLowerCase().includes(q);
    });

  // 状态过滤
  if (filterStatus === 'active') {
    list = list.filter(it => { const r = remainMs(it.due); return r != null && r > 0; });
  } else if (filterStatus === 'closed') {
    list = list.filter(it => { const r = remainMs(it.due); return r != null && r <= 0; });
  } else if (filterStatus === 'recent') {
    list = list.filter(it => it.region || it.id);
  }

  return list.sort((a, b) => {
    // "最近更新"按更新时间倒序，旧数据没有更新时间时回退到 ID
    if (filterStatus === 'recent') {
      return (b.updatedAt || 0) - (a.updatedAt || 0) || (b.id || '').localeCompare(a.id || '');
    }
    const ta = a.due ? new Date(a.due).getTime() : Infinity;
    const tb = b.due ? new Date(b.due).getTime() : Infinity;
    return ta - tb;
  });
}

function remainMs(iso) {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (isNaN(t)) return null;
  return t - Date.now();
}

function fmtRemain(ms) {
  if (ms == null) return '—';
  if (ms <= 0) return '已截止';
  let s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400); s -= d * 86400;
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); const sec = s - m * 60;
  return d + '天 ' + h + '时 ' + m + '分 ' + sec + '秒';
}

function concreteSourceUrl(value) {
  if (!value) return '';
  try {
    const u = new URL(value);
    if (!/^https?:$/.test(u.protocol)) return '';
    if (u.hostname === 'mp.weixin.qq.com' && (!u.pathname || u.pathname === '/')) return '';
    return u.href;
  } catch (e) {
    return '';
  }
}

function startTicker(root) {
  if (timer) clearInterval(timer);
  const tick = () => {
    root.querySelectorAll('[data-due]').forEach(el => {
      const ms = remainMs(el.getAttribute('data-due'));
      el.textContent = fmtRemain(ms);
      const row = el.closest('.track-card');
      if (row) row.classList.toggle('is-over', ms != null && ms <= 0);
    });
  };
  tick();
  timer = setInterval(tick, 1000);
}

function paint(root, actions) {
  const all = items;
  const cnt = (pred) => all.filter(pred).length;
  const overdue = cnt(it => { const r = remainMs(it.due); return r != null && r <= 0; });
  const active = cnt(it => { const r = remainMs(it.due); return r != null && r > 0; });
  const total = all.length;

  const catCounts = { all: all.length, fund: 0, honor: 0, other: 0 };
  all.forEach(it => { if (catCounts[it.category] != null) catCounts[it.category]++; });

  const catChips = [['all', '全部'], ['fund', '资金类'], ['honor', '荣誉类'], ['other', '其他类']]
    .map(([k, label]) =>
      '<button class="chip' + (filterCat === k ? ' active' : '') + '" data-cat="' + k + '">' +
      esc(label) + '<span class="chip-count">' + catCounts[k] + '</span></button>')
    .join('');

  const statusChips = STATUSES.map(s =>
    '<button class="chip' + (filterStatus === s.k ? ' active' : '') + '" data-status="' + s.k + '">' +
    esc(s.label) + '</button>').join('');

  const regionChips = '<button class="chip' + (filterRegion === 'all' ? ' active' : '') + '" data-region="all">全部</button>' +
    REGIONS.map(r => {
      const cnt = all.filter(it => it.region === r.k).length;
      return '<button class="chip' + (filterRegion === r.k ? ' active' : '') + '" data-region="' + r.k + '">' +
        esc(r.label) + '<span class="chip-count">' + cnt + '</span></button>';
    }).join('');

  const list = visible();
  const rows = list.length ? list.map(cardHtml).join('') :
    '<div class="empty">暂无符合条件的申报机会</div>';

  root.innerHTML =
    '<div class="track-wrap">' +
      '<div class="track-summary">' +
        sumCard('总项目数', total, 'blue') +
        sumCard('进行中项目', active, 'green') +
        sumCard('已截止项目', overdue, 'red') +
      '</div>' +
      '<div class="track-bar">' +
        '<div class="chips">' + catChips + '</div>' +
        '<div class="track-bar-right">' +
          '<div class="search-box"><span class="btn-ico">' + icon('search') + '</span>' +
            '<input id="track-search" placeholder="搜索标题 / 部门" value="' + esc(searchTerm) + '"></div>' +
          '<button class="btn" id="track-import">' + icon('external') + '粘贴链接补录</button>' +
          '<button class="btn primary" id="track-new">' + icon('plus') + '新建</button>' +
        '</div>' +
      '</div>' +
      '<div class="chips track-chips-row">' + statusChips + '</div>' +
      '<div class="chips track-chips-row track-chips-region">' + regionChips + '</div>' +
      '<div class="track-list">' + rows + '</div>' +
    '</div>';

  // 类别 chip
  root.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => { filterCat = b.dataset.cat; paint(root, actions); });
  // 状态 chip
  root.querySelectorAll('[data-status]').forEach(b => b.onclick = () => { filterStatus = b.dataset.status; paint(root, actions); });
  // 区域 chip
  root.querySelectorAll('[data-region]').forEach(b => b.onclick = () => { filterRegion = b.dataset.region; paint(root, actions); });
  const sb = root.querySelector('#track-search');
  if (sb) sb.oninput = (e) => { searchTerm = e.target.value.trim(); paint(root, actions); };
  const nb = root.querySelector('#track-new');
  if (nb) nb.onclick = () => openForm(root, actions, null);
  const ib = root.querySelector('#track-import');
  if (ib) ib.onclick = () => openImport(root, actions);
  root.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => {
    const it = items.find(x => x.id === b.dataset.edit); openForm(root, actions, it);
  });
  root.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
    const it = items.find(x => x.id === b.dataset.del);
    confirmDialog({
      title: '删除该项目', danger: true, okText: '删除',
      message: '确定删除「' + (it ? it.title : '') + '」？此操作不可撤销。',
      onOk: async () => { await api('/tracking/' + b.dataset.del, { method: 'DELETE' }); await load(); paint(root, actions); },
    });
  });
}

function sumCard(label, n, cls) {
  return '<div class="sum-card ' + cls + '"><div class="sum-n">' + n + '</div><div class="sum-l">' + esc(label) + '</div></div>';
}

function cardHtml(it) {
  const cat = CATS[it.category] || CATS.other;
  const ms = remainMs(it.due);
  const over = ms != null && ms <= 0;
  const dueStr = it.due ? fmtDue(it.due) : '截止时间待确认';
  const sourceUrl = concreteSourceUrl(it.sourceUrl);
  const ext = sourceUrl
    ? '<a class="track-ext" href="' + esc(sourceUrl) + '" target="_blank" rel="noopener" title="打开原文">' + icon('external') + '打开原文</a>'
    : '<span class="track-source-missing">原文链接待补录</span>';
  const source = it.sourceName || (it.sourceType === 'wechat' ? '微信公众号' : it.dept || '来源待补录');
  return '<div class="track-card' + (over ? ' is-over' : '') + '" style="--c:' + cat.color + '">' +
    '<div class="track-card-top">' +
      '<span class="track-cat">' + esc(cat.label) + '</span>' +
      '<div class="track-ops">' +
        '<button class="icon-btn" title="编辑" data-edit="' + esc(it.id) + '">' + icon('edit') + '</button>' +
        '<button class="icon-btn danger" title="删除" data-del="' + esc(it.id) + '">' + icon('trash') + '</button>' +
      '</div>' +
    '</div>' +
    '<div class="track-title">' + esc(it.title || '未命名') + ext + '</div>' +
    '<div class="track-meta">' + esc(it.dept || '未知部门') + ' · 来源 ' + esc(source) + ' · 截止 ' + esc(dueStr) + (it.region ? ' · ' + esc(REGION_LABEL[it.region] || it.region) : '') + '</div>' +
    (it.desc ? '<div class="track-desc">' + esc(it.desc) + '</div>' : '') +
    '<div class="track-time">' +
      '<span class="track-remain" data-due="' + esc(it.due || '') + '">' + fmtRemain(ms) + '</span>' +
      '<span class="track-state">' + (over ? '已截止' : '倒计时') + '</span>' +
    '</div>' +
  '</div>';
}

function fmtDue(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const p = n => (n < 10 ? '0' + n : '' + n);
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

function openForm(root, actions, it) {
  const isEdit = !!it;
  openModal({
    title: isEdit ? '编辑项目追踪' : '新建项目追踪',
    fields: [
      { name: 'title', label: '申报通知标题', value: it ? it.title : '', placeholder: '如：南山区第三批应用场景揭榜支持行动' },
      { name: 'category', label: '类别', type: 'select', value: it ? it.category : 'fund',
        options: [{ value: 'fund', label: '资金类' }, { value: 'honor', label: '荣誉类' }, { value: 'other', label: '其他类' }] },
      { name: 'region', label: '发布区域', type: 'select', value: it ? (it.region || 'futian') : 'futian',
        options: REGIONS.map(r => ({ value: r.k, label: r.label })) },
      { name: 'dept', label: '发布部门', value: it ? it.dept : '', placeholder: '如：南山区科技创新局' },
      { name: 'due', label: '截止日期时间', type: 'datetime-local', value: it && it.due ? toLocalInput(it.due) : '' },
      { name: 'sourceUrl', label: '原文链接', value: it ? it.sourceUrl : '', placeholder: 'https://...' },
      { name: 'desc', label: '简介', type: 'textarea', rows: 3, value: it ? it.desc : '' },
    ],
    submitText: isEdit ? '保存' : '创建',
    onSubmit: async (v) => {
      const payload = {
        title: v.title, category: v.category, region: v.region, dept: v.dept,
        due: v.due || '', sourceUrl: v.sourceUrl || '', desc: v.desc || '',
      };
      if (isEdit) await api('/tracking/' + it.id, { method: 'PUT', body: payload });
      else await api('/tracking', { method: 'POST', body: payload });
      await load(); paint(root, actions);
    },
  });
}

// 公众号兜底：粘贴文章链接 → 后端解析标题+截止日 → 写 tracking
function openImport(root, actions) {
  openModal({
    title: '粘贴链接补录（公众号 / 任意文章）',
    fields: [
      { name: 'url', label: '文章链接', placeholder: '粘贴微信/公众号/政府站文章页 URL' },
      { name: 'category', label: '类别', type: 'select', value: 'other',
        options: [{ value: 'fund', label: '资金类' }, { value: 'honor', label: '荣誉类' }, { value: 'other', label: '其他类' }] },
      { name: 'region', label: '发布区域', type: 'select', value: 'other',
        options: REGIONS.map(r => ({ value: r.k, label: r.label })) },
    ],
    submitText: '抓取并录入',
    onSubmit: async (v) => {
      if (!v.url) { toast('链接不能为空', 'danger'); return false; }
      try {
        const r = await api('/tracking/import', { method: 'POST', body: v });
        toast('已录入：' + (r.item && r.item.title ? r.item.title.slice(0, 24) : '成功'), 'ok');
        await load(); paint(root, actions);
        return true;
      } catch (e) {
        toast('抓取失败：' + e.message, 'danger');
        return false;
      }
    },
  });
}

function toLocalInput(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const p = n => (n < 10 ? '0' + n : '' + n);
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
}
