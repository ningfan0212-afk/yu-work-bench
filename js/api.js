// 前端与后端通信的薄封装：管理令牌、自动附带 Authorization、统一错误处理与冷启动重试。
const TOKEN_KEY = 'wb_token';
const USER_KEY = 'wb_user';

const RETRY_STATUS = new Set([502, 503, 504]);
const RETRY_DELAY_MS = [1000, 2500];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function getToken() { return localStorage.getItem(TOKEN_KEY); }
export function setToken(t) { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); }
export function getStoredUser() {
  try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); } catch (e) { return null; }
}
export function setStoredUser(u) { u ? localStorage.setItem(USER_KEY, JSON.stringify(u)) : localStorage.removeItem(USER_KEY); }

function describeError(status) {
  if (status === 503 || status === 502 || status === 504) return '服务正在唤醒，请稍候再试';
  if (status === 401) return '登录已失效，请重新登录';
  if (status === 403) return '没有权限';
  if (status === 404) return '资源不存在';
  if (status >= 500) return '服务器开小差，请稍后再试';
  return null;
}

async function doFetch(path, opts, headers) {
  let res;
  const sendBody = (opts.body != null && typeof opts.body === 'object') ? JSON.stringify(opts.body) : opts.body;
  try {
    res = await fetch('/api' + path, { method: opts.method || 'GET', headers, body: sendBody });
  } catch (e) {
    throw new Error('无法连接服务器，请检查网络');
  }
  let data = {};
  try { data = await res.json(); } catch (e) { /* 非 JSON */ }
  return { res, data };
}

export async function api(path, opts = {}) {
  const headers = Object.assign({}, opts.headers || {});
  const tk = getToken();
  if (tk) headers['Authorization'] = 'Bearer ' + tk;
  if (opts.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';

  const method = (opts.method || 'GET').toUpperCase();
  const isRead = method === 'GET' || method === 'HEAD';

  let lastErr;
  for (let attempt = 0; attempt <= RETRY_DELAY_MS.length; attempt++) {
    const { res, data } = await doFetch(path, opts, headers);
    if (res.status === 401) {
      // 登录接口的 401 是凭证错，不要清 token；其他路径才视为登录失效
      if (!path.startsWith('/login')) { setToken(null); setStoredUser(null); }
      throw new Error((data && data.error) || describeError(res.status) || '登录已失效，请重新登录');
    }
    if (res.ok) return data;
    lastErr = new Error(data.error || describeError(res.status) || ('请求失败 (' + res.status + ')'));
    const maxAttempt = isRead ? RETRY_DELAY_MS.length : 0;
    if (RETRY_STATUS.has(res.status) && attempt < maxAttempt) { await sleep(RETRY_DELAY_MS[attempt]); continue; }
    throw lastErr;
  }
  throw lastErr;
}
