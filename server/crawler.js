// 小鱼崽工作台 —— 零依赖爬虫助手（仅用 Node 内置 http/https/url）
// 职责：抓取网页文本、从通知公告列表抽取条目、从单篇文章解析标题与截止日。
// 设计取舍：用正则而非 DOM 解析，零依赖；每条源可配 selectors，但默认走通用抽取，降低接入成本。
const https = require('https');
const http = require('http');
const { URL } = require('url');
const { execFile } = require('child_process');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

function fetchNative(targetUrl, timeoutMs) {
  return new Promise((resolve, reject) => {
    const tryFetch = (u, redirects) => {
      if (redirects > 5) return reject(new Error('跳转次数过多'));
      let parsed;
      try { parsed = new URL(u); } catch (e) { return reject(new Error('URL 非法')); }
      const lib = parsed.protocol === 'http:' ? http : https;
      const req = lib.get(u, {
        family: 4, // 强制 IPv4：部分政府站解析出 IPv6，容器无 IPv6 出口会 ENETUNREACH
        headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,*/*' },
        rejectUnauthorized: false,
        timeout: timeoutMs,
      }, (res) => {
        const { statusCode } = res;
        if (statusCode >= 300 && statusCode < 400 && res.headers.location) {
          res.resume();
          return tryFetch(new URL(res.headers.location, u).href, redirects + 1);
        }
        if (statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + statusCode)); }
        let data = '';
        res.setEncoding('utf8');
        res.on('data', c => {
          data += c;
          if (data.length > 8 * 1024 * 1024) { res.destroy(); reject(new Error('页面过大')); }
        });
        res.on('end', () => resolve(data));
      });
      req.on('timeout', () => { req.destroy(); reject(new Error('抓取超时')); });
      req.on('error', e => reject(e));
    };
    tryFetch(targetUrl, 0);
  });
}

function fetchCurl(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile('curl', ['-sL', '-4', '--max-time', String(Math.ceil(timeoutMs / 1000)), '-A', UA, url],
      { maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          const code = err.code !== undefined ? ` exit=${err.code}` : '';
          const detail = stderr ? String(stderr).trim().slice(0, 200) : (err.message || '');
          return reject(new Error(`curl 抓取失败${code}：${detail}`));
        }
        if (!stdout || stdout.length < 50) return reject(new Error('curl 返回为空'));
        resolve(stdout);
      });
  });
}

// 优先 Node 原生 http(s)；遇到 TLS/网络握手异常（内网 MITM 代理常见）回退 curl
// 深圳政务云（*.sz.gov.cn）对云机房 IP 的 443 做 TLS 风控，但 80 明文放行 → https 失败后降级 http 再试
function fetchText(targetUrl, timeoutMs = 12000) {
  const tryFetch = (u, useCurl) => {
    const f = useCurl ? fetchCurl : fetchNative;
    return f(u, timeoutMs).catch(err => {
      const msg = String(err && err.message || '');
      if (!useCurl && /EPROTO|SSL|TLS|ECONNRESET|bad ecpoint|certificate|ENETUNREACH|EAI_AGAIN|ETIMEDOUT|ENOTFOUND|EHOSTUNREACH/i.test(msg)) {
        return tryFetch(u, true); // 原生失败（网络/TLS）→ 走 curl 回退
      }
      if (u.startsWith('https://')) {
        return tryFetch('http://' + u.slice(8), useCurl); // https 被风控 → 降级 http 明文
      }
      throw err;
    });
  };
  return tryFetch(targetUrl, false);
}

function absoluteUrl(href, base) {
  try { return new URL(href, base).href; } catch { return null; }
}

function normUrl(u) { return (u || '').replace(/[?#].*$/, ''); }

// 通用通知抽取：抓 a 标签 → 筛"像通知"的 → 附带附近日期
function parseNotices(html, baseUrl) {
  const notices = [];
  const clean = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '');
  const re = /<a\b[^>]*?\bhref\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let mm;
  const seen = new Set();
  while ((mm = re.exec(clean)) !== null) {
    const href = mm[1];
    const label = mm[2].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
    const url = absoluteUrl(href, baseUrl);
    if (!url) continue;
    if (!label || label.length < 6 || label.length > 80) continue;
    if (!/[一-龥]/.test(label)) continue;
    if (!/(通知|申报|公示|指南|开展|关于|征集|遴选|补贴|奖励|认定|扶持|延期|延长|受理|发布|通告|开始|启动)/.test(label)) continue;
    const key = normUrl(url);
    if (seen.has(key)) continue;
    seen.add(key);
    const after = clean.slice(mm.index, mm.index + 400);
    const dm = after.match(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
    const date = dm ? `${dm[1]}-${dm[2].padStart(2, '0')}-${dm[3].padStart(2, '0')}` : '';
    notices.push({ title: label, url, date });
  }
  return notices;
}

// 粘贴链接补录（公众号 / 任意文章）：抓标题 + 截止日
function parseArticle(html) {
  let title = '';
  let m = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
  if (m) title = m[1].trim();
  if (!title) {
    m = html.match(/<title>([^<]+)<\/title>/i);
    if (m) title = m[1].replace(/\s*[-_|].*$/, '').trim();
  }
  const txt = html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ');
  let due = '';
  const fullDate = /(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/;
  const monthDay = /(\d{1,2})\s*月\s*(\d{1,2})\s*日?/;
  const deadlinePhrase = /(?:截止|申报截止|受理截止|报名截止|办理截止|截止到|截至|受理至|申报至)/;
  const context = txt.match(new RegExp(deadlinePhrase.source + '[^\\n]{0,40}'))?.[0] || '';
  const dm = context.match(fullDate) || txt.match(new RegExp(fullDate.source + '[^\\n]{0,12}(?:前|之前|止|截止|办理)'));
  if (dm) due = `${dm[1]}-${dm[2].padStart(2, '0')}-${dm[3].padStart(2, '0')}`;
  else {
    const mdContext = context || txt.match(new RegExp(monthDay.source + '[^\\n]{0,12}(?:前|之前|止|截止|办理)'))?.[0] || '';
    const dm2 = mdContext.match(monthDay);
    if (dm2) due = `${new Date().getFullYear()}-${dm2[1].padStart(2, '0')}-${dm2[2].padStart(2, '0')}`;
  }
  return { title, due };
}

module.exports = { fetchText, parseNotices, parseArticle, normUrl };
