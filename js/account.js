// 账户管理（左下角头像气泡 + 点击展开面板）
// 默认收起成 48px 头像气泡，点击展开完整面板（修改密码 / 更改昵称 / 上传头像）
import { api, setStoredUser, getStoredUser } from './api.js';
import { openChangePassword } from './change-password.js';
import { esc, icon } from './modules/util.js';

let built = false;
let wrapEl = null;
let bubbleEl = null;
let panelEl = null;
let fileInputEl = null;
let currentUser = null;
let editing = false;
let open = false;

export function initAccount(user) {
  currentUser = user;
  if (!built) build();
  wrapEl.classList.remove('hidden');
  render();
  renderBubble();
}

export function teardownAccount() {
  if (wrapEl) wrapEl.classList.add('hidden');
  currentUser = null;
  open = false;
  if (wrapEl) wrapEl.classList.remove('open');
}

function build() {
  built = true;
  wrapEl = document.createElement('aside');
  wrapEl.id = 'account-wrap';
  wrapEl.className = 'account-wrap';
  wrapEl.innerHTML = `
    <button class="account-bubble" id="account-bubble" type="button" title="账户管理">
      <span class="account-bubble-avatar" id="account-bubble-avatar">
        <span class="account-bubble-letter" id="account-bubble-letter">?</span>
        <img id="account-bubble-img" alt="" class="hidden" />
      </span>
      <span class="account-bubble-text" id="account-bubble-text">用户</span>
    </button>
    <div class="account-panel" id="account-panel" role="dialog" aria-label="账户管理">
      <button class="account-close" id="account-close" type="button" title="收起">×</button>
      <div class="account-head">
        <div class="account-avatar" id="account-avatar" title="点击上传头像">
          <span class="account-avatar-letter" id="account-avatar-letter"></span>
          <img id="account-avatar-img" alt="" class="hidden" />
          <input type="file" id="account-avatar-file" accept="image/png,image/jpeg,image/jpg,image/gif,image/webp" hidden />
          <span class="account-avatar-overlay"><span data-icon="upload"></span></span>
        </div>
        <div class="account-meta">
          <div class="account-name" id="account-name"></div>
          <div class="account-role" id="account-role"></div>
        </div>
      </div>
      <div class="account-actions">
        <button class="account-act" id="acct-edit-name" type="button">
          <span class="account-act-ico" data-icon="edit"></span><span>更改昵称</span>
        </button>
        <button class="account-act" id="acct-upload-avatar" type="button">
          <span class="account-act-ico" data-icon="upload"></span><span>上传头像</span>
        </button>
        <button class="account-act" id="acct-change-pwd" type="button">
          <span class="account-act-ico" data-icon="key"></span><span>修改密码</span>
        </button>
      </div>
      <div class="account-edit hidden" id="account-edit">
        <input type="text" id="account-edit-input" maxlength="32" placeholder="新的昵称" />
        <div class="account-edit-actions">
          <button class="btn-ghost btn-sm" id="account-edit-cancel" type="button">取消</button>
          <button class="btn-primary btn-sm" id="account-edit-save" type="button">保存</button>
        </div>
        <div id="account-edit-msg" class="form-msg"></div>
      </div>
      <div id="account-msg" class="account-msg"></div>
    </div>
  `;
  // 挂到顶栏系统行右侧的账户挂载点（#account-mount）—— 对标亚马逊运营平台，账户入口在右上角
  const mount = document.getElementById('account-mount');
  if (mount) {
    mount.appendChild(wrapEl);
  } else {
    document.body.appendChild(wrapEl);
  }
  panelEl = wrapEl.querySelector('#account-panel');
  bubbleEl = wrapEl.querySelector('#account-bubble');

  // 填充内联 SVG 图标
  wrapEl.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = icon(el.dataset.icon); });

  // ---- 头像（展开面板里的大圆）点击 → 触发文件选择 ----
  fileInputEl = wrapEl.querySelector('#account-avatar-file');
  wrapEl.querySelector('#account-avatar').addEventListener('click', (e) => {
    e.stopPropagation();
    if (fileInputEl) fileInputEl.click();
  });
  fileInputEl.addEventListener('change', onAvatarFile);

  // ---- 气泡点击 → 展开/收起 ----
  bubbleEl.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleOpen();
  });
  // ---- 关闭按钮 → 收起 ----
  wrapEl.querySelector('#account-close').addEventListener('click', () => toggleOpen(false));
  // ---- 点击面板外区域 → 收起（捕获阶段优先） ----
  document.addEventListener('click', (e) => {
    if (!open) return;
    if (wrapEl.contains(e.target)) return;
    toggleOpen(false);
  });
  // ---- Esc 键 → 收起 ----
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open) toggleOpen(false);
  });

  // ---- 三个按钮 ----
  wrapEl.querySelector('#acct-edit-name').addEventListener('click', toggleEditName);
  wrapEl.querySelector('#acct-upload-avatar').addEventListener('click', (e) => {
    e.stopPropagation();
    if (fileInputEl) fileInputEl.click();
  });
  wrapEl.querySelector('#acct-change-pwd').addEventListener('click', () => {
    openChangePassword();
  });

  // ---- inline 编辑昵称 ----
  wrapEl.querySelector('#account-edit-cancel').addEventListener('click', (e) => { e.stopPropagation(); toggleEditName(false); });
  wrapEl.querySelector('#account-edit-save').addEventListener('click', (e) => { e.stopPropagation(); onSaveName(); });
  wrapEl.querySelector('#account-edit-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); onSaveName(); }
    else if (e.key === 'Escape') { toggleEditName(false); }
  });
}

function toggleOpen(force) {
  open = (force === undefined) ? !open : !!force;
  wrapEl.classList.toggle('open', open);
  if (open) {
    // 展开时若编辑框开着，焦点丢给输入框
    setTimeout(() => {
      if (editing) {
        const inp = wrapEl.querySelector('#account-edit-input');
        if (inp) inp.focus();
      }
    }, 80);
  }
}

function render() {
  if (!wrapEl || !currentUser) return;
  const name = currentUser.displayName || currentUser.username || '用户';
  wrapEl.querySelector('#account-name').textContent = name;
  wrapEl.querySelector('#account-role').textContent = '（' + (currentUser.role || 'user') + '）';
  // 展开面板里的大头像
  const imgEl = wrapEl.querySelector('#account-avatar-img');
  const letterEl = wrapEl.querySelector('#account-avatar-letter');
  if (currentUser.avatar && currentUser.avatar.startsWith('data:image/')) {
    imgEl.src = currentUser.avatar;
    imgEl.classList.remove('hidden');
    letterEl.classList.add('hidden');
  } else {
    imgEl.removeAttribute('src');
    imgEl.classList.add('hidden');
    letterEl.classList.remove('hidden');
    letterEl.textContent = name.slice(0, 1) || '?';
  }
  const inp = wrapEl.querySelector('#account-edit-input');
  if (editing && inp) inp.value = name;
}

// 气泡：头像 + 用户名（折叠态）
function renderBubble() {
  if (!wrapEl || !currentUser) return;
  const name = currentUser.displayName || currentUser.username || '用户';
  const textEl = wrapEl.querySelector('#account-bubble-text');
  if (textEl) textEl.textContent = name;
  // 头像：上传过图就显示图片，否则显示首字母
  const imgEl = wrapEl.querySelector('#account-bubble-img');
  const letterEl = wrapEl.querySelector('#account-bubble-letter');
  if (currentUser.avatar && currentUser.avatar.startsWith('data:image/')) {
    imgEl.src = currentUser.avatar;
    imgEl.classList.remove('hidden');
    letterEl.classList.add('hidden');
  } else {
    imgEl.removeAttribute('src');
    imgEl.classList.add('hidden');
    letterEl.classList.remove('hidden');
    letterEl.textContent = name.slice(0, 1) || '?';
  }
}

function toggleEditName(force) {
  editing = (force === undefined) ? !editing : !!force;
  const editBox = wrapEl.querySelector('#account-edit');
  if (editing) {
    editBox.classList.remove('hidden');
    const inp = wrapEl.querySelector('#account-edit-input');
    inp.value = (currentUser && (currentUser.displayName || currentUser.username)) || '';
    setTimeout(() => { inp.focus(); inp.select(); }, 30);
  } else {
    editBox.classList.add('hidden');
    setMsg('');
  }
}

function setMsg(text, cls) {
  const el = wrapEl && wrapEl.querySelector('#account-edit-msg');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'form-msg' + (cls ? ' ' + cls : '');
}
function setGlobalMsg(text, cls) {
  const el = wrapEl && wrapEl.querySelector('#account-msg');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'account-msg' + (cls ? ' ' + cls : '');
}

async function onSaveName() {
  const inp = wrapEl.querySelector('#account-edit-input');
  const saveBtn = wrapEl.querySelector('#account-edit-save');
  const newName = (inp.value || '').trim();
  if (!newName) return setMsg('昵称不能为空', 'err');
  if (newName.length > 32) return setMsg('昵称不超过 32 字', 'err');
  if (newName === (currentUser.displayName || '')) { toggleEditName(false); return; }
  saveBtn.disabled = true;
  try {
    const updated = await api('/me', { method: 'PATCH', body: { displayName: newName } });
    currentUser = updated;
    setStoredUser(updated);
    setMsg('已保存', 'ok');
    render();
    renderBubble();
    syncTopbarUserBox(updated);
    setTimeout(() => toggleEditName(false), 600);
  } catch (e) {
    setMsg(e.message || '保存失败', 'err');
  } finally {
    saveBtn.disabled = false;
  }
}

function onAvatarFile(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  if (file.size > 512 * 1024) {
    setGlobalMsg('图片过大（>512KB），请压缩后重试', 'err');
    e.target.value = '';
    return;
  }
  const reader = new FileReader();
  reader.onload = async () => {
    const dataUrl = String(reader.result || '');
    if (!dataUrl.startsWith('data:image/')) {
      setGlobalMsg('图片读取失败', 'err');
      e.target.value = '';
      return;
    }
    try {
      setGlobalMsg('上传中…', 'pending');
      const updated = await api('/me', { method: 'PATCH', body: { avatar: dataUrl } });
      currentUser = updated;
      setStoredUser(updated);
      render();
      renderBubble();
      syncTopbarUserBox(updated);
      setGlobalMsg('头像已更新', 'ok');
      setTimeout(() => setGlobalMsg(''), 1500);
    } catch (err) {
      setGlobalMsg(err.message || '上传失败', 'err');
    } finally {
      e.target.value = '';
    }
  };
  reader.onerror = () => {
    setGlobalMsg('图片读取失败', 'err');
    e.target.value = '';
  };
  reader.readAsDataURL(file);
}

function syncTopbarUserBox(user) {
  currentUser = user || currentUser;
  if (currentUser) { render(); renderBubble(); }
}