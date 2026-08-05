// AI 助理：聊天界面，后端当前为规则示例回复，预留真实大模型接口。
import { api } from '../api.js';
import { icon } from './util.js';

const SUGGESTIONS = [
  '帮我看一个申报项目进度',
  '高企认定要注意什么？',
  '专利答复审查意见有什么建议？',
  '起草一份立项报告大纲',
];

export async function render(view, actions, ctx) {
  actions.innerHTML = '';
  view.innerHTML = `
    <div class="chat">
      <div class="chat-log" id="chat-log"></div>
      <div class="chat-suggest" id="chat-suggest">
        ${SUGGESTIONS.map(s => `<button class="chip" data-q="${esc(s)}">${esc(s)}</button>`).join('')}
      </div>
      <div class="chat-input">
        <input id="chat-text" placeholder="输入消息，回车发送…" />
        <button class="btn" id="chat-send">${icon('send', 'btn-ico')}发送</button>
      </div>
    </div>`;

  const log = view.querySelector('#chat-log');
  const input = view.querySelector('#chat-text');
  const send = view.querySelector('#chat-send');
  const suggest = view.querySelector('#chat-suggest');

  function addMsg(text, who) {
    const d = document.createElement('div');
    d.className = 'msg ' + who;
    d.textContent = text;
    log.appendChild(d);
    log.scrollTop = log.scrollHeight;
  }
  addMsg('你好，我是你的 AI 助理。可以问我关于申报项目、政策、专利、文档撰写等问题。（当前为示例模式，后续可接入真实大模型）', 'bot');

  async function go(text) {
    text = (text || input.value).trim();
    if (!text) return;
    addMsg(text, 'me');
    input.value = '';
    try {
      const r = await api('/ai', { method: 'POST', body: { message: text } });
      addMsg(r.reply, 'bot');
    } catch (e) {
      addMsg('出错了：' + (e.message || e), 'bot');
    }
  }
  send.onclick = () => go();
  input.onkeydown = (e) => { if (e.key === 'Enter') go(); };
  suggest.querySelectorAll('.chip').forEach(c => c.onclick = () => go(c.dataset.q));
  input.focus();
}
