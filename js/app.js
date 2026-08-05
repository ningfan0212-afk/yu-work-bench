// 主程序：登录态、hash 路由分发、导航激活、登出。
import { api, getToken, setToken, getStoredUser, setStoredUser } from './api.js';
import { icon, esc } from './modules/util.js';
import * as projects from './modules/projects.js';
import * as policies from './modules/policies.js';
import * as ip from './modules/ip.js';
import * as links from './modules/links.js';
import * as ai from './modules/ai.js';
import * as docs from './modules/docs.js';
import * as tracking from './modules/tracking.js';
import * as sources from './modules/sources.js';

const ROUTES = {
  projects: { title: '项目进度', mod: projects },
  tracking: { title: '项目追踪', mod: tracking },
  sources: { title: '数据源', mod: sources },
  policies: { title: '每日新闻', mod: policies },
  ip: { title: '知识产权', mod: ip },
  links: { title: '常用网站', mod: links },
  ai: { title: 'AI助理', mod: ai },
  docs: { title: '文档管理', mod: docs },
};

const $ = (id) => document.getElementById(id);
const loginView = $('login-view');
const appView = $('app-view');
const view = $('view');
const viewTitle = $('view-title');
const viewActions = $('view-actions');
const nav = $('nav');

let currentUser = null;

function showError(el, err) {
  el.innerHTML = '<div class="empty">加载失败：' + (err && err.message ? err.message : err) + '</div>';
}
function showLogin() {
  appView.classList.add('hidden');
  loginView.classList.remove('hidden');
}
function showApp(user) {
  currentUser = user;
  loginView.classList.add('hidden');
  appView.classList.remove('hidden');
  const name = user.displayName || user.username || '用户';
  $('user-box').innerHTML = '<span class="avatar">' + esc(name.slice(0, 1)) + '</span><span>' + esc(name) + '（' + esc(user.role || 'user') + '）</span>';
  route();
}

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
  const key = (location.hash.replace('#/', '') || 'projects');
  const r = ROUTES[key] || ROUTES.projects;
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
  showLogin();
});

window.addEventListener('hashchange', route);
document.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = icon(el.dataset.icon); });
tryRestore();
