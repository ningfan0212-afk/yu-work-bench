// 自助修改密码：弹窗 + 调用后端 /api/change-password。
// 成功后强制重新登录（清除本地令牌并刷新），确保旧令牌失效。
import { api, setToken, setStoredUser } from './api.js';

let modalBuilt = false;

export function initChangePassword() {
  const btn = document.getElementById('change-pwd-btn');
  if (!btn) return;
  btn.addEventListener('click', openModal);
}

// 供账户面板「修改密码」入口直接调用（顶栏已移除独立改密码按钮）
export function openChangePassword() { openModal(); }

function openModal() {
  if (!modalBuilt) buildModal();
  const overlay = document.getElementById('cp-overlay');
  overlay.classList.add('show');
  clearMsg();
  const f = document.getElementById('cp-form');
  if (f) f.reset();
  setTimeout(() => { const el = document.getElementById('cp-old'); if (el) el.focus(); }, 50);
}

function closeModal() {
  const overlay = document.getElementById('cp-overlay');
  if (overlay) overlay.classList.remove('show');
}

function setMsg(msg, cls) {
  const el = document.getElementById('cp-msg');
  if (!el) return;
  el.textContent = msg || '';
  el.className = 'form-msg' + (cls ? ' ' + cls : '');
}
function clearMsg() { setMsg('', ''); }

function buildModal() {
  modalBuilt = true;
  const overlay = document.createElement('div');
  overlay.id = 'cp-overlay';
  overlay.className = 'cp-overlay';
  overlay.innerHTML = `
    <div class="cp-card">
      <div class="cp-title"><span class="emojicon">🔑</span>修改密码</div>
      <form id="cp-form" autocomplete="off">
        <input type="password" id="cp-old" placeholder="当前密码" autocomplete="current-password" />
        <input type="password" id="cp-new" placeholder="新密码（至少 6 位）" autocomplete="new-password" />
        <input type="password" id="cp-new2" placeholder="确认新密码" autocomplete="new-password" />
        <div id="cp-msg" class="form-msg"></div>
        <div class="cp-actions">
          <button type="button" class="btn-ghost" id="cp-cancel">取消</button>
          <button type="submit" class="btn-primary" id="cp-submit">确认修改</button>
        </div>
      </form>
    </div>`;
  document.body.appendChild(overlay);

  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(); });
  document.getElementById('cp-cancel').addEventListener('click', closeModal);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && overlay.classList.contains('show')) closeModal();
  });
  document.getElementById('cp-form').addEventListener('submit', onSubmit);
}

async function onSubmit(e) {
  e.preventDefault();
  const oldP = document.getElementById('cp-old').value;
  const newP = document.getElementById('cp-new').value;
  const newP2 = document.getElementById('cp-new2').value;
  if (!oldP || !newP || !newP2) return setMsg('请填写所有字段', 'err');
  if (newP.length < 6) return setMsg('新密码至少 6 位', 'err');
  if (newP !== newP2) return setMsg('两次输入的新密码不一致', 'err');
  const submitBtn = document.getElementById('cp-submit');
  submitBtn.disabled = true;
  try {
    await api('/change-password', {
      method: 'POST',
      body: { oldPassword: oldP, newPassword: newP }
    });
    setMsg('密码修改成功，即将跳转重新登录…', 'ok');
    setTimeout(() => { setToken(null); setStoredUser(null); location.reload(); }, 1200);
  } catch (err) {
    submitBtn.disabled = false;
    setMsg(err.message || '修改失败，请重试', 'err');
  }
}
