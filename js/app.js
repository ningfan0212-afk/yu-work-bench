// 主程序：登录态、hash 路由分发、导航激活、登出。
import { api, getToken, setToken, getStoredUser, setStoredUser } from './api.js';
import { icon, esc } from './modules/util.js';
import { initChangePassword } from './change-password.js';
import { initRegister } from './register.js';
import { initAccount, teardownAccount } from './account.js';
import * as projects from './modules/projects.js';
import * as policies from './modules/policies.js';
import * as ip from './modules/ip.js';
import * as links from './modules/links.js';
import * as ai from './modules/ai.js';
import * as tracking from './modules/tracking.js';
import * as sources from './modules/sources.js';
import * as reports from './modules/reports.js';
import * as users from './modules/users.js';

const ROUTES = {
  projects: { title: '项目进度', mod: projects },
  tracking: { title: '项目追踪', mod: tracking },
  sources: { title: '数据源', mod: sources },
  policies: { title: '每日新闻', mod: policies },
  ip: { title: '知识产权', mod: ip },
  links: { title: '常用网站', mod: links },
  ai: { title: 'AI助理', mod: ai },
  reports: { title: '立项报告', mod: reports },
  users: { title: '用户管理', mod: users, adminOnly: true },
};

const $ = (id) => document.getElementById(id);
const loginView = $('login-view');
const appView = $('app-view');
const view = $('view');
const viewTitle = $('view-title');
const viewActions = $('view-actions');
const nav = $('nav');

// 导航顺序只保存在当前浏览器，不写入业务数据；拖拽仅从手柄开始，避免误触发页面跳转。
const NAV_ORDER_KEY = 'wb:nav-order';
let draggedNavItem = null;

function applyNavOrder() {
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem(NAV_ORDER_KEY) || '[]'); } catch (e) {}
  if (!Array.isArray(saved) || !saved.length) return;
  const items = [...nav.querySelectorAll('.nav-item')];
  const rank = new Map(saved.map((route, index) => [route, index]));
  items.sort((a, b) => (rank.get(a.dataset.route) ?? 999) - (rank.get(b.dataset.route) ?? 999));
  items.forEach(item => nav.appendChild(item));
}

function saveNavOrder() {
  try { localStorage.setItem(NAV_ORDER_KEY, JSON.stringify([...nav.querySelectorAll('.nav-item')].map(item => item.dataset.route))); } catch (e) {}
}

function initNavReorder() {
  applyNavOrder();
  nav.querySelectorAll('.nav-item').forEach(item => {
    item.draggable = false;
    const handle = item.querySelector('.nav-drag-handle');
    if (!handle) return;
    handle.draggable = true;
    handle.addEventListener('dragstart', (event) => {
      draggedNavItem = item;
      item.classList.add('nav-dragging');
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', item.dataset.route);
    });
    handle.addEventListener('dragend', () => {
      item.classList.remove('nav-dragging');
      nav.querySelectorAll('.nav-drop-target').forEach(el => el.classList.remove('nav-drop-target'));
      draggedNavItem = null;
    });
  });
  nav.addEventListener('dragover', (event) => {
    if (!draggedNavItem) return;
    event.preventDefault();
    const target = event.target.closest('.nav-item');
    nav.querySelectorAll('.nav-drop-target').forEach(el => el.classList.remove('nav-drop-target'));
    if (target && target !== draggedNavItem) target.classList.add('nav-drop-target');
  });
  nav.addEventListener('drop', (event) => {
    if (!draggedNavItem) return;
    event.preventDefault();
    const target = event.target.closest('.nav-item');
    if (!target || target === draggedNavItem) return;
    const rect = target.getBoundingClientRect();
    if (event.clientY < rect.top + rect.height / 2) nav.insertBefore(draggedNavItem, target);
    else nav.insertBefore(draggedNavItem, target.nextSibling);
    saveNavOrder();
  });
}

initNavReorder();

// 使用按钮触发 hash 路由，避免浏览器悬停导航时显示底部目标网址。
nav.querySelectorAll('[data-route-link]').forEach(link => {
  link.addEventListener('click', () => {
    const routeKey = link.dataset.routeLink;
    if (routeKey) location.hash = '#/' + routeKey;
  });
});

// ---------- 主题切换（暗/亮） ----------
const THEME_KEY = 'wb:theme';
function applyTheme(theme) {
  const t = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', t);
  const ico = document.getElementById('theme-toggle-ico');
  if (ico) {
    ico.setAttribute('data-icon', t === 'light' ? 'sun' : 'moon');
    ico.innerHTML = icon(t === 'light' ? 'sun' : 'moon');
  }
  const label = document.querySelector('.theme-toggle-label');
  if (label) label.textContent = t === 'light' ? '亮色' : '暗色';
}
function getStoredTheme() {
  try { return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'; } catch (e) { return 'dark'; }
}
applyTheme(getStoredTheme()); // 尽早设 data-theme，避免首次渲染闪烁

// 有登录 token 时先隐藏登录页，避免每次刷新"闪一下登录页"（/api/me 异步返回前）
try {
  if (getToken()) {
    loginView.classList.add('hidden');
    appView.classList.remove('hidden');
    view.innerHTML = '<div class="empty">加载中…</div>';
  }
} catch (e) {}

let currentUser = null;

function showError(el, err) {
  el.innerHTML = '<div class="empty">加载失败：' + (err && err.message ? err.message : err) + '</div>';
}
function showLogin() {
  appView.classList.add('hidden');
  loginView.classList.remove('hidden');
  document.documentElement.classList.remove('authed'); // 同步移除，登录页重新可见
}
function showApp(user) {
  currentUser = user;
  loginView.classList.add('hidden');
  appView.classList.remove('hidden');
  document.documentElement.classList.add('authed'); // 防止后续刷新闪登录页
  // 管理员专属导航项显隐
  [...nav.querySelectorAll('[data-admin-only]')].forEach(el => {
    el.style.display = (user.role === 'admin') ? '' : 'none';
  });
  initAccount(user);
  route();
}

// 用户信息现由账户气泡（account.js）渲染，顶栏不再单独维护 user-box
async function tryRestore() {
  const tk = getToken();
  if (!tk) return showLogin();
  try {
    const user = await api('/me');
    setStoredUser(user);
    showApp(user);
  } catch (e) {
    setToken(null); setStoredUser(null);
    showLogin();
  }
}

function route() {
  let key = (location.hash.replace('#/', '') || 'projects');
  const r = ROUTES[key] || ROUTES.projects;
  // 管理员专属路由：非 admin 强制跳回项目进度
  if (r.adminOnly && currentUser && currentUser.role !== 'admin') {
    key = 'projects';
    location.hash = '#/projects';
    return route();
  }
  viewTitle.textContent = r.title;
  $('tb-ico').innerHTML = icon(key);
  viewActions.innerHTML = '';
  [...nav.children].forEach(a => {
    a.classList.toggle('active', a.dataset.route === key);
  });
  view.innerHTML = '<div class="empty">加载中…</div>';
  view.classList.remove('fade-in'); void view.offsetWidth; view.classList.add('fade-in');
  r.mod.render(view, viewActions, { user: currentUser }).catch(err => showError(view, err));
}

// 登录
$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = $('login-error');
  errEl.textContent = '';
  try {
    const data = await api('/login', {
      method: 'POST',
      body: { username: $('login-user').value.trim(), password: $('login-pass').value },
    });
    setToken(data.token); setStoredUser(data.user);
    showApp(data.user);
  } catch (err) {
    errEl.textContent = err.message || '登录失败';
  }
});

$('logout-btn').addEventListener('click', () => {
  setToken(null); setStoredUser(null);
  currentUser = null;
  teardownAccount();
  showLogin();
});

window.addEventListener('hashchange', route);
document.querySelectorAll('[data-icon]').forEach(el => { if (el.id === 'theme-toggle-ico') return; el.innerHTML = icon(el.dataset.icon); });

// 主题按钮点击：暗 ↔ 亮，写 localStorage
const themeBtn = document.getElementById('theme-toggle-btn');
if (themeBtn) themeBtn.addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  const next = cur === 'light' ? 'dark' : 'light';
  try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
  applyTheme(next);
});

// ---------- 版本号（登录页 + 顶栏） ----------
async function loadVersion() {
  try {
    const r = await fetch('/version.json?t=' + Date.now(), { cache: 'no-cache' });
    const data = await r.json();
    const v = data.version || '—';
    const loginEl = $('login-version');
    const headerEl = $('header-version');
    if (loginEl) loginEl.textContent = 'v' + v;
    if (headerEl) headerEl.textContent = 'v' + v;
  } catch (e) {
    const loginEl = $('login-version');
    if (loginEl) { loginEl.textContent = 'v—(读失败)'; loginEl.style.color = '#f87171'; }
  }
}

// ---------- 登录页密码 显示/隐藏 ----------
function setupTogglePwd(inputId, btnId) {
  const input = $(inputId);
  const btn = $(btnId);
  if (!input || !btn) return;
  btn.addEventListener('click', () => {
    const isHidden = input.type === 'password';
    input.type = isHidden ? 'text' : 'password';
    btn.innerHTML = isHidden ? '🙈' : '👁';
    btn.title = isHidden ? '隐藏密码' : '显示密码';
  });
}

tryRestore();
loadVersion();
setupTogglePwd('login-pass', 'toggle-login-pass');
initChangePassword();
initRegister();
