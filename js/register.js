// 自助注册：弹窗 + 调用后端 /api/register。
// 新账号需管理员后台审核通过后才能登录（注册成功不发 token）。
import { api } from './api.js';

let modalBuilt = false;

export function initRegister() {
  const link = document.getElementById('register-link');
  if (!link) return;
  link.addEventListener('click', (e) => { e.preventDefault(); openModal(); });
}

function openModal() {
  if (!modalBuilt) buildModal();
  const overlay = document.getElementById('reg-overlay');
  overlay.classList.add('show');
  clearMsg();
  const f = document.getElementById('reg-form');
  if (f) f.reset();
  setTimeout(() => { const el = document.getElementById('reg-username'); if (el) el.focus(); }, 50);
}

function closeModal() {
  const overlay = document.getElementById('reg-overlay');
  if (overlay) overlay.classList.remove('show');
}

function setMsg(msg, cls) {
  const el = document.getElementById('reg-msg');
  if (!el) return;
  el.textContent = msg || '';
  el.className = 'form-msg' + (cls ? ' ' + cls : '');
}
function clearMsg() { setMsg('', ''); }

function buildModal() {
  modalBuilt = true;
  const overlay = document.createElement('div');
  overlay.id = 'reg-overlay';
  overlay.className = 'cp-overlay reg-overlay';
  overlay.innerHTML = `
    <div class="cp-card">
      <div class="cp-title">注册新账号</div>
      <form id="reg-form" autocomplete="off">
        <input type="text" id="reg-username" placeholder="账号（用于登录）" autocomplete="username" />
        <input type="text" id="reg-displayname" placeholder="显示名称" autocomplete="name" />
        <div class="password-wrap">
          <input type="password" id="reg-password" placeholder="密码（至少 6 位）" autocomplete="new-password" />
          <button type="button" class="toggle-pwd" data-reg-toggle="reg-password" title="显示密码">👁</button>
        </div>
        <div class="password-wrap">
          <input type="password" id="reg-password2" placeholder="确认密码" autocomplete="new-password" />
          <button type="button" class="toggle-pwd" data-reg-toggle="reg-password2" title="显示密码">👁</button>
        </div>
        <div id="reg-msg" class="form-msg"></div>
        <div class="cp-actions">
          <button type="button" class="btn-ghost" id="reg-cancel">取消</button>
          <button type="submit" class="btn-primary" id="reg-submit">注册</button>
        </div>
      </form>
    </div>`;
  document.body.appendChild(overlay);

  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(); });
  document.getElementById('reg-cancel').addEventListener('click', closeModal);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && overlay.classList.contains('show')) closeModal();
  });
  document.getElementById('reg-form').addEventListener('submit', onSubmit);

  // 弹窗内密码切换按钮
  overlay.querySelectorAll('[data-reg-toggle]').forEach(btn => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.regToggle);
      if (!input) return;
      const isHidden = input.type === 'password';
      input.type = isHidden ? 'text' : 'password';
      btn.innerHTML = isHidden ? '🙈' : '👁';
      btn.title = isHidden ? '隐藏密码' : '显示密码';
    });
  });
}

async function onSubmit(e) {
  e.preventDefault();
  const username = document.getElementById('reg-username').value.trim();
  const displayName = document.getElementById('reg-displayname').value.trim();
  const password = document.getElementById('reg-password').value;
  const password2 = document.getElementById('reg-password2').value;
  if (!username || !displayName || !password || !password2) return setMsg('请填写所有字段', 'err');
  if (password.length < 6) return setMsg('密码至少 6 位', 'err');
  if (password !== password2) return setMsg('两次输入的密码不一致', 'err');
  const submitBtn = document.getElementById('reg-submit');
  submitBtn.disabled = true;
  try {
    const data = await api('/register', {
      method: 'POST',
      body: { username, displayName, password }
    });
    // 注册成功 → 待管理员审核，不自动登录
    setMsg(data && data.pending ? '注册成功！请等待管理员审核通过后登录' : '注册成功，请登录', 'ok');
    submitBtn.disabled = false;
    document.getElementById('reg-password').value = '';
    document.getElementById('reg-password2').value = '';
    document.getElementById('reg-username').value = '';
    document.getElementById('reg-displayname').value = '';
  } catch (err) {
    submitBtn.disabled = false;
    setMsg(err.message || '注册失败，请重试', 'err');
  }
}
