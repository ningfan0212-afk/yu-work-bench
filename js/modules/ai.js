// AI 助理：聊天 / 生图 / 视频，后端接 Agnes（对话无 key 时走规则兜底）。
// 历史持久化：localStorage 按 userId 隔离，仅保存已完成的对话/媒体，不存中间 placeholder。
import { api } from '../api.js';
import { icon, esc } from './util.js';

const SUGGESTIONS = [
  '帮我看一个申报项目进度',
  '高企认定要注意什么？',
  '专利答复审查意见有什么建议？',
  '起草一份立项报告大纲',
];
const HISTORY_MAX = 80; // 单用户最多保留消息数
const HISTORY_KEY = (uid) => 'wb:ai-history:' + uid;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function render(view, actions, ctx) {
  actions.innerHTML = '';
  let mode = 'chat';
  let busy = false;
  const userId = (ctx && ctx.user && ctx.user.userId) || 'guest';

  // 清空记录按钮
  const clearBtn = document.createElement('button');
  clearBtn.className = 'top-btn';
  clearBtn.innerHTML = '<span data-icon="trash"></span>清空记录';
  clearBtn.title = '清空当前用户的对话与生成历史';
  clearBtn.onclick = () => {
    if (busy) return;
    if (!confirm('确定清空当前用户的全部对话/生图/视频记录？此操作不可撤销。')) return;
    saveHistory(userId, []);
    log.innerHTML = '';
    addText('你好，我是你的 AI 助理。可以问我申报项目 / 政策 / 专利问题，也能帮你生成图片和视频。', 'bot');
  };
  actions.appendChild(clearBtn);
  clearBtn.querySelector('[data-icon]') && (clearBtn.querySelector('[data-icon]').innerHTML = icon('trash'));

  view.innerHTML = `
    <div class="chat">
      <div class="chat-modes" id="chat-modes">
        <button class="mode-tab active" data-mode="chat">对话</button>
        <button class="mode-tab" data-mode="image">生图</button>
        <button class="mode-tab" data-mode="video">视频</button>
      </div>
      <div class="chat-log" id="chat-log"></div>
      <div class="chat-suggest" id="chat-suggest"></div>
      <div class="chat-input">
        <input id="chat-text" placeholder="输入消息，回车发送…" />
        <button class="btn" id="chat-send">${icon('send', 'btn-ico')}发送</button>
      </div>
    </div>`;

  const log = view.querySelector('#chat-log');
  const input = view.querySelector('#chat-text');
  const send = view.querySelector('#chat-send');
  const suggest = view.querySelector('#chat-suggest');
  const modes = view.querySelector('#chat-modes');

  // 持久化辅助
  function persist() {
    const items = Array.from(log.querySelectorAll('.msg')).map((el) => {
      if (el.classList.contains('pending')) return null; // 不存临时占位
      const who = el.classList.contains('me') ? 'me' : 'bot';
      if (el.dataset.kind === 'image') return { who, kind: 'image', url: el.dataset.url, ts: el.dataset.ts || Date.now() };
      if (el.dataset.kind === 'video') return { who, kind: 'video', url: el.dataset.url, ts: el.dataset.ts || Date.now() };
      return { who, kind: 'text', text: el.textContent || '', ts: el.dataset.ts || Date.now() };
    }).filter(Boolean);
    saveHistory(userId, items);
  }

  function addText(text, who, opts) {
    const d = document.createElement('div');
    d.className = 'msg ' + who + (opts && opts.pending ? ' pending' : '');
    d.textContent = text;
    if (opts && opts.persist === false) d.dataset.persistSkip = '1';
    if (!opts || opts.persist !== false) d.dataset.ts = String(Date.now());
    log.appendChild(d);
    log.scrollTop = log.scrollHeight;
    if (!opts || opts.persist !== false) persist();
    return d;
  }
  function addBubble(pending) {
    const d = document.createElement('div');
    d.className = 'msg bot' + (pending ? ' pending' : '');
    if (!pending) d.dataset.ts = String(Date.now());
    log.appendChild(d);
    log.scrollTop = log.scrollHeight;
    return d;
  }
  function addMedia(kind, url) {
    const d = addBubble();
    d.dataset.kind = kind;
    d.dataset.url = url;
    d.dataset.ts = String(Date.now());
    if (kind === 'image') {
      const img = document.createElement('img');
      img.className = 'msg-media';
      img.src = url; img.alt = '生成的图片';
      img.onerror = () => { d.textContent = '图片加载失败：' + url; };
      d.appendChild(img);
    } else if (kind === 'video') {
      const v = document.createElement('video');
      v.className = 'msg-media';
      v.src = url; v.controls = true; v.autoplay = true; v.loop = true;
      v.onerror = () => { d.textContent = '视频加载失败：' + url; };
      d.appendChild(v);
    }
    persist();
    return d;
  }

  // 渲染历史（用户消息 + bot 文本回复 + 媒体），不渲染 placeholder
  function renderHistory() {
    const items = loadHistory(userId);
    if (!items.length) return false;
    for (const it of items) {
      if (it.kind === 'image') addMedia('image', it.url);
      else if (it.kind === 'video') addMedia('video', it.url);
      else addText(it.text || '', it.who || 'bot');
    }
    return true;
  }

  // 第一次渲染：优先历史，否则欢迎语
  const hasHistory = renderHistory();
  if (!hasHistory) addText('你好，我是你的 AI 助理。可以问我申报项目 / 政策 / 专利问题，也能帮你生成图片和视频。', 'bot');

  function renderSuggest() {
    if (mode === 'chat') {
      suggest.style.display = '';
      suggest.innerHTML = SUGGESTIONS.map(s => `<button class="chip" data-q="${esc(s)}">${esc(s)}</button>`).join('');
      suggest.querySelectorAll('.chip').forEach(c => c.onclick = () => go(c.dataset.q));
      input.placeholder = '输入消息，回车发送…';
    } else if (mode === 'image') {
      suggest.style.display = 'none';
      input.placeholder = '描述要生成的图片，例如：小鱼崽在雨中奔跑，卡通插画风';
    } else {
      suggest.style.display = 'none';
      input.placeholder = '描述要生成的视频，例如：一只猫在夕阳沙滩散步，电影感镜头';
    }
  }

  function setMode(m) {
    mode = m;
    modes.querySelectorAll('.mode-tab').forEach(t => t.classList.toggle('active', t.dataset.mode === m));
    renderSuggest();
    input.focus();
  }
  modes.querySelectorAll('.mode-tab').forEach(t => t.onclick = () => setMode(t.dataset.mode));

  renderSuggest();

  async function go(text) {
    text = (text || input.value).trim();
    if (!text || busy) return;
    addText(text, 'me');
    input.value = '';
    busy = true;
    const placeholder = addBubble(true);
    placeholder.textContent = mode === 'image' ? '生成图片中…'
      : mode === 'video' ? '视频创建中…' : '思考中…';
    try {
      if (mode === 'chat') {
        const r = await api('/ai', { method: 'POST', body: { message: text } });
        placeholder.classList.remove('pending');
        placeholder.textContent = r.reply;
        placeholder.dataset.ts = String(Date.now());
        persist();
      } else if (mode === 'image') {
        const r = await api('/image', { method: 'POST', body: { prompt: text, size: '1024x1024' } });
        if (r.error) { placeholder.classList.remove('pending'); placeholder.textContent = '生成失败：' + r.error; placeholder.dataset.ts = String(Date.now()); persist(); }
        else { placeholder.remove(); addMedia('image', r.url); }
      } else if (mode === 'video') {
        const c = await api('/video', { method: 'POST', body: { prompt: text, width: 1152, height: 768, frames: 121, fps: 24 } });
        if (c.error) { placeholder.classList.remove('pending'); placeholder.textContent = '创建失败：' + c.error; placeholder.dataset.ts = String(Date.now()); persist(); busy = false; return; }
        const videoId = c.videoId;
        let done = false, last = '';
        for (let i = 0; i < 120; i++) {
          await sleep(5000);
          let p;
          try { p = await api('/video?videoId=' + encodeURIComponent(videoId)); }
          catch (e) { continue; }
          if (p.error) { placeholder.classList.remove('pending'); placeholder.textContent = '查询失败：' + p.error; placeholder.dataset.ts = String(Date.now()); persist(); done = true; break; }
          const st = p.status, pr = p.progress || 0, url = p.url;
          const line = '视频生成中… ' + (typeof pr === 'number' ? pr + '%' : (st || ''));
          if (line !== last) { placeholder.textContent = line; last = line; }
          if (st === 'completed' || st === 'succeeded') {
            if (url) { placeholder.remove(); addMedia('video', url); done = true; break; }
          } else if (st === 'failed' || st === 'error' || st === 'cancelled') {
            placeholder.classList.remove('pending'); placeholder.textContent = '生成失败：' + (p.error || st); placeholder.dataset.ts = String(Date.now()); persist(); done = true; break;
          }
        }
        if (!done) { placeholder.classList.remove('pending'); placeholder.textContent = '生成超时，可稍后重试（任务仍在服务器运行）'; placeholder.dataset.ts = String(Date.now()); persist(); }
      }
    } catch (e) {
      placeholder.classList.remove('pending');
      placeholder.textContent = '出错了：' + (e.message || e);
      placeholder.dataset.ts = String(Date.now());
      persist();
    } finally {
      busy = false;
    }
  }
  send.onclick = () => go();
  input.onkeydown = (e) => { if (e.key === 'Enter') go(); };
  input.focus();
}

// ---- localStorage 工具（每个用户独立 key，不跨用户串味）----
function loadHistory(uid) {
  try {
    const raw = localStorage.getItem(HISTORY_KEY(uid));
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.slice(-HISTORY_MAX) : [];
  } catch (e) { return []; }
}
function saveHistory(uid, items) {
  try {
    const trimmed = items.slice(-HISTORY_MAX);
    localStorage.setItem(HISTORY_KEY(uid), JSON.stringify(trimmed));
  } catch (e) {
    // 配额满 / 隐私模式 — 静默丢弃，避免影响对话
  }
}