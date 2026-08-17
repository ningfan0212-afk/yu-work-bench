// 用户管理（管理员）：注册账号需批准后才能登录，支持启停/重置密码/删除。
// 列表 + 状态徽章 + 批准/启用/禁用 + 重置密码 + 删除（仿 amazon-workbench admin.js）。
import { api } from '../api.js';
import { esc, icon, openModal, confirmDialog, toast } from './util.js';

function statusBadge(u) {
  if (u.pending) return `<span class="badge" style="background:#f59e0b22;color:#fbbf24">${icon('clock', 'btn-ico')}待审核</span>`;
  if (u.disabled) return `<span class="badge" style="background:#ef444422;color:#f87171">${icon('ban', 'btn-ico')}已禁用</span>`;
  return `<span class="badge" style="background:#10b98122;color:#34d399">${icon('checkCircle', 'btn-ico')}正常</span>`;
}

function fmtTime(v) {
  if (!v) return '—';
  try { return new Date(v).toLocaleString('zh-CN', { hour12: false }); } catch (e) { return '—'; }
}

async function loadAndRender(view, actions, ctx) {
  const data = await api('/admin/users');
  const items = data.items || [];
  const pendingCount = items.filter(u => u.pending).length;
  const me = ctx.user ? ctx.user.userId : '';

  view.innerHTML = `
    <div class="users-summary">
      <div class="panel users-panel">
        <div class="panel-title">${icon('users', 'btn-ico')} 用户管理
          ${pendingCount ? `<span class="badge" style="background:#f59e0b22;color:#fbbf24">待审核 ${pendingCount}</span>` : ''}
          <span class="badge" style="background:#232a36;color:var(--muted)">共 ${items.length} 个账号</span>
        </div>
        <div class="users-hint">新注册账号需批准后才能登录；也可禁用 / 重置密码 / 删除。</div>
        <table class="users-table">
          <thead><tr><th>账号</th><th>角色</th><th>状态</th><th>注册时间</th><th>操作</th></tr></thead>
          <tbody>
            ${items.map(u => {
              const isSelf = u.userId === me;
              const roleBadge = u.role === 'admin'
                ? `<span class="badge" style="background:#6366f122;color:#818cf8">管理员</span>`
                : `<span class="badge" style="background:#232a36;color:var(--muted)">普通用户</span>`;
              const actionsHtml = isSelf
                ? `<span class="users-self">当前账号</span>`
                : `
                  ${u.pending || u.disabled ? `<button class="btn primary sm" data-approve="${u.userId}">${icon('checkCircle', 'btn-ico')}批准并启用</button>` : `<button class="btn ghost sm" data-disable="${u.userId}">${icon('ban', 'btn-ico')}禁用</button>`}
                  <button class="btn ghost sm" data-reset="${u.userId}">${icon('key', 'btn-ico')}重置密码</button>
                  <button class="btn danger sm" data-deluser="${u.userId}">${icon('trash', 'btn-ico')}删除</button>`;
              return `<tr>
                <td><div class="users-name">${esc(u.username)}</div>${u.displayName && u.displayName !== u.username ? `<div class="users-sub">${esc(u.displayName)}</div>` : ''}</td>
                <td>${roleBadge}</td>
                <td>${statusBadge(u)}</td>
                <td class="users-time">${esc(fmtTime(u.createdAt))}</td>
                <td><div class="users-actions">${actionsHtml}</div></td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>`;

  // 批准并启用（待审核 / 已禁用 → disabled:false 清除 pending）
  view.querySelectorAll('[data-approve]').forEach(b => {
    b.onclick = async () => {
      await api('/admin/users/' + b.dataset.approve + '/status', { method: 'PUT', body: { disabled: false } });
      toast('已批准，该账号现在可以登录', 'ok');
      render(view, actions, ctx);
    };
  });
  // 禁用
  view.querySelectorAll('[data-disable]').forEach(b => {
    b.onclick = () => {
      const target = items.find(u => u.userId === b.dataset.disable);
      confirmDialog({
        title: '禁用该账号？',
        message: '「' + (target ? target.username : '') + '」将被禁用，无法登录（可随时重新启用）。',
        okText: '禁用',
        danger: true,
        onOk: async () => {
          await api('/admin/users/' + b.dataset.disable + '/status', { method: 'PUT', body: { disabled: true } });
          toast('已禁用', 'ok');
          render(view, actions, ctx);
        },
      });
    };
  });
  // 重置密码
  view.querySelectorAll('[data-reset]').forEach(b => {
    b.onclick = () => {
      const target = items.find(u => u.userId === b.dataset.reset);
      openModal({
        title: '重置密码',
        submitText: '重置',
        fields: [
          { name: 'newPassword', label: '为「' + (target ? target.username : '') + '」设置新密码', type: 'password', placeholder: '至少 6 位' },
        ],
        onSubmit: async (v) => {
          const p = (v.newPassword || '').trim();
          if (p.length < 6) throw new Error('新密码至少 6 位');
          await api('/admin/users/' + b.dataset.reset + '/reset-password', { method: 'POST', body: { newPassword: p } });
          toast('密码已重置', 'ok');
          render(view, actions, ctx);
        },
      });
    };
  });
  // 删除
  view.querySelectorAll('[data-deluser]').forEach(b => {
    b.onclick = () => {
      const target = items.find(u => u.userId === b.dataset.deluser);
      confirmDialog({
        title: '删除该账号？',
        message: '「' + (target ? target.username : '') + '」将被永久删除，无法恢复。',
        okText: '删除',
        danger: true,
        onOk: async () => {
          await api('/admin/users/' + b.dataset.deluser, { method: 'DELETE' });
          toast('已删除', 'ok');
          render(view, actions, ctx);
        },
      });
    };
  });
}

export async function render(view, actions, ctx) {
  actions.innerHTML = '';
  const refresh = document.createElement('button');
  refresh.className = 'btn';
  refresh.innerHTML = icon('refresh', 'btn-ico') + ' 刷新';
  refresh.onclick = () => render(view, actions, ctx);
  actions.appendChild(refresh);
  await loadAndRender(view, actions, ctx);
}
