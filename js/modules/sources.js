// 数据源管理：网站录入口（官网为主 + 公众号兜底）
// 每条源 = { name, url, type(gov/wechat), region, enabled, lastSync, count }
// 同步：抓列表 → 后端抽通知 → 去重写入「项目追踪」。不接定时任务，每天手动点。
import { api } from '../api.js';
import { icon, esc, openModal, confirmDialog, toast } from './util.js';

const REGIONS = {
  nanshan: '南山', baoan: '宝安', guangming: '光明', longhua: '龙华', longgang: '龙岗',
  pingshan: '坪山', dapeng: '大鹏', yantian: '盐田', shenshan: '深汕', luohu: '罗湖',
  futian: '福田', qianhai: '前海', hetiao: '河套', other: '部省市/其他',
};

const TYPE_LABEL = { gov: '官网', wechat: '公众号' };

let items = [];
let syncing = false;

function fmtSync(ts) {
  if (!ts) return '从未同步';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function cardHtml(it) {
  const typeColor = it.type === 'wechat' ? '#22c55e' : '#378ADD';
  const enabled = it.enabled !== false;
  return '<div class="src-card' + (enabled ? '' : ' is-off') + '">' +
    '<div class="src-head">' +
      '<span class="src-type" style="--c:' + typeColor + '">' + esc(TYPE_LABEL[it.type] || '官网') + '</span>' +
      '<span class="src-region">' + esc(REGIONS[it.region] || '其他') + '</span>' +
      '<label class="switch" title="启用/停用"><input type="checkbox" data-toggle="' + esc(it.id) + '"' + (enabled ? ' checked' : '') + '><span class="slider"></span></label>' +
    '</div>' +
    '<div class="src-name">' + esc(it.name || '未命名源') + '</div>' +
    '<a class="src-url" href="' + esc(it.url) + '" target="_blank" rel="noopener">' + esc(it.url) + '</a>' +
    '<div class="src-meta">上次同步 ' + fmtSync(it.lastSync) + ' · 累计 ' + (it.count || 0) + ' 条</div>' +
    '<div class="src-ops">' +
      '<button class="btn ghost sm" data-sync="' + esc(it.id) + '">' + icon('refresh') + '同步</button>' +
      '<button class="icon-btn" title="编辑" data-edit="' + esc(it.id) + '">' + icon('edit') + '</button>' +
      '<button class="icon-btn danger" title="删除" data-del="' + esc(it.id) + '">' + icon('trash') + '</button>' +
    '</div>' +
  '</div>';
}

function paint(root) {
  const enabled = items.filter(it => it.enabled !== false).length;
  const grid = items.length ? items.map(cardHtml).join('') : '<div class="empty">还没有数据源，点右上角「新建」录入一个官网或公众号链接</div>';
  root.innerHTML =
    '<div class="src-wrap">' +
      '<div class="src-summary">' +
        '<div class="sum-card blue"><div class="sum-n">' + items.length + '</div><div class="sum-l">数据源总数</div></div>' +
        '<div class="sum-card green"><div class="sum-n">' + enabled + '</div><div class="sum-l">已启用</div></div>' +
      '</div>' +
      '<div class="track-bar">' +
        '<div class="track-bar-right" style="margin-left:auto">' +
          '<button class="btn primary" id="src-syncall">' + icon('refresh') + '同步全部</button>' +
          '<button class="btn" id="src-new">' + icon('plus') + '新建</button>' +
        '</div>' +
      '</div>' +
      '<div class="src-grid">' + grid + '</div>' +
    '</div>';

  root.querySelectorAll('[data-sync]').forEach(b => b.onclick = () => syncOne(b.dataset.sync, b));
  root.querySelector('#src-syncall').onclick = () => syncAll(root);
  root.querySelector('#src-new').onclick = () => openEditor(root, null);
  root.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => {
    const it = items.find(x => x.id === b.dataset.edit);
    openEditor(root, it);
  });
  root.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
    confirmDialog({
      title: '删除数据源', message: '确定删除该数据源？已同步到「项目追踪」的条目不会删除。',
      danger: true, okText: '删除', cancelText: '取消',
      onOk: async () => {
        await api('/sources/' + b.dataset.del, { method: 'DELETE' });
        await load(root);
      },
    });
  });
  root.querySelectorAll('[data-toggle]').forEach(c => c.onchange = async () => {
    await api('/sources/' + c.dataset.toggle, { method: 'PUT', body: { enabled: c.checked } });
    await load(root);
  });
}

function openEditor(root, it) {
  const fields = [
    { name: 'name', label: '名称', value: it ? it.name : '', placeholder: '如：深圳市商务局' },
    { name: 'url', label: '网站链接', value: it ? it.url : '', placeholder: 'https://...' },
    { name: 'type', label: '类型', type: 'select', value: it ? it.type : 'gov',
      options: [{ value: 'gov', label: '官网' }, { value: 'wechat', label: '公众号' }] },
    { name: 'region', label: '区域', type: 'select', value: it ? it.region : 'other',
      options: Object.keys(REGIONS).map(k => ({ value: k, label: REGIONS[k] })) },
  ];
  openModal({
    title: it ? '编辑数据源' : '新建数据源',
    fields,
    okText: it ? '保存' : '创建',
    onSubmit: async (v) => {
      if (!v.name || !v.url) { toast('名称和链接不能为空', 'danger'); return false; }
      if (it) await api('/sources/' + it.id, { method: 'PUT', body: v });
      else await api('/sources', { method: 'POST', body: v });
      await load(root);
      return true;
    },
  });
}

async function syncOne(id, btn) {
  if (syncing) return;
  const prev = btn.innerHTML;
  btn.disabled = true; btn.innerHTML = '同步中…';
  try {
    const r = await api('/sources/' + id + '/sync', { method: 'POST' });
    toast('同步完成：新增 ' + r.added + ' · 跳过 ' + r.skipped + ' · 共 ' + r.total, 'ok');
  } catch (e) {
    toast('同步失败：' + e.message, 'danger');
  } finally {
    btn.disabled = false; btn.innerHTML = prev;
    await load(null);
  }
}

async function syncAll(root) {
  if (syncing) return;
  syncing = true;
  const list = items.filter(it => it.enabled !== false);
  if (!list.length) { toast('没有已启用的数据源', 'danger'); syncing = false; return; }
  let added = 0, skipped = 0;
  for (const it of list) {
    try {
      const r = await api('/sources/' + it.id + '/sync', { method: 'POST' });
      added += r.added || 0; skipped += r.skipped || 0;
    } catch (e) { toast(it.name + '：' + e.message, 'danger'); }
  }
  toast('全部同步完成：新增 ' + added + ' · 跳过 ' + skipped, 'ok');
  syncing = false;
  await load(root);
}

async function load(root) {
  items = (await api('/sources')).items || [];
  if (root) paint(root);
}

export async function render(root, actions, ctx) {
  await load(root);
  paint(root);
}
