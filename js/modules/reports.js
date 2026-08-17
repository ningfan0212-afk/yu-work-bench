import { api, getToken } from '../api.js';
import { icon, esc, openModal, confirmDialog, toast } from './util.js';

const state = {
  mode: 'projects',
  projects: [],
  templates: [],
  currentProject: null,
  currentInstance: null,
  currentTemplatePreview: null,
  wpsEditor: null,
  selectedInstanceIds: new Set(),
  instanceFilter: 'all',
  lastDownloadedTemplateName: '',
};

const BODY_PLACEHOLDER_TEXT = '{{生成正文}}';

const REPORT_FIELDS = [
  { key: '项目名称', label: '项目名称' },
  { key: '部门名称', label: '部门名称' },
  { key: '项目负责人', label: '项目负责人' },
  { key: '项目日期', label: '项目日期', type: 'date' },
  { key: '报告编号', label: '报告编号' },
  { key: '报告编写', label: '报告编写' },
  { key: '总经理审批意见', label: '总经理审批意见', type: 'textarea' },
  { key: '签字', label: '签字' },
];

const FIELD_ALIASES = {
  '负责人': '项目负责人',
  '立项日期': '项目日期',
  '日期': '项目日期',
  '负责部门': '部门名称',
};

const MANUAL_AFTER_DOWNLOAD_FIELDS = new Set(['签字', '部门名称', '项目日期']);

const COVER_FIELDS = [
  { key: '__logo', label: '商标', type: 'image' },
  { key: '公司名称', label: '公司名称' },
  { key: '立项报告名称', label: '立项报告名称' },
];

function fmtDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const RPT_LOCAL_DRAFT_PREFIX = 'rpt-local-draft:';

function rptLocalDraftKey(id) {
  return RPT_LOCAL_DRAFT_PREFIX + String(id || '');
}

function readRptLocalDraft(id) {
  if (!id) return null;
  try {
    const raw = localStorage.getItem(rptLocalDraftKey(id));
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function writeRptLocalDraft(inst, payload) {
  if (!inst || !inst.id || !payload) return null;
  const draft = { savedAt: Date.now(), serverUpdatedAt: inst.updatedAt || 0, payload };
  try {
    localStorage.setItem(rptLocalDraftKey(inst.id), JSON.stringify(draft));
    return draft;
  } catch (e) {
    return null;
  }
}

function clearRptLocalDraft(id) {
  if (!id) return;
  try { localStorage.removeItem(rptLocalDraftKey(id)); } catch (e) {}
}

function applyRptLocalDraft(root, draft) {
  const payload = draft && draft.payload;
  if (!payload) return;
  const values = payload.homeValues || {};
  const input = root.querySelector('#rpt-input-content');
  const generated = root.querySelector('#rpt-generated-content');
  if (input) input.value = values.__inputContent || '';
  if (generated) generated.value = values.__generatedContent || '';
  root.querySelectorAll('[data-section]').forEach(el => {
    const idx = parseInt(el.dataset.section, 10);
    el.value = Array.isArray(payload.sectionContents) ? (payload.sectionContents[idx] || '') : '';
  });
}

function setupRptLocalDraft(root, inst) {
  const status = root.querySelector('#rpt-local-draft-status');
  let timer = null;
  const save = () => {
    const draft = writeRptLocalDraft(inst, collectInstancePayload(root, inst));
    if (status && draft) status.textContent = '本地草稿已保存 ' + fmtDate(draft.savedAt);
  };
  root.querySelectorAll('#rpt-input-content,#rpt-generated-content,[data-section]').forEach(el => {
    el.addEventListener('input', () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(save, 700);
      if (status) status.textContent = '正在保存本地草稿...';
    });
  });
  const draft = readRptLocalDraft(inst.id);
  if (draft && draft.savedAt > (inst.updatedAt || 0)) {
    const notice = root.querySelector('#rpt-local-draft-notice');
    if (notice) {
      notice.innerHTML = '<div class="rpt-local-draft"><span>发现一份更新的本地草稿（' + esc(fmtDate(draft.savedAt)) + '）。</span><button class="btn ghost sm" id="rpt-restore-local-draft">恢复本地草稿</button><button class="btn ghost sm" id="rpt-ignore-local-draft">使用服务器版本</button></div>';
      notice.querySelector('#rpt-restore-local-draft').onclick = () => {
        applyRptLocalDraft(root, draft);
        notice.innerHTML = '';
        if (status) status.textContent = '已恢复本地草稿 ' + fmtDate(draft.savedAt);
      };
      notice.querySelector('#rpt-ignore-local-draft').onclick = () => {
        clearRptLocalDraft(inst.id);
        notice.innerHTML = '';
        if (status) status.textContent = '已使用服务器版本';
      };
    }
  }
}

function isRptLocalDesktop() {
  return ['127.0.0.1', 'localhost'].includes(window.location.hostname);
}

async function downloadReportTemplate(id) {
  const headers = {};
  const tk = getToken();
  if (tk) headers.Authorization = 'Bearer ' + tk;
  const res = await fetch('/api/reports/' + encodeURIComponent(id) + '/template-file', { headers });
  if (!res.ok) {
    let data = {};
    try { data = await res.json(); } catch (e) {}
    throw new Error(data.error || '模板下载失败');
  }
  const blob = await res.blob();
  const cd = res.headers.get('Content-Disposition') || '';
  const m = cd.match(/filename\*=UTF-8''([^;]+)/i);
  const name = m ? decodeURIComponent(m[1]) : '立项报告模板.docx';
  state.lastDownloadedTemplateName = name;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function readDocxAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error('读取模板失败'));
    reader.readAsDataURL(file);
  });
}

async function pickDocxFile(preferredName) {
  if (window.showOpenFilePicker) {
    const handles = await window.showOpenFilePicker({
      multiple: false,
      excludeAcceptAllOption: true,
      id: 'report-template-sync',
      startIn: 'downloads',
      types: [
        {
          description: 'Word 模板',
          accept: {
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
          },
        },
      ],
    });
    const file = handles && handles[0] ? await handles[0].getFile() : null;
    if (file) return file;
  }

  return await new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.docx';
    if (preferredName) input.setAttribute('data-preferred-name', preferredName);
    input.onchange = () => resolve(input.files && input.files[0] ? input.files[0] : null);
    input.click();
  });
}

function insertPointPanelHtml() {
  const localDesktop = isRptLocalDesktop();
  const help = localDesktop
    ? '这里用于处理模板里的固定内容和正文插入位置。你在本地改好模板后，点击“预设同步”，系统会重新读取模板内容和 {{生成正文}} 的位置。'
    : '这里用于处理模板里的固定内容和正文插入位置。先点“模板预设置”把模板下载到本地修改，改好后再点“预设同步”把最新版模板同步回工作台。';
  return '' +
    '<div class="rpt-panel">' +
      '<h3>模板修订</h3>' +
      '<div class="rpt-project-note">' + help + '</div>' +
      '<div class="rpt-card-actions">' +
        '<button class="btn ghost sm" id="rpt-open-current-template-wps">' + icon('edit') + '模板预设置</button>' +
        (localDesktop
          ? '<button class="btn primary sm" id="rpt-sync-current-template-wps">' + icon('rotateCcw') + '预设同步</button>'
          : '<button class="btn primary sm" id="rpt-sync-current-template-wps">' + icon('rotateCcw') + '预设同步</button>') +
        '<button class="btn ghost sm" id="rpt-copy-body-placeholder">' + icon('fileText') + '一键复制提示词</button>' +
      '</div>' +
      '<div class="rpt-placeholder-box">' +
        '<div class="rpt-placeholder-head"><strong>正文插入位置提示</strong></div>' +
        '<div class="rpt-placeholder-tip">请把下面这句话完整复制到 Word 模板里，需要插入 AI 正文的位置。</div>' +
        '<div class="rpt-placeholder-code">' + esc(BODY_PLACEHOLDER_TEXT) + '</div>' +
      '</div>' +
    '</div>';
}

function statusChip(status) {
  const map = {
    '草稿': 'blue',
    '编排中': 'orange',
    '待确认': 'violet',
    '已定稿': 'green',
  };
  return '<span class="src-type" style="--c:' + ({
    blue: '#3b82f6',
    orange: '#f59e0b',
    violet: '#8b5cf6',
    green: '#22c55e',
  }[map[status] || 'blue']) + '">' + esc(status || '草稿') + '</span>';
}

function templateNameById(id) {
  const t = state.templates.find(x => x.id === id);
  return t ? t.name : '模板已删除';
}

function ensureModuleStyles(root) {
  if (document.getElementById('reports-v2-style')) return;
  const style = document.createElement('style');
  style.id = 'reports-v2-style';
  style.textContent = `
    .rpt-shell{display:flex;flex-direction:column;gap:16px}
    .rpt-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
    .rpt-toolbar-left,.rpt-toolbar-right{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .rpt-breadcrumb{font-size:12px;color:var(--muted)}
    .rpt-search{min-width:240px;padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:var(--panel);color:var(--text);font-size:13px}
    .rpt-card-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px}
    .rpt-project-card,.rpt-instance-card,.rpt-template-card{background:var(--panel);border:1px solid var(--border);border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:12px}
    .rpt-card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
    .rpt-title-row{display:flex;align-items:flex-start;gap:6px}
    .rpt-title-row .rpt-title{min-width:0}
    .rpt-company{font-size:12px;color:var(--muted);margin-bottom:4px}
    .rpt-title{font-size:18px;font-weight:700;color:var(--text);line-height:1.35}
    .rpt-meta{font-size:12px;color:var(--muted)}
    .rpt-chip-row,.rpt-card-actions,.rpt-instance-tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .rpt-chip{font-size:12px;color:var(--muted-2);background:var(--panel-2);border:1px solid var(--border);padding:4px 10px;border-radius:999px}
    .rpt-card-actions .btn,.rpt-card-actions .icon-btn{flex:none}
    .rpt-project-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}
    .rpt-project-head .src-name{font-size:22px}
    .rpt-project-note{font-size:13px;color:var(--muted)}
    .rpt-project-list-tools{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-top:2px}
    .rpt-instance-card.selected{border-color:var(--accent);box-shadow:0 0 0 1px rgba(99,102,241,.22) inset}
    .rpt-check{display:inline-flex;align-items:center;gap:8px;font-size:13px;color:var(--muted)}
    .rpt-check input{accent-color:var(--accent)}
    .rpt-section-layout{display:grid;grid-template-columns:minmax(260px,320px) minmax(0,1fr);gap:16px;align-items:start}
    .rpt-side-col,.rpt-main-col{display:flex;flex-direction:column;gap:14px}
    .rpt-panel{background:var(--panel);border:1px solid var(--border);border-radius:14px;padding:14px}
    .rpt-panel h3{margin:0 0 10px;font-size:15px}
    .rpt-placeholder-box{margin:12px 0 14px;padding:12px;border:1px solid rgba(99,102,241,.38);border-radius:12px;background:rgba(99,102,241,.08)}
    .rpt-placeholder-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:8px}
    .rpt-placeholder-head strong{font-size:13px;color:var(--text)}
    .rpt-placeholder-tip{font-size:12px;line-height:1.6;color:#cbd5e1;margin-bottom:8px}
    .rpt-placeholder-code{padding:10px 12px;border-radius:10px;background:#111827;border:1px dashed rgba(148,163,184,.35);font-size:15px;font-weight:700;letter-spacing:0;color:#f8fafc;user-select:all}
    .rpt-workflow{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
    .rpt-work-step{display:flex;gap:10px;align-items:flex-start;background:var(--panel);border:1px solid var(--border);border-radius:12px;padding:12px}
    .rpt-work-step b{display:grid;place-items:center;flex:0 0 24px;width:24px;height:24px;border-radius:999px;background:rgba(99,102,241,.16);color:var(--accent);font-size:12px}
    .rpt-work-step strong{display:block;font-size:13px;color:var(--text);margin-bottom:3px}
    .rpt-work-step span{display:block;font-size:12px;color:var(--muted);line-height:1.45}
    .rpt-info-list{display:flex;flex-direction:column;gap:10px}
    .rpt-info-item{padding:10px 12px;background:var(--panel-2);border:1px solid var(--border);border-radius:10px}
    .rpt-info-item b{display:block;font-size:12px;color:var(--muted);margin-bottom:6px}
    .rpt-home-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px}
    .rpt-home-field{display:flex;flex-direction:column;gap:6px}
    .rpt-home-field span{font-size:12px;color:var(--muted)}
    .rpt-home-field input,.rpt-home-field textarea,.rpt-section-input textarea,.rpt-instance-name{width:100%;background:var(--panel-2);border:1px solid var(--border);border-radius:10px;color:var(--text);padding:10px 12px;font-size:13px;font-family:inherit;outline:none}
    .rpt-home-field textarea,.rpt-section-input textarea{resize:vertical}
    .rpt-home-field input:focus,.rpt-home-field textarea:focus,.rpt-section-input textarea:focus,.rpt-instance-name:focus{border-color:var(--accent);box-shadow:0 0 0 3px rgba(99,102,241,.18)}
    .rpt-section-block{border:1px solid var(--border);border-radius:12px;overflow:hidden;background:var(--panel)}
    .rpt-section-top{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;background:var(--panel-2);border-bottom:1px solid var(--border);flex-wrap:wrap}
    .rpt-section-top strong{font-size:14px;color:var(--text)}
    .rpt-section-body{display:grid;grid-template-columns:1fr;gap:12px;padding:12px}
    .rpt-section-preview,.rpt-section-input{display:flex;flex-direction:column;gap:8px}
    .rpt-section-preview .label,.rpt-section-input .label{font-size:12px;color:var(--muted)}
    .rpt-section-preview-box{background:var(--panel-2);border:1px solid var(--border);border-radius:10px;padding:10px 12px;font-size:12.5px;color:var(--muted);line-height:1.6;max-height:82px;overflow:auto}
    .rpt-history-list{display:flex;flex-direction:column;gap:8px}
    .rpt-history-item{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:var(--panel-2);flex-wrap:wrap}
    .rpt-history-item .meta{font-size:12px;color:var(--muted)}
    .rpt-download-zone{display:flex;flex-direction:column;gap:12px}
    .rpt-latest-file{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;align-items:center;padding:14px;border:1px solid rgba(99,102,241,.45);border-radius:12px;background:linear-gradient(180deg,rgba(99,102,241,.16),rgba(99,102,241,.06))}
    .rpt-latest-kicker,.rpt-file-kicker{font-size:12px;color:var(--muted);margin-bottom:4px}
    .rpt-latest-name,.rpt-file-name{font-size:14px;color:var(--text);font-weight:700;line-height:1.35;overflow-wrap:anywhere}
    .rpt-latest-meta,.rpt-file-meta{font-size:12px;color:var(--muted);margin-top:6px}
    .rpt-file-list{display:flex;flex-direction:column;gap:8px}
    .rpt-file-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;align-items:center;padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:var(--panel-2)}
    .rpt-file-row.is-latest{border-color:rgba(99,102,241,.4)}
    .rpt-preview-wrap{display:flex;flex-direction:column;gap:16px;align-items:center;width:100%}
    .rpt-preview-page{width:min(100%,794px);min-height:1123px;background:#fff;color:#111827;border-radius:4px;box-shadow:0 20px 60px rgba(0,0,0,.28);padding:72px 76px;font-family:"SimSun","Songti SC",serif;line-height:1.85}
    .rpt-preview-page h2{margin:0 0 22px;text-align:center;font-size:22px;color:#111827}
    .rpt-preview-page h3{margin:20px 0 8px;font-size:16px;color:#111827}
    .rpt-preview-page p{margin:0 0 10px;font-size:14px;color:#111827;white-space:pre-wrap}
    .rpt-preview-meta{width:min(100%,794px);display:flex;justify-content:space-between;gap:10px;color:var(--muted);font-size:12px}
    .rpt-preview-fields{display:grid;grid-template-columns:1fr 1fr;gap:8px 20px;margin-bottom:18px;font-size:14px}
    .rpt-preview-fields b{font-weight:700}
    .rpt-real-preview{width:min(100%,980px);height:clamp(520px,calc(100vh - 190px),1100px);min-height:520px;border:1px solid var(--border);border-radius:12px;background:#111827;overflow-y:auto;overflow-x:hidden;scrollbar-gutter:stable;box-shadow:0 20px 60px rgba(0,0,0,.28)}
    .rpt-real-preview iframe{width:100%;height:100%;border:0;background:#fff}
    .rpt-preview-pages{display:flex;flex-direction:column;align-items:center;gap:14px;width:100%;min-height:max-content;box-sizing:border-box;padding:18px 14px 42px;background:#d9dde3}
    .rpt-preview-pages img{display:block;width:min(100%,900px);max-width:100%;height:auto;background:#fff;box-shadow:0 10px 30px rgba(0,0,0,.3)}
    .rpt-pages-status{margin:auto;padding:18px 22px;border:1px solid rgba(15,23,42,.16);border-radius:8px;background:#fff;color:#475569;line-height:1.65;text-align:center}
    .rpt-wps-frame{width:100%;height:calc(100vh - 132px);min-height:720px;border:1px solid var(--border);border-radius:12px;background:#fff;overflow:hidden}
    .rpt-wps-frame iframe{width:100%;height:100%;border:0;background:#fff}
    .rpt-preview-loading{width:min(100%,980px);padding:18px;border:1px solid var(--border);border-radius:12px;background:var(--panel);color:var(--muted);line-height:1.7}
    .rpt-preview-status{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;width:min(100%,980px);padding:10px 14px;border:1px solid var(--border);border-radius:10px;background:var(--panel);font-size:12px;color:var(--muted)}
    .rpt-preview-status strong{color:var(--text)}
    .rpt-instance-filter{min-width:150px;padding:8px 10px;border:1px solid var(--border);border-radius:9px;background:var(--panel-2);color:var(--text);font:inherit}
    .rpt-preview-edit-layout{display:grid;grid-template-columns:minmax(0,1fr) minmax(320px,390px);gap:14px;align-items:start}
    .rpt-preview-edit-layout .rpt-preview-wrap{align-items:stretch}
    .rpt-preview-edit-layout .rpt-real-preview,.rpt-preview-edit-layout .rpt-preview-loading{width:100%}
    .rpt-preview-edit-panel{position:sticky;top:12px;display:flex;flex-direction:column;gap:12px;background:var(--panel);border:1px solid var(--border);border-radius:14px;padding:14px;max-height:calc(100vh - 160px);overflow:auto}
    .rpt-preview-edit-panel h3{margin:0;font-size:15px}
    .rpt-preview-edit-note{font-size:12px;color:var(--muted);line-height:1.55}
    .rpt-preview-edit-panel .rpt-compose-textarea{min-height:280px}
    .rpt-progress{display:none;gap:10px;align-items:center;padding:12px 14px;border:1px solid rgba(99,102,241,.35);border-radius:12px;background:rgba(99,102,241,.08)}
    .rpt-progress.show{display:flex}
    .rpt-progress-main{flex:1;min-width:180px;display:flex;flex-direction:column;gap:7px}
    .rpt-progress-label{font-size:13px;color:var(--text);font-weight:600}
    .rpt-progress-track{height:8px;border-radius:999px;background:rgba(148,163,184,.18);overflow:hidden}
    .rpt-progress-fill{width:var(--pct,0%);height:100%;border-radius:999px;background:linear-gradient(90deg,var(--accent),#22c55e);transition:width .25s ease}
    .rpt-progress-num{font-size:12px;color:var(--muted);min-width:42px;text-align:right}
    .rpt-fixed-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px}
    .rpt-field{display:flex;flex-direction:column;gap:6px}
    .rpt-field span{font-size:12px;color:var(--muted)}
    .rpt-field-hint{font-size:12px;color:var(--muted);line-height:1.45}
    .rpt-field input,.rpt-field textarea,.rpt-compose-textarea{width:100%;background:var(--panel-2);border:1px solid var(--border);border-radius:10px;color:var(--text);padding:10px 12px;font-size:13px;font-family:inherit;outline:none}
    .rpt-period-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
    .rpt-period-grid label{display:flex;flex-direction:column;gap:5px}
    .rpt-period-grid em{font-style:normal;font-size:11px;color:var(--muted)}
    .rpt-field textarea,.rpt-compose-textarea{resize:vertical}
    .rpt-field input:focus,.rpt-field textarea:focus,.rpt-compose-textarea:focus{border-color:var(--accent);box-shadow:0 0 0 3px rgba(99,102,241,.18)}
    .rpt-compose-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px}
    .rpt-compose-col{display:flex;flex-direction:column;gap:10px}
    .rpt-compose-head{display:flex;align-items:center;justify-content:space-between;gap:10px}
    .rpt-compose-head h3{margin:0;font-size:15px}
    .rpt-compose-textarea{min-height:420px;line-height:1.65}
    .rpt-compose-textarea.generated{background:rgba(34,197,94,.06);border-color:rgba(34,197,94,.35)}
    .rpt-history-empty{font-size:13px;color:var(--muted);padding:8px 2px}
    .rpt-local-draft{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 12px;border:1px solid rgba(245,158,11,.38);border-radius:10px;background:rgba(245,158,11,.08);color:var(--text);font-size:12px}
    .rpt-local-draft-status{font-size:12px;color:var(--muted);min-height:18px}
    .rpt-empty{padding:48px 20px}
    .rpt-empty .empty-title{margin-bottom:8px}
    @media (max-width:920px){
      .rpt-workflow{grid-template-columns:1fr}
      .rpt-section-layout{grid-template-columns:1fr}
      .rpt-section-body{grid-template-columns:1fr}
      .rpt-latest-file,.rpt-file-row{grid-template-columns:1fr}
      .rpt-preview-page{min-height:auto;padding:28px 22px}
      .rpt-preview-fields{grid-template-columns:1fr}
      .rpt-compose-grid{grid-template-columns:1fr}
      .rpt-preview-edit-layout{grid-template-columns:1fr}
      .rpt-preview-edit-panel{position:static;max-height:none}
      .rpt-real-preview{height:calc(100vh - 150px);min-height:420px;border-radius:8px}
      .rpt-preview-pages{padding:12px 8px 28px;gap:10px}
    }
  `;
  document.head.appendChild(style);
}

let rptProgressTimer = null;

function progressHtml() {
  return '' +
    '<div class="rpt-progress" id="rpt-progress" aria-live="polite">' +
      '<div class="rpt-progress-main">' +
        '<div class="rpt-progress-label" id="rpt-progress-label">准备中...</div>' +
        '<div class="rpt-progress-track"><div class="rpt-progress-fill" id="rpt-progress-fill"></div></div>' +
      '</div>' +
      '<div class="rpt-progress-num" id="rpt-progress-num">0%</div>' +
    '</div>';
}

function ensureRptProgress(root) {
  let box = root.querySelector('#rpt-progress');
  if (!box) {
    root.insertAdjacentHTML('afterbegin', progressHtml());
    box = root.querySelector('#rpt-progress');
  }
  return box;
}

function updateRptProgress(root, label, pct) {
  const box = ensureRptProgress(root);
  const safePct = Math.max(0, Math.min(100, Math.round(pct)));
  const labelEl = root.querySelector('#rpt-progress-label');
  const fillEl = root.querySelector('#rpt-progress-fill');
  const numEl = root.querySelector('#rpt-progress-num');
  box.classList.add('show');
  if (labelEl) labelEl.textContent = label;
  if (fillEl) fillEl.style.setProperty('--pct', safePct + '%');
  if (numEl) numEl.textContent = safePct + '%';
}

function startRptProgress(root, label) {
  if (rptProgressTimer) clearInterval(rptProgressTimer);
  let pct = 8;
  updateRptProgress(root, label, pct);
  rptProgressTimer = setInterval(() => {
    pct = Math.min(92, pct + Math.max(2, Math.round((92 - pct) * 0.12)));
    updateRptProgress(root, label, pct);
  }, 360);
  return {
    done(doneLabel) {
      if (rptProgressTimer) clearInterval(rptProgressTimer);
      rptProgressTimer = null;
      updateRptProgress(root, doneLabel || '已完成', 100);
    },
    fail(failLabel) {
      if (rptProgressTimer) clearInterval(rptProgressTimer);
      rptProgressTimer = null;
      updateRptProgress(root, failLabel || '处理失败', 100);
      const box = root.querySelector('#rpt-progress');
      if (box) box.classList.remove('show');
    },
  };
}

function summaryCards() {
  const instances = state.projects.reduce((acc, p) => acc.concat(Object.entries(p.statusCounts || {}).map(([k, v]) => ({ k, v }))), []);
  const totalInstances = state.projects.reduce((sum, p) => sum + (p.instanceCount || 0), 0);
  const totalPending = instances.filter(x => x.k === '待确认').reduce((sum, x) => sum + x.v, 0);
  const totalFinal = instances.filter(x => x.k === '已定稿').reduce((sum, x) => sum + x.v, 0);
  return '' +
    '<div class="src-summary">' +
      '<div class="sum-card blue"><div class="sum-n">' + state.projects.length + '</div><div class="sum-l">项目总数</div></div>' +
      '<div class="sum-card green"><div class="sum-n">' + totalInstances + '</div><div class="sum-l">报告实例</div></div>' +
      '<div class="sum-card purple"><div class="sum-n">' + totalPending + '</div><div class="sum-l">待确认</div></div>' +
      '<div class="sum-card red"><div class="sum-n">' + totalFinal + '</div><div class="sum-l">已定稿</div></div>' +
    '</div>';
}

function projectCardHtml(p) {
  const counts = p.statusCounts || {};
  return '' +
    '<div class="rpt-project-card">' +
      '<div class="rpt-card-head">' +
        '<div>' +
          '<div class="rpt-company">' + esc(p.company || '') + '</div>' +
          '<div class="rpt-title">' + esc(p.name || '未命名项目') + '</div>' +
          '<div class="rpt-meta">最近更新：' + fmtDate(p.updatedAt) + '</div>' +
        '</div>' +
        '<span class="rpt-chip">' + (p.instanceCount || 0) + ' 份报告</span>' +
      '</div>' +
      (p.note ? '<div class="rpt-project-note">' + esc(p.note) + '</div>' : '') +
      '<div class="rpt-chip-row">' +
        '<span class="rpt-chip">草稿 ' + (counts['草稿'] || 0) + '</span>' +
        '<span class="rpt-chip">编排中 ' + (counts['编排中'] || 0) + '</span>' +
        '<span class="rpt-chip">待确认 ' + (counts['待确认'] || 0) + '</span>' +
        '<span class="rpt-chip">已定稿 ' + (counts['已定稿'] || 0) + '</span>' +
      '</div>' +
      '<div class="rpt-card-actions">' +
        '<button class="btn primary sm" data-open-project="' + esc(p.id) + '">' + icon('briefcase') + '进入项目</button>' +
        '<button class="btn ghost sm" data-new-instance="' + esc(p.id) + '">' + icon('plus') + '新建立项</button>' +
        '<button class="icon-btn" title="编辑项目" data-edit-project="' + esc(p.id) + '">' + icon('edit') + '</button>' +
        '<button class="icon-btn danger" title="删除项目" data-del-project="' + esc(p.id) + '">' + icon('trash') + '</button>' +
      '</div>' +
    '</div>';
}

function templateCardHtml(t) {
  return '' +
    '<div class="rpt-template-card">' +
      '<div class="rpt-card-head">' +
        '<div>' +
          '<div class="rpt-title">' + esc(t.name || '未命名模板') + '</div>' +
          '<div class="rpt-meta">更新于 ' + fmtDate(t.updatedAt) + '</div>' +
        '</div>' +
        '<span class="rpt-chip">' + (t.fieldCount || 0) + ' 字段</span>' +
      '</div>' +
      (t.note ? '<div class="rpt-project-note">' + esc(t.note) + '</div>' : '') +
      '<div class="rpt-chip-row">' +
        '<span class="rpt-chip">累计生成 ' + (t.historyCount || 0) + ' 次</span>' +
        '<span class="rpt-chip">正文占位符：' + (t.bodyPlaceholder ? '已配置 ' + esc(t.bodyPlaceholder) : '未配置') + '</span>' +
      '</div>' +
      '<div class="rpt-card-actions">' +
        (state.currentProject ? '<button class="btn primary sm" data-use-template="' + esc(t.id) + '">' + icon('plus') + '用于当前项目</button>' : '') +
        '<button class="icon-btn" title="重命名模板" data-edit-template="' + esc(t.id) + '">' + icon('edit') + '</button>' +
        '<button class="icon-btn danger" title="删除模板" data-del-template="' + esc(t.id) + '">' + icon('trash') + '</button>' +
      '</div>' +
    '</div>';
}

function instanceCardHtml(inst) {
  return '' +
    '<div class="rpt-instance-card' + (state.selectedInstanceIds.has(inst.id) ? ' selected' : '') + '">' +
      '<div class="rpt-card-head">' +
        '<div>' +
          '<div class="rpt-company">模板：' + esc(inst.templateName || '') + '</div>' +
          '<div class="rpt-title-row"><div class="rpt-title">' + esc(inst.name || '未命名立项') + '</div><button class="icon-btn sm" title="修改报告名称" data-rename-instance="' + esc(inst.id) + '">' + icon('edit') + '</button></div>' +
          '<div class="rpt-meta">最近更新：' + fmtDate(inst.updatedAt) + '</div>' +
        '</div>' +
        statusChip(inst.status) +
      '</div>' +
      '<div class="rpt-instance-tools">' +
        '<label class="rpt-check"><input type="checkbox" data-select-instance="' + esc(inst.id) + '"' + (state.selectedInstanceIds.has(inst.id) ? ' checked' : '') + '>批量选择</label>' +
        (inst.sourceInstanceId ? '<span class="rpt-chip">复制生成</span>' : '') +
        (inst.latestFileId && inst.status === '已定稿' ? '<span class="rpt-chip">已有定稿文件</span>' : '<span class="rpt-chip">待预览确认</span>') +
      '</div>' +
      '<div class="rpt-card-actions">' +
        '<button class="btn primary sm" data-open-instance="' + esc(inst.id) + '">' + icon('edit') + '继续编辑</button>' +
        '<button class="btn ghost sm" data-copy-instance="' + esc(inst.id) + '">' + icon('fileText') + '复制实例</button>' +
        '<button class="btn ghost sm" data-preview-instance="' + esc(inst.id) + '">' + icon('eye') + '预览</button>' +
        '<button class="btn ghost sm"' + (inst.latestFileId && inst.status === '已定稿' ? ' data-download-instance="' + esc(inst.id) + '"' : ' disabled') + '>' + icon('download') + '下载定稿</button>' +
        '<button class="icon-btn danger" title="删除实例" data-del-instance="' + esc(inst.id) + '">' + icon('trash') + '</button>' +
      '</div>' +
    '</div>';
}

function homeFieldValue(fields, values, label) {
  if (values && Object.prototype.hasOwnProperty.call(values, label)) return values[label];
  const f = (fields || []).find(x => x.label === label);
  return f && f.hint ? f.hint : '';
}

function homeFieldHtml(f, values) {
  const val = homeFieldValue(null, values, f.label);
  const isLong = (f.label.indexOf('内容') >= 0 || f.label.indexOf('简介') >= 0 || f.label.indexOf('备注') >= 0 || (f.hint || '').length > 24);
  const ctrl = isLong
    ? '<textarea rows="3" data-home="' + esc(f.label) + '">' + esc(val || '') + '</textarea>'
    : '<input data-home="' + esc(f.label) + '" value="' + esc(val || '') + '">';
  return '<label class="rpt-home-field"><span>' + esc(f.label) + '</span>' + ctrl + '</label>';
}

function reportFieldValue(values, key, fallback) {
  if (values && Object.prototype.hasOwnProperty.call(values, key)) return values[key];
  return fallback || '';
}

function normalizeDateInput(value) {
  const s = String(value || '').trim();
  const m = s.match(/(\d{4})[.\/-](\d{1,2})[.\/-](\d{1,2})/);
  if (!m) return '';
  return m[1] + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[3]).padStart(2, '0');
}

function projectPeriodDates(value) {
  const parts = String(value || '').split(/\s*(?:-|至|到|—|~|～)\s*/).filter(Boolean);
  return {
    start: normalizeDateInput(parts[0] || ''),
    end: normalizeDateInput(parts[1] || ''),
  };
}

function reportFieldHtml(f, values, inst) {
  const fallback = f.key === '项目名称' ? inst.name : '';
  const val = reportFieldValue(values, f.key, fallback);
  const ctrl = f.key === '项目计划周期'
    ? (() => {
      const dates = projectPeriodDates(val);
      return '<div class="rpt-period-grid">' +
        '<label><em>开始时间</em><input type="date" data-report-period-start value="' + esc(dates.start) + '"></label>' +
        '<label><em>结束时间</em><input type="date" data-report-period-end value="' + esc(dates.end) + '"></label>' +
      '</div>';
    })()
    : f.type === 'image'
    ? '<input type="file" accept="image/*" data-logo-upload><span class="rpt-field-hint" data-logo-status>' + (inst.logoBase64 ? '已上传商标图片' : '用于替换模板首页的第一张图片') + '</span>'
    : f.type === 'textarea'
    ? '<textarea rows="3" data-report-field="' + esc(f.key) + '">' + esc(val || '') + '</textarea>'
    : '<input' + (f.type === 'date' ? ' type="date"' : '') + ' data-report-field="' + esc(f.key) + '" value="' + esc(val || '') + '">';
  return '<label class="rpt-field"><span>' + esc(f.label) + '</span>' + ctrl + '</label>';
}

function normalizeReportFieldLabel(label) {
  const clean = String(label || '').replace(/\s+/g, '').replace(/[：:]/g, '').trim();
  return FIELD_ALIASES[clean] || clean;
}

function templateReportFields(inst) {
  const template = inst.template || {};
  const out = COVER_FIELDS.slice();
  const seen = new Set(out.map(f => f.key));
  const add = (label, hint) => {
    const key = normalizeReportFieldLabel(label);
    if (MANUAL_AFTER_DOWNLOAD_FIELDS.has(key)) return;
    if (!key || key.length > 18 || seen.has(key)) return;
    seen.add(key);
    out.push({
      key,
      label: key,
      hint: hint || '',
      type: key.indexOf('意见') >= 0 || key.indexOf('简介') >= 0 || key.indexOf('内容') >= 0 ? 'textarea' : (key.indexOf('日期') >= 0 ? 'date' : ''),
    });
  };
  const home = ((template.sections || [])[0]) || {};
  (home.fields || []).forEach(f => add(f.label, f.hint));
  (template.structure || []).forEach(n => {
    if (n.type === 'tbl') {
      (n.rows || []).forEach(row => {
        for (let i = 0; i + 1 < row.length; i += 2) {
          const label = row[i] && row[i].text;
          const value = row[i + 1] && row[i + 1].text;
          if (label && value) add(label, value);
        }
      });
    } else {
      const text = String(n.text || '');
      ['项目名称', '项目负责人', '报告编号', '报告编写', '总经理审批意见'].forEach(label => {
        if (text.replace(/\s+/g, '').indexOf(label) >= 0) add(label, '');
      });
    }
  });
  REPORT_FIELDS.forEach(f => {
    if (out.length < 4 || seen.has(f.key)) return;
    if (['项目名称', '项目负责人'].includes(f.key)) add(f.key, '');
  });
  return out.length ? out : REPORT_FIELDS;
}

function sectionValue(sectionContents, idx) {
  return Array.isArray(sectionContents) ? (sectionContents[idx] || '') : '';
}

function sectionEditorHtml(s, i, inst) {
  return '' +
    '<div class="rpt-section-block">' +
      '<div class="rpt-section-top">' +
        '<strong>' + esc(s.title || ('板块 ' + i)) + '</strong>' +
        '<span class="rpt-chip">' + (s.anchor ? '可填充' : '仅保留模板') + '</span>' +
      '</div>' +
      '<div class="rpt-section-body">' +
        '<div class="rpt-section-input">' +
          '<span class="label">AI / 人工填写内容</span>' +
          '<div class="rpt-section-preview-box">' + esc((s.snippet || s.preview || '').trim() || '该板块没有可用的模板示例文字。') + '</div>' +
          '<textarea rows="6" data-section="' + i + '"' + (!s.anchor ? ' disabled' : '') + '>' + esc(sectionValue(inst.sectionContents, i) || '') + '</textarea>' +
        '</div>' +
      '</div>' +
    '</div>';
}

function composeEditorHtml(inst) {
  const values = inst.homeValues || {};
  return '' +
    progressHtml() +
    '<div class="rpt-compose-grid">' +
      '<div class="rpt-compose-col">' +
        '<div class="rpt-compose-head"><h3>生成的内容</h3><span class="rpt-chip">左侧生成</span></div>' +
        '<textarea class="rpt-compose-textarea generated" id="rpt-generated-content" placeholder="点击右侧生成后，这里会出现可填入 Word 的立项报告正文。">' + esc(values.__generatedContent || '') + '</textarea>' +
      '</div>' +
      '<div class="rpt-compose-col">' +
        '<div class="rpt-compose-head"><h3>我要输入的内容</h3><button class="btn primary sm" id="rpt-compose-generate">' + icon('send') + '生成</button></div>' +
        '<textarea class="rpt-compose-textarea" id="rpt-input-content" placeholder="在这里粘贴专利文献、技术交底书或项目技术资料。AI 会严格基于原文提炼六大部分：背景目的、组织实施、核心技术、技术指标、计划进度、项目成果。">' + esc(values.__inputContent || '') + '</textarea>' +
      '</div>' +
    '</div>';
}

function previewEditorHtml(inst) {
  const values = inst.homeValues || {};
  const fields = templateReportFields(inst).filter(f => f.key !== '__logo');
  const generated = values.__generatedContent || sectionValue(inst.sectionContents, 1) || '';
  return '' +
    '<div class="rpt-preview-edit-panel">' +
      '<div>' +
        '<h3>预览修改</h3>' +
        '<div class="rpt-preview-edit-note">这里改的是已经填入模板后的内容。点“保存并刷新预览”后，左侧会重新生成 Word 预览，确认后再下载。</div>' +
      '</div>' +
      '<div class="rpt-fixed-fields">' +
        fields.map(f => reportFieldHtml(f, values, inst)).join('') +
      '</div>' +
      '<label class="rpt-field"><span>生成正文</span><textarea class="rpt-compose-textarea generated" id="rpt-generated-content">' + esc(generated || '') + '</textarea></label>' +
      '<button class="btn primary" id="rpt-refresh-preview">' + icon('rotateCcw') + '保存并刷新预览</button>' +
    '</div>';
}

function historyHtml(history) {
  if (!history || !history.length) return '<div class="rpt-history-empty">还没有生成记录，先保存内容再生成预览文件。</div>';
  return history.map(h => '' +
    '<div class="rpt-history-item">' +
      '<div><div>' + esc(h.fileName || '') + '</div><div class="meta">' + fmtDate(h.ts) + '</div></div>' +
      '<div class="rpt-card-actions"><button class="btn ghost sm" data-download-file="' + esc(h.fileId) + '">' + icon('download') + '下载</button></div>' +
    '</div>').join('');
}

function previewDownloadHtml(inst) {
  const history = inst.history || [];
  if (!history.length) {
    return '<div class="rpt-history-empty">还没有生成记录。填写内容后点击右上角「生成预览」，这里会出现可下载的 Word 文件。</div>';
  }
  const latest = history[0];
  const stateLabel = inst.status === '已定稿' ? '已定稿' : '最新预览';
  const rows = history.map((h, idx) => '' +
    '<div class="rpt-file-row' + (idx === 0 ? ' is-latest' : '') + '">' +
      '<div>' +
        '<div class="rpt-file-kicker">' + (idx === 0 ? '最新版本' : '历史版本') + ' · ' + fmtDate(h.ts) + '</div>' +
        '<div class="rpt-file-name">' + esc(h.fileName || '未命名文件.docx') + '</div>' +
        '<div class="rpt-file-meta">' + (idx === 0 ? esc(stateLabel) : '可回看下载') + '</div>' +
      '</div>' +
      '<button class="btn ghost sm" data-download-file="' + esc(h.fileId) + '">' + icon('download') + '下载 Word</button>' +
    '</div>').join('');
  return '' +
    '<div class="rpt-download-zone">' +
      '<div class="rpt-latest-file">' +
        '<div>' +
          '<div class="rpt-latest-kicker">' + esc(stateLabel) + ' · ' + fmtDate(latest.ts) + '</div>' +
          '<div class="rpt-latest-name">' + esc(latest.fileName || '未命名文件.docx') + '</div>' +
          '<div class="rpt-latest-meta">这份会作为项目列表和批量下载里的默认下载文件。</div>' +
        '</div>' +
        '<button class="btn primary sm" data-download-file="' + esc(latest.fileId) + '">' + icon('download') + '下载最新 Word</button>' +
      '</div>' +
      '<div class="rpt-file-list">' + rows + '</div>' +
    '</div>';
}

function previewTextBlocks(inst) {
  const values = inst.homeValues || {};
  const fields = REPORT_FIELDS.map(f => ({
    label: f.label,
    value: reportFieldValue(values, f.key, f.key === '项目名称' ? inst.name : ''),
  }));
  const content = values.__generatedContent || sectionValue(inst.sectionContents, 1) || '';
  const blocks = [{ kind: 'title', title: inst.name || values['项目名称'] || '立项报告', fields }];
  blocks.push({ kind: 'section', title: '生成正文', content });
  return blocks;
}

function splitPreviewPages(blocks) {
  const pages = [];
  let current = [];
  let size = 0;
  const pageLimit = 1050;
  blocks.forEach(block => {
    const text = block.kind === 'title'
      ? block.title + ' ' + (block.fields || []).map(x => x.label + x.value).join(' ')
      : block.title + ' ' + (block.content || '');
    const weight = Math.max(180, text.length);
    if (current.length && size + weight > pageLimit) {
      pages.push(current);
      current = [];
      size = 0;
    }
    current.push(block);
    size += weight;
  });
  if (current.length) pages.push(current);
  return pages;
}

function previewBlockHtml(block) {
  if (block.kind === 'title') {
    const fields = (block.fields || []).filter(x => x.value !== undefined && x.value !== '');
    return '' +
      '<h2>' + esc(block.title || '立项报告') + '</h2>' +
      (fields.length ? '<div class="rpt-preview-fields">' + fields.map(f => '<div><b>' + esc(f.label) + '：</b>' + esc(f.value) + '</div>').join('') + '</div>' : '');
  }
  return '' +
    '<h3>' + esc(block.title || '') + '</h3>' +
    '<p>' + esc(block.content || '该板块尚未填写内容。') + '</p>';
}

function renderInstancePreview(root, actions) {
  const inst = state.currentInstance;
  if (!inst) return renderProjectDetail(root, actions);
  const preview = inst.latestPreview || {};
  actions.innerHTML = '' +
    '<button class="btn ghost" id="rpt-back-editor">' + icon('arrowLeft') + '返回修改</button>' +
    '<button class="btn primary" id="rpt-final-download">' + icon('download') + '确认定稿并下载</button>';
  actions.querySelector('#rpt-back-editor').onclick = () => { state.mode = 'instance'; renderCurrent(root, actions); };
  actions.querySelector('#rpt-final-download').onclick = () => finalDownloadCurrentInstance(root, actions);
  root.innerHTML = '' +
    '<div class="rpt-shell">' +
      '<div class="rpt-breadcrumb">立项报告 / 预览确认 / ' + esc(inst.name || '') + '</div>' +
      progressHtml() +
      '<div class="rpt-preview-wrap">' +
        '<div class="rpt-preview-meta"><span>' + esc(preview.fileName || '立项报告预览') + '</span><span>这里显示最终 PDF 预览；不满意请返回修改后重新预览。</span></div>' +
        '<div class="rpt-preview-status" id="rpt-preview-status"><span><strong>' + (inst.status === '已定稿' ? '已定稿' : '预览待确认') + '</strong> · 生成于 ' + esc(fmtDate(preview.ts)) + '</span><span id="rpt-preview-page-count">正在读取页数...</span></div>' +
        '<div class="rpt-real-preview"><div id="rpt-preview-pages" class="rpt-preview-pages"><div class="rpt-pages-status">正在准备页面预览...</div></div></div>' +
        '<div class="rpt-preview-loading" id="rpt-preview-loading">正在加载 PDF 预览文件...</div>' +
      '</div>' +
    '</div>';
  loadPreviewPdf(root, inst);
}

function renderTemplatePreview(root, actions) {
  const item = state.currentTemplatePreview;
  if (!item) {
    state.mode = 'templates';
    return renderTemplates(root, actions);
  }
  actions.innerHTML = '' +
    '<button class="btn ghost" id="rpt-back-templates">' + icon('arrowLeft') + '返回模板库</button>' +
    '<button class="btn ghost" id="rpt-open-template-wps">' + icon('edit') + '用 WPS 编辑模板</button>' +
    '<button class="btn ghost" id="rpt-sync-template-wps">' + icon('rotateCcw') + '同步模板预览</button>' +
    (state.currentProject ? '<button class="btn primary" id="rpt-use-preview-template">' + icon('plus') + '用于当前项目</button>' : '');
  actions.querySelector('#rpt-back-templates').onclick = () => { state.mode = 'templates'; renderCurrent(root, actions); };
  actions.querySelector('#rpt-open-template-wps').onclick = () => openTemplateInWps(root, actions, item.templateId);
  actions.querySelector('#rpt-sync-template-wps').onclick = () => syncTemplateFromWps(root, actions, item.templateId);
  const useBtn = actions.querySelector('#rpt-use-preview-template');
  if (useBtn) useBtn.onclick = () => openInstanceFromTemplate(root, actions, item.templateId);
  root.innerHTML = '' +
    '<div class="rpt-shell">' +
      '<div class="rpt-breadcrumb">立项报告 / 模板预览 / ' + esc(item.templateName || '') + '</div>' +
      '<div class="rpt-preview-wrap">' +
        '<div class="rpt-preview-meta"><span>' + esc(item.templateName || '模板预览') + '</span><span>上传模板原貌</span></div>' +
        '<div class="rpt-real-preview"><div id="rpt-template-preview-pages" class="rpt-preview-pages"><div class="rpt-pages-status">正在准备模板页面预览...</div></div></div>' +
        '<div class="rpt-preview-loading" id="rpt-template-preview-loading">正在加载由 Word 导出的模板预览...</div>' +
      '</div>' +
    '</div>';
  loadTemplatePreviewPdf(root, item);
}

function renderWpsEditor(root, actions) {
  const ed = state.wpsEditor;
  if (!ed) {
    state.mode = 'templates';
    return renderTemplates(root, actions);
  }
  actions.innerHTML = '' +
    '<button class="btn ghost" id="rpt-wps-back">' + icon('arrowLeft') + (ed.backText || '返回') + '</button>' +
    '<button class="btn primary" id="rpt-wps-refresh">' + icon('rotateCcw') + '保存后同步</button>';
  actions.querySelector('#rpt-wps-back').onclick = () => returnFromWpsEditor(root, actions, false);
  actions.querySelector('#rpt-wps-refresh').onclick = () => returnFromWpsEditor(root, actions, true);
  root.innerHTML = '' +
    '<div class="rpt-shell">' +
      '<div class="rpt-breadcrumb">立项报告 / WPS 在线编辑 / ' + esc(ed.title || '') + '</div>' +
      '<div class="rpt-project-note">在 WPS 页面里编辑并保存后，点击右上角“保存后同步”，工作台会重新读取模板和正文插入点。</div>' +
      '<div class="rpt-wps-frame"><iframe src="' + esc(ed.url) + '" title="WPS 在线编辑"></iframe></div>' +
    '</div>';
}

async function returnFromWpsEditor(root, actions, sync) {
  const ed = state.wpsEditor;
  if (!ed) return;
  if (sync) {
    const progress = startRptProgress(root, '正在同步 WPS 在线编辑结果...');
    try {
      if (ed.kind === 'template') {
        await api('/reports/' + ed.id + '/sync', { method: 'POST', body: {} });
        await refreshTemplates();
      } else if (ed.kind === 'preview') {
        await api('/report-instances/' + ed.id + '/sync-preview', { method: 'POST', body: {} });
      }
      progress.done('已同步');
      toast('已同步 WPS 在线编辑结果。', 'ok');
    } catch (e) {
      progress.fail('同步失败');
      toast(e.message || '同步失败', 'danger');
    }
  }
  const backMode = ed.backMode || 'templates';
  state.wpsEditor = null;
  state.mode = backMode;
  if (backMode === 'instance' && state.currentInstance && state.currentInstance.id) {
    try {
      const r = await api('/report-instances/' + state.currentInstance.id);
      state.currentInstance = r.item || state.currentInstance;
    } catch (e) {}
  }
  renderCurrent(root, actions);
}

function renderProjects(root, actions) {
  actions.innerHTML = '' +
    '<button class="btn ghost" id="rpt-open-templates">' + icon('fileText') + '模板库</button>' +
    '<button class="btn primary" id="rpt-new-project">' + icon('plus') + '新建项目</button>';
  actions.querySelector('#rpt-open-templates').onclick = () => { state.mode = 'templates'; renderCurrent(root, actions); };
  actions.querySelector('#rpt-new-project').onclick = () => openProjectModal(root, actions);

  const listHtml = state.projects.length
    ? state.projects.map(projectCardHtml).join('')
    : '<div class="empty-state rpt-empty"><div class="empty-ico">' + icon('briefcase') + '</div><div class="empty-title">还没有立项项目</div><div class="empty-sub">先新建项目，再在项目里按模板创建多份立项报告实例。</div></div>';

  root.innerHTML = '<div class="rpt-shell">' + summaryCards() + '<div class="rpt-card-grid">' + listHtml + '</div></div>';

  root.querySelectorAll('[data-open-project]').forEach(el => el.onclick = () => openProject(root, actions, el.dataset.openProject));
  root.querySelectorAll('[data-new-instance]').forEach(el => el.onclick = () => openNewInstanceModal(root, actions, el.dataset.newInstance));
  root.querySelectorAll('[data-edit-project]').forEach(el => el.onclick = () => openProjectModal(root, actions, el.dataset.editProject));
  root.querySelectorAll('[data-del-project]').forEach(el => el.onclick = () => removeProject(root, actions, el.dataset.delProject));
}

function renderTemplates(root, actions) {
  actions.innerHTML = '' +
    '<button class="btn ghost" id="rpt-back-projects">' + icon('arrowLeft') + (state.currentProject ? '返回当前项目' : '返回项目') + '</button>' +
    '<button class="btn primary" id="rpt-upload-template">' + icon('upload') + '上传模板</button>';
  actions.querySelector('#rpt-back-projects').onclick = () => {
    state.mode = state.currentProject ? 'project' : 'projects';
    renderCurrent(root, actions);
  };
  actions.querySelector('#rpt-upload-template').onclick = () => uploadTemplate(root, actions);

  const grid = state.templates.length
    ? state.templates.map(templateCardHtml).join('')
    : '<div class="empty-state rpt-empty"><div class="empty-ico">' + icon('fileText') + '</div><div class="empty-title">还没有模板</div><div class="empty-sub">上传你常用的 Word 模板，后面新建立项时再选模板创建实例。</div></div>';
  root.innerHTML = '<div class="rpt-shell"><div class="rpt-breadcrumb">立项报告 / 模板库</div><div class="rpt-panel"><h3>稳定模板规则</h3><div class="rpt-project-note">在 Word 模板正文插入位置写入 {{生成正文}}，系统会只替换这个位置，不再猜测或改动正文表格结构。</div></div><div class="rpt-card-grid">' + grid + '</div></div>';
  root.querySelectorAll('[data-edit-template]').forEach(el => el.onclick = () => openTemplateEditor(root, actions, el.dataset.editTemplate));
  root.querySelectorAll('[data-del-template]').forEach(el => el.onclick = () => removeTemplate(root, actions, el.dataset.delTemplate));
  root.querySelectorAll('[data-use-template]').forEach(el => el.onclick = () => openInstanceFromTemplate(root, actions, el.dataset.useTemplate));
}

function renderProjectDetail(root, actions) {
  const p = state.currentProject;
  if (!p) return renderProjects(root, actions);
  actions.innerHTML = '' +
    '<button class="btn ghost" id="rpt-back-projects">' + icon('arrowLeft') + '返回项目</button>' +
    '<button class="btn ghost" id="rpt-open-templates">' + icon('fileText') + '模板库</button>' +
    '<button class="btn primary" id="rpt-new-instance">' + icon('plus') + '新建立项</button>' +
    '<button class="btn ghost" id="rpt-select-all"' + (!(p.instances || []).length ? ' disabled' : '') + '>' + icon('check') + (state.selectedInstanceIds.size === (p.instances || []).length && (p.instances || []).length ? '清空选择' : '全选实例') + '</button>' +
    '<button class="btn ghost" id="rpt-batch-download"' + (!state.selectedInstanceIds.size ? ' disabled' : '') + '>' + icon('download') + '批量下载</button>';
  actions.querySelector('#rpt-back-projects').onclick = () => { state.currentProject = null; state.mode = 'projects'; state.selectedInstanceIds.clear(); renderCurrent(root, actions); };
  actions.querySelector('#rpt-open-templates').onclick = () => { state.mode = 'templates'; renderCurrent(root, actions); };
  actions.querySelector('#rpt-new-instance').onclick = () => openNewInstanceModal(root, actions, p.id);
  actions.querySelector('#rpt-select-all').onclick = () => toggleSelectAllInstances(root, actions);
  actions.querySelector('#rpt-batch-download').onclick = () => batchDownloadInstances(root, actions);

  const allInstances = p.instances || [];
  const instances = allInstances
    .filter(inst => state.instanceFilter === 'all' || inst.status === state.instanceFilter)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  root.innerHTML = '' +
    '<div class="rpt-shell">' +
      '<div class="rpt-project-head">' +
        '<div><div class="rpt-breadcrumb">立项报告 / ' + esc(p.company || '') + '</div><div class="src-name">' + esc(p.name || '') + '</div>' + (p.note ? '<div class="rpt-project-note">' + esc(p.note) + '</div>' : '') + '</div>' +
        '<div class="chips">' +
          '<span class="rpt-chip">' + (p.instanceCount || 0) + ' 份报告</span>' +
          '<span class="rpt-chip">待确认 ' + ((p.statusCounts || {})['待确认'] || 0) + '</span>' +
          '<span class="rpt-chip">已定稿 ' + ((p.statusCounts || {})['已定稿'] || 0) + '</span>' +
        '</div>' +
      '</div>' +
      '<div class="rpt-project-list-tools"><span class="rpt-project-note">' + allInstances.length + ' 份报告，按最近修改时间排序</span><select id="rpt-instance-filter" class="rpt-instance-filter"><option value="all">全部状态</option><option value="草稿">草稿</option><option value="编排中">编排中</option><option value="待确认">待确认</option><option value="已定稿">已定稿</option></select></div>' +
      (instances.length
        ? '<div class="rpt-card-grid">' + instances.map(instanceCardHtml).join('') + '</div>'
        : '<div class="empty-state rpt-empty"><div class="empty-ico">' + icon('fileText') + '</div><div class="empty-title">' + (allInstances.length ? '当前筛选下没有报告' : '这个项目还没有立项实例') + '</div><div class="empty-sub">' + (allInstances.length ? '可以切换状态筛选，或点击右上角「新建立项」。' : '点右上角「新建立项」，选择模板后创建一份报告。') + '</div></div>') +
      '</div>';

  const filter = root.querySelector('#rpt-instance-filter');
  if (filter) {
    filter.value = state.instanceFilter;
    filter.onchange = () => { state.instanceFilter = filter.value; renderProjectDetail(root, actions); };
  }
  root.querySelectorAll('[data-open-instance]').forEach(el => el.onclick = () => openInstance(root, actions, el.dataset.openInstance));
  root.querySelectorAll('[data-rename-instance]').forEach(el => el.onclick = () => openInstanceRenameModal(root, actions, el.dataset.renameInstance));
  root.querySelectorAll('[data-copy-instance]').forEach(el => el.onclick = () => copyInstance(root, actions, el.dataset.copyInstance));
  root.querySelectorAll('[data-preview-instance]').forEach(el => el.onclick = () => openInstancePreview(root, actions, el.dataset.previewInstance));
  root.querySelectorAll('[data-download-instance]').forEach(el => el.onclick = () => downloadLatestInstanceFile(el.dataset.downloadInstance));
  root.querySelectorAll('[data-del-instance]').forEach(el => el.onclick = () => removeInstance(root, actions, el.dataset.delInstance));
  root.querySelectorAll('[data-select-instance]').forEach(el => el.onchange = () => {
    if (el.checked) state.selectedInstanceIds.add(el.dataset.selectInstance);
    else state.selectedInstanceIds.delete(el.dataset.selectInstance);
    renderProjectDetail(root, actions);
  });
}

function renderInstanceEditor(root, actions) {
  const inst = state.currentInstance;
  if (!inst) return renderProjectDetail(root, actions);

  actions.innerHTML = '' +
    '<button class="btn ghost" id="rpt-back-project">' + icon('arrowLeft') + '返回项目</button>' +
    '<button class="btn ghost" id="rpt-copy-instance">' + icon('fileText') + '复制实例</button>' +
    '<button class="btn ghost" id="rpt-save-instance">' + icon('edit') + '保存草稿</button>' +
    '<button class="btn ghost" id="rpt-toggle-final">' + icon(inst.status === '已定稿' ? 'rotateCcw' : 'check') + (inst.status === '已定稿' ? '退回编辑' : '标记定稿') + '</button>' +
    '<button class="btn primary" id="rpt-open-preview">' + icon('fileText') + '预览</button>';
  actions.querySelector('#rpt-back-project').onclick = () => { state.currentInstance = null; state.mode = 'project'; renderCurrent(root, actions); };
  actions.querySelector('#rpt-copy-instance').onclick = () => copyInstance(root, actions, inst.id);
  actions.querySelector('#rpt-save-instance').onclick = () => saveCurrentInstance(root, actions);
  actions.querySelector('#rpt-toggle-final').onclick = () => toggleInstanceFinal(root, actions);
  actions.querySelector('#rpt-open-preview').onclick = () => previewCurrentInstance(root, actions);

  root.innerHTML = '' +
    '<div class="rpt-shell">' +
      '<div class="rpt-breadcrumb">立项报告 / ' + esc((inst.project && inst.project.company) || '') + ' / ' + esc((inst.project && inst.project.name) || '') + '</div>' +
      '<div class="rpt-workflow">' +
        '<div class="rpt-work-step"><b>1</b><div><strong>确认模板</strong><span>先在本地把模板固定内容和正文插入位置调整好，再同步回工作台。</span></div></div>' +
        '<div class="rpt-work-step"><b>2</b><div><strong>内容填报</strong><span>右侧粘贴正文资料，左侧生成可填入模板的报告正文。</span></div></div>' +
        '<div class="rpt-work-step"><b>3</b><div><strong>预览确认</strong><span>生成 PDF 预览后检查格式、字体和排版；不满意返回修改，确认后定稿下载。</span></div></div>' +
      '</div>' +
      '<div id="rpt-local-draft-notice"></div>' +
      insertPointPanelHtml() +
      '<div class="rpt-panel">' +
        composeEditorHtml(inst) +
      '</div>' +
    '</div>';

  root.querySelector('#rpt-compose-generate').onclick = () => composeCurrentInstance(root, actions);
  const draftStatus = root.querySelector('.rpt-compose-grid');
  if (draftStatus) draftStatus.insertAdjacentHTML('beforebegin', '<div id="rpt-local-draft-status" class="rpt-local-draft-status">本地草稿会自动保存</div>');
  setupRptLocalDraft(root, inst);
  const openTemplateBtn = root.querySelector('#rpt-open-current-template-wps');
  const syncTemplateBtn = root.querySelector('#rpt-sync-current-template-wps');
  const copyPlaceholderBtn = root.querySelector('#rpt-copy-body-placeholder');
  if (openTemplateBtn) openTemplateBtn.onclick = () => openTemplateInWps(root, actions, inst.templateId);
  if (syncTemplateBtn) syncTemplateBtn.onclick = () => syncCurrentInstanceTemplateFromWps(root, actions);
  if (copyPlaceholderBtn) copyPlaceholderBtn.onclick = () => copyBodyPlaceholder();
}

function renderCurrent(root, actions) {
  ensureModuleStyles(root);
  if (state.mode === 'templates') return renderTemplates(root, actions);
  if (state.mode === 'templatePreview') return renderTemplatePreview(root, actions);
  if (state.mode === 'project') return renderProjectDetail(root, actions);
  if (state.mode === 'instance') return renderInstanceEditor(root, actions);
  if (state.mode === 'preview') return renderInstancePreview(root, actions);
  return renderProjects(root, actions);
}

async function refreshProjects() {
  const r = await api('/report-projects');
  state.projects = r.items || [];
}

async function refreshTemplates() {
  const r = await api('/reports');
  state.templates = r.items || [];
}

async function openProject(root, actions, id) {
  const r = await api('/report-projects/' + id);
  state.currentProject = r.item || null;
  state.currentInstance = null;
  state.mode = 'project';
  state.selectedInstanceIds.clear();
  renderCurrent(root, actions);
}

async function openTemplatePreview(root, actions, id) {
  toast('正在生成模板预览...', 'info');
  const t = state.templates.find(x => x.id === id) || {};
  try {
    const r = await api('/reports/' + id + '/preview', { method: 'POST', body: {} });
    state.currentTemplatePreview = Object.assign({ templateId: id, templateName: t.name || id }, r.preview || {});
  } catch (e) {
    state.currentTemplatePreview = {
      templateId: id,
      templateName: t.name || id,
      previewError: e.message || '模板预览生成失败',
    };
    toast('模板预览生成失败，可先用 WPS 打开模板修改。', 'danger');
  }
  state.mode = 'templatePreview';
  renderCurrent(root, actions);
}

async function openTemplateInWps(root, actions, id) {
  if (!isRptLocalDesktop()) {
    try {
      await downloadReportTemplate(id);
      toast('模板已下载。请在本地用 WPS 完成模板预设置，保存后回到工作台点“预设同步”。', 'ok');
    } catch (e) {
      toast(e.message || '模板预设置失败，请先同步模板。', 'danger');
    }
    return;
  }
  try {
    await api('/reports/' + id + '/open-edit', { method: 'POST', body: {} });
    toast('已打开模板，请在 WPS 中修改并保存。', 'ok');
  } catch (e) {
    toast(e.message || '打开 WPS 失败', 'danger');
  }
}

async function syncTemplateFromWps(root, actions, id) {
  if (!isRptLocalDesktop()) {
    const t = state.templates.find(x => x.id === id) || {};
    return uploadTemplateReplacement(root, actions, id, t.name || '模板');
  }
  const progress = startRptProgress(root, '正在同步 WPS 模板...');
  try {
    await api('/reports/' + id + '/sync', { method: 'POST', body: {} });
    await refreshTemplates();
    progress.done('模板已同步');
    toast('模板已同步。', 'ok');
    state.mode = 'templates';
    renderCurrent(root, actions);
  } catch (e) {
    progress.fail('同步模板失败');
    toast(e.message || '同步模板失败', 'danger');
  }
}

async function syncCurrentInstanceTemplateFromWps(root, actions) {
  const inst = state.currentInstance;
  if (!inst || !inst.templateId) return;
  if (!isRptLocalDesktop()) {
    return uploadTemplateReplacement(
      root,
      actions,
      inst.templateId,
      (inst.template && inst.template.name) || inst.name || '当前模板',
      async () => {
        const r = await api('/report-instances/' + inst.id);
        state.currentInstance = r.item || inst;
        renderCurrent(root, actions);
      }
    );
  }
  const progress = startRptProgress(root, '正在同步当前模板...');
  try {
    await api('/reports/' + inst.templateId + '/sync', { method: 'POST', body: {} });
    await refreshTemplates();
    const r = await api('/report-instances/' + inst.id);
    state.currentInstance = r.item || inst;
    progress.done('当前模板已同步');
    toast('当前模板已同步。', 'ok');
    renderCurrent(root, actions);
  } catch (e) {
    progress.fail('同步当前模板失败');
    toast(e.message || '同步当前模板失败', 'danger');
  }
}

async function uploadTemplateReplacement(root, actions, templateId, label, afterSync) {
  let f = null;
  try {
    f = await pickDocxFile(state.lastDownloadedTemplateName || '');
  } catch (e) {
    if (e && e.name === 'AbortError') return;
    toast('打开模板选择器失败，请重试。', 'danger');
    return;
  }
  if (!f) return;
  if (!/\.docx$/i.test(f.name)) {
    toast('请选择 .docx 格式的模板文件。', 'danger');
    return;
  }
  state.lastDownloadedTemplateName = f.name;
  const progress = startRptProgress(root, '正在同步模板预设...');
  try {
    const b64 = await readDocxAsBase64(f);
    await api('/reports/' + templateId + '/template-file', {
      method: 'POST',
      body: { name: f.name.replace(/\.docx$/i, ''), fileBase64: b64 },
    });
    await refreshTemplates();
    if (typeof afterSync === 'function') await afterSync();
    else renderCurrent(root, actions);
    progress.done('模板预设已同步');
    toast((label || '模板') + '已同步到工作台。', 'ok');
  } catch (e) {
    progress.fail('预设同步失败');
    toast(e.message || '预设同步失败', 'danger');
  }
}

async function openInstance(root, actions, id) {
  const r = await api('/report-instances/' + id);
  state.currentInstance = r.item || null;
  state.mode = 'instance';
  renderCurrent(root, actions);
}

async function copyBodyPlaceholder() {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(BODY_PLACEHOLDER_TEXT);
    } else {
      const ta = document.createElement('textarea');
      ta.value = BODY_PLACEHOLDER_TEXT;
      ta.setAttribute('readonly', 'readonly');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toast('正文插入提示已复制。', 'ok');
  } catch (e) {
    toast('复制失败，请手动复制 {{生成正文}}。', 'danger');
  }
}

async function openInstancePreview(root, actions, id) {
  const r = await api('/report-instances/' + id);
  state.currentInstance = r.item || null;
  state.mode = 'preview';
  renderCurrent(root, actions);
}

async function openProjectModal(root, actions, id) {
  const current = id ? state.projects.find(x => x.id === id) : null;
  openModal({
    title: current ? '编辑项目' : '新建项目',
    fields: [
      { name: 'company', label: '公司名称', value: current ? current.company : '' },
      { name: 'name', label: '项目名称', value: current ? current.name : '' },
      { name: 'note', label: '备注', type: 'textarea', rows: 3, value: current ? current.note : '' },
    ],
    submitText: current ? '保存项目' : '创建项目',
    onSubmit: async (v) => {
      if (current) {
        await api('/report-projects/' + current.id, { method: 'PUT', body: v });
      } else {
        const created = await api('/report-projects', { method: 'POST', body: v });
        await refreshProjects();
        await openProject(root, actions, created.item.id);
        return true;
      }
      await refreshProjects();
      if (state.currentProject && current && state.currentProject.id === current.id) {
        await openProject(root, actions, current.id);
      } else {
        state.mode = 'projects';
        renderCurrent(root, actions);
      }
      return true;
    },
  });
}

function openNewInstanceModal(root, actions, projectId) {
  const templateOptions = state.templates.map(t => ({ value: t.id, label: t.name }));
  if (!templateOptions.length) {
    toast('请先去模板库上传至少一个模板。', 'danger');
    return;
  }
  openModal({
    title: '新建立项',
    fields: [
      { name: 'templateId', label: '选择模板', type: 'select', options: templateOptions, value: templateOptions[0].value },
    ],
    submitText: '创建实例',
    onSubmit: async (v) => {
      const template = state.templates.find(t => t.id === v.templateId);
      const name = (template && template.name) || '立项报告';
      const r = await api('/report-instances', { method: 'POST', body: { projectId, templateId: v.templateId, name } });
      await refreshProjects();
      await openProject(root, actions, projectId);
      if (r.item && r.item.id) await openInstance(root, actions, r.item.id);
      return true;
    },
  });
}

async function openInstanceFromTemplate(root, actions, templateId) {
  const template = state.templates.find(x => x.id === templateId);
  if (!template || !state.currentProject) return;
  const projectId = state.currentProject.id;
  const r = await api('/report-instances', { method: 'POST', body: { projectId, templateId, name: template.name || '立项报告' } });
  await refreshProjects();
  await openProject(root, actions, projectId);
  if (r.item && r.item.id) await openInstance(root, actions, r.item.id);
}

function openTemplateEditor(root, actions, id) {
  const t = state.templates.find(x => x.id === id);
  if (!t) return;
  openModal({
    title: '重命名模板',
    fields: [
      { name: 'name', label: '模板名称', value: t.name },
    ],
    submitText: '保存名称',
    onSubmit: async (v) => {
      await api('/reports/' + id, { method: 'PUT', body: { name: v.name } });
      await refreshTemplates();
      renderCurrent(root, actions);
      return true;
    },
  });
}

function openInstanceRenameModal(root, actions, id) {
  const inst = (state.currentProject && state.currentProject.instances || []).find(x => x.id === id);
  if (!inst) return;
  openModal({
    title: '修改报告名称',
    fields: [{ name: 'name', label: '报告名称', value: inst.name || '' }],
    submitText: '保存名称',
    onSubmit: async (v) => {
      const name = String(v.name || '').trim();
      if (!name) {
        toast('报告名称不能为空。', 'danger');
        return false;
      }
      await api('/report-instances/' + id, { method: 'PUT', body: { name } });
      await openProject(root, actions, state.currentProject.id);
      toast('报告名称已更新。', 'ok');
      return true;
    },
  });
}

function removeProject(root, actions, id) {
  const p = state.projects.find(x => x.id === id);
  confirmDialog({
    title: '删除项目',
    message: '确定删除项目「' + (p ? p.name : '') + '」？该项目下的立项实例也会一起删除。',
    danger: true,
    okText: '删除',
    cancelText: '取消',
    onOk: async () => {
      await api('/report-projects/' + id, { method: 'DELETE' });
      await refreshProjects();
      renderCurrent(root, actions);
    },
  });
}

function removeTemplate(root, actions, id) {
  const t = state.templates.find(x => x.id === id);
  confirmDialog({
    title: '删除模板',
    message: '确定删除模板「' + (t ? t.name : '') + '」？已创建的实例会保留，但无法再基于该模板新建。',
    danger: true,
    okText: '删除',
    cancelText: '取消',
    onOk: async () => {
      await api('/reports/' + id, { method: 'DELETE' });
      await refreshTemplates();
      renderCurrent(root, actions);
    },
  });
}

function removeInstance(root, actions, id) {
  confirmDialog({
    title: '删除立项实例',
    message: '确定删除这份立项实例？已生成的记录也会一起移除。',
    danger: true,
    okText: '删除',
    cancelText: '取消',
    onOk: async () => {
      await api('/report-instances/' + id, { method: 'DELETE' });
      await openProject(root, actions, state.currentProject.id);
    },
  });
}

async function copyInstance(root, actions, id) {
  await api('/report-instances/' + id + '/copy', { method: 'POST' });
  state.instanceFilter = 'all';
  toast('已复制实例，副本已添加到当前项目。可以直接修改名称。', 'ok');
  await refreshProjects();
  if (state.currentProject) await openProject(root, actions, state.currentProject.id);
}

function toggleSelectAllInstances(root, actions) {
  const instances = (state.currentProject && state.currentProject.instances) || [];
  if (!instances.length) return;
  if (state.selectedInstanceIds.size === instances.length) {
    state.selectedInstanceIds.clear();
  } else {
    state.selectedInstanceIds = new Set(instances.map(x => x.id));
  }
  renderProjectDetail(root, actions);
}

function collectInstancePayload(root, inst) {
  const template = inst.template || {};
  const sections = template.sections || [];
  const oldValues = inst.homeValues || {};
  const inputEl = root.querySelector('#rpt-input-content');
  const generatedEl = root.querySelector('#rpt-generated-content');
  const homeValues = {
    __inputContent: inputEl ? (inputEl.value || '') : (oldValues.__inputContent || ''),
    __generatedContent: generatedEl ? (generatedEl.value || '') : (oldValues.__generatedContent || ''),
  };
  const sectionContents = Array.isArray(inst.sectionContents) ? inst.sectionContents.slice() : new Array(sections.length).fill('');
  while (sectionContents.length < sections.length) sectionContents.push('');
  sectionContents[1] = homeValues.__generatedContent || sectionContents[1] || '';
  root.querySelectorAll('[data-section]').forEach(el => {
    const idx = parseInt(el.dataset.section, 10);
    sectionContents[idx] = el.value || '';
  });
  return {
    name: inst.name,
    homeValues,
    sectionContents,
    logoBase64: '',
  };
}

function validateRptInstanceAction(inst, payload, action) {
  if (!inst || !inst.template) return '当前立项实例或模板不存在，请返回项目重新打开。';
  if (!inst.template.bodyPlaceholder) return '当前模板还没有配置正文插入点，请先完成“模板预设置”和“预设同步”。';
  if (action === 'compose' && !String(payload.homeValues && payload.homeValues.__inputContent || '').trim()) {
    return '请先填写右侧“我要输入的内容”，再生成正文。';
  }
  if ((action === 'preview' || action === 'finalize') && !String(payload.homeValues && payload.homeValues.__generatedContent || '').trim()) {
    return '还没有生成正文，请先点击“生成”，再打开预览。';
  }
  return '';
}

function bindLogoUpload(root) {
  const input = root.querySelector('[data-logo-upload]');
  if (!input) return;
  input.onchange = async () => {
    const f = input.files && input.files[0];
    if (!f) return;
    if (!/^image\//i.test(f.type || '')) {
      toast('请选择图片文件作为商标。', 'danger');
      return;
    }
    if (f.size > 4 * 1024 * 1024) {
      toast('商标图片不能超过 4MB。', 'danger');
      return;
    }
    try {
      const b64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.onerror = () => reject(new Error('读取商标图片失败'));
        reader.readAsDataURL(f);
      });
      state.currentInstance.logoBase64 = b64;
      const status = root.querySelector('[data-logo-status]');
      if (status) status.textContent = '已选择：' + f.name;
      toast('商标图片已选择。', 'ok');
    } catch (e) {
      toast(e.message || '读取商标图片失败', 'danger');
    }
  };
}

async function saveCurrentInstance(root, actions) {
  const inst = state.currentInstance;
  const payload = collectInstancePayload(root, inst);
  payload.status = '编排中';
  const r = await api('/report-instances/' + inst.id, { method: 'PUT', body: payload });
  state.currentInstance = r.item;
  await refreshProjects();
  clearRptLocalDraft(inst.id);
  toast('草稿已保存。', 'ok');
  renderCurrent(root, actions);
}

async function composeCurrentInstance(root, actions) {
  const inst = state.currentInstance;
  const payload = collectInstancePayload(root, inst);
  const validationError = validateRptInstanceAction(inst, payload, 'compose');
  if (validationError) {
    toast(validationError, 'danger');
    return;
  }
  const progress = startRptProgress(root, '正在生成正文...');
  try {
    const r = await api('/report-instances/' + inst.id + '/compose', { method: 'POST', body: payload });
    state.currentInstance = r.item;
    await refreshProjects();
    clearRptLocalDraft(inst.id);
    progress.done('正文生成完成');
    toast('内容已生成到左侧。', 'ok');
    renderCurrent(root, actions);
  } catch (e) {
    progress.fail('正文生成失败');
    toast(e.message || '内容生成失败', 'danger');
  }
}

async function loadPreviewPdf(root, inst) {
  const pages = root.querySelector('#rpt-preview-pages');
  const loading = root.querySelector('#rpt-preview-loading');
  const box = pages && pages.closest('.rpt-real-preview');
  const preview = inst && inst.latestPreview;
  if (!pages || !preview || !preview.fileId) {
    if (box) box.style.display = 'none';
    if (loading) loading.textContent = '还没有生成 PDF 预览，请返回修改页重新点击预览。';
    return;
  }
  if (!preview.pdfName) {
    if (loading) loading.textContent = '正在补充生成 PDF 页面预览...';
    try {
      const r = await api('/report-instances/' + inst.id + '/sync-preview', { method: 'POST', body: {} });
      state.currentInstance = r.item;
      await refreshProjects();
      return loadPreviewPdf(root, r.item);
    } catch (e) {
      if (box) box.style.display = 'none';
      if (loading) loading.textContent = preview.pdfError
        ? 'PDF 预览暂不可用：' + preview.pdfError + '。请返回修改页调整后重新预览。'
        : 'PDF 预览暂不可用，请返回修改页重新预览。';
    }
    return;
  }
  if (box) box.style.display = '';
  if (box) box.style.display = '';
  if (loading) { loading.style.display = ''; loading.textContent = '正在生成页面预览...'; }
  try {
    const base = '/api/report-instances/' + inst.id;
    const res = await fetch(base + '/preview-images?fileId=' + encodeURIComponent(preview.fileId), { headers: { 'Authorization': 'Bearer ' + getToken() } });
    if (!res.ok) throw new Error('预览页面生成失败');
    const data = await res.json();
    const loaded = Array.isArray(data.images) ? data.images : [];
    if (!loaded.length) throw new Error('PDF 没有可显示的页面');
    pages.innerHTML = '';
    loaded.forEach((url, index) => {
      const img = document.createElement('img');
      img.alt = '立项报告第 ' + (index + 1) + ' 页';
      img.src = url;
      pages.appendChild(img);
    });
    const pageCount = root.querySelector('#rpt-preview-page-count');
    if (pageCount) pageCount.textContent = '共 ' + loaded.length + ' 页';
    if (loading) loading.style.display = 'none';
  } catch (e) {
    if (pages) pages.innerHTML = '<div class="rpt-pages-status">' + esc(e.message || '预览页面加载失败，请重新生成预览。') + '</div>';
    if (loading) loading.textContent = e.message || '预览页面加载失败，请重新生成预览。';
  }
}

async function loadTemplatePreviewPdf(root, item) {
  const pages = root.querySelector('#rpt-template-preview-pages');
  const loading = root.querySelector('#rpt-template-preview-loading');
  const box = pages && pages.closest('.rpt-real-preview');
  if (!pages || !item || !item.templateId || !item.fileId) {
    if (box) box.style.display = 'none';
    if (loading) loading.textContent = item && item.previewError
      ? '模板预览生成失败：' + item.previewError + '。请先在本地完成模板预设置，保存后再执行预设同步。'
      : '还没有生成模板预览，请返回模板库重新点击预览。';
    return;
  }
  if (box) box.style.display = '';
  if (box) box.style.display = '';
  if (loading) { loading.style.display = ''; loading.textContent = '正在生成模板页面预览...'; }
  try {
    const base = '/api/reports/' + item.templateId;
    const res = await fetch(base + '/preview-images?fileId=' + encodeURIComponent(item.fileId), { headers: { 'Authorization': 'Bearer ' + getToken() } });
    if (!res.ok) throw new Error('模板预览页面生成失败');
    const data = await res.json();
    const loaded = Array.isArray(data.images) ? data.images : [];
    if (!loaded.length) throw new Error('模板 PDF 没有可显示的页面');
    pages.innerHTML = '';
    loaded.forEach((url, index) => {
      const img = document.createElement('img');
      img.alt = '模板第 ' + (index + 1) + ' 页';
      img.src = url;
      pages.appendChild(img);
    });
    if (loading) loading.style.display = 'none';
  } catch (e) {
    if (pages) pages.innerHTML = '<div class="rpt-pages-status">' + esc(e.message || '模板预览页面加载失败，请重新生成预览。') + '</div>';
    if (loading) loading.textContent = e.message || '模板预览页面加载失败，请重新生成预览。';
  }
}

async function previewCurrentInstance(root, actions) {
  const inst = state.currentInstance;
  const payload = collectInstancePayload(root, inst);
  const validationError = validateRptInstanceAction(inst, payload, 'preview');
  if (validationError) {
    toast(validationError, 'danger');
    return;
  }
  const progress = startRptProgress(root, '正在生成 PDF 预览...');
  toast('正在生成 PDF 预览...', 'info');
  try {
    const r = await api('/report-instances/' + inst.id + '/preview', { method: 'POST', body: payload });
    state.currentInstance = r.item;
    await refreshProjects();
    clearRptLocalDraft(inst.id);
    progress.done('PDF 预览已生成');
    state.mode = 'preview';
    renderCurrent(root, actions);
  } catch (e) {
    progress.fail('WPS 预览稿生成失败');
    toast(e.message || '生成预览失败', 'danger');
  }
}

async function refreshPreviewFromEditor(root, actions) {
  const inst = state.currentInstance;
  const payload = collectInstancePayload(root, inst);
  const progress = startRptProgress(root, '正在保存修改并刷新预览...');
  try {
    const r = await api('/report-instances/' + inst.id + '/preview', { method: 'POST', body: payload });
    state.currentInstance = r.item;
    await refreshProjects();
    progress.done('预览已刷新');
    toast('修改已保存，预览已刷新。', 'ok');
    renderCurrent(root, actions);
  } catch (e) {
    progress.fail('刷新预览失败');
    toast(e.message || '刷新预览失败', 'danger');
  }
}

async function toggleInstanceFinal(root, actions) {
  const inst = state.currentInstance;
  const nextStatus = inst.status === '已定稿' ? '编排中' : '已定稿';
  const r = await api('/report-instances/' + inst.id, { method: 'PUT', body: { status: nextStatus } });
  state.currentInstance = r.item;
  await refreshProjects();
  toast(nextStatus === '已定稿' ? '已标记为定稿。' : '已退回编辑状态。', 'ok');
  renderCurrent(root, actions);
}

async function quickGenerateInstance(root, actions, id) {
  await openInstancePreview(root, actions, id);
}

async function finalDownloadCurrentInstance(root, actions) {
  const inst = state.currentInstance;
  const r = await api('/report-instances/' + inst.id + '/finalize-preview', { method: 'POST', body: {} });
  state.currentInstance = r.item;
  await refreshProjects();
  await downloadBlob('/api/report-instances/' + inst.id + '/file?fileId=' + encodeURIComponent(r.fileId), r.fileName || 'report.docx');
  toast('已确认当前预览稿为定稿，并开始下载 Word。', 'ok');
  renderCurrent(root, actions);
}

async function downloadBlob(url, name) {
  const res = await fetch(url, { headers: { 'Authorization': 'Bearer ' + getToken() } });
  if (!res.ok) {
    let msg = '下载失败';
    try {
      const j = await res.json();
      msg = j.error || msg;
    } catch (e) {}
    throw new Error(msg);
  }
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name || 'report.docx';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function downloadInstanceFile(instanceId, fileId) {
  const inst = state.currentInstance && state.currentInstance.id === instanceId ? state.currentInstance : null;
  const history = inst ? (inst.history || []) : [];
  const hit = history.find(x => String(x.fileId) === String(fileId));
  await downloadBlob('/api/report-instances/' + instanceId + '/file?fileId=' + encodeURIComponent(fileId), hit ? hit.fileName : 'report.docx');
}

async function downloadLatestInstanceFile(instanceId) {
  const projectInst = (state.currentProject && state.currentProject.instances || []).find(x => x.id === instanceId);
  if (!projectInst || !projectInst.latestFileId || projectInst.status !== '已定稿') {
    toast('这份立项还没有确认定稿，暂不能下载。', 'danger');
    return;
  }
  await downloadBlob('/api/report-instances/' + instanceId + '/file?fileId=' + encodeURIComponent(projectInst.latestFileId), projectInst.latestFileName || 'report.docx');
}

async function batchDownloadInstances(root, actions) {
  const ids = Array.from(state.selectedInstanceIds);
  if (!ids.length) return;
  const ready = (state.currentProject.instances || []).filter(x => ids.includes(x.id) && x.latestFileId && x.status === '已定稿');
  if (!ready.length) {
    toast('选中的实例还没有已定稿文件，请先进入预览页确认。', 'danger');
    return;
  }
  for (const inst of ready) {
    await downloadBlob('/api/report-instances/' + inst.id + '/file?fileId=' + encodeURIComponent(inst.latestFileId), inst.latestFileName || 'report.docx');
  }
  toast('已开始下载 ' + ready.length + ' 份报告。', 'ok');
  if (ready.length < ids.length) toast('有 ' + (ids.length - ready.length) + ' 份尚未定稿，暂未下载。', 'info');
  await openProject(root, actions, state.currentProject.id);
}

function uploadTemplate(root, actions) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.docx';
  input.onchange = async () => {
    const f = input.files && input.files[0];
    if (!f) return;
    if (!/\.docx$/i.test(f.name)) {
      toast('请选择 .docx 格式的模板文件。', 'danger');
      return;
    }
    try {
      const b64 = await readDocxAsBase64(f);
      await api('/reports', { method: 'POST', body: { name: f.name.replace(/\.docx$/i, ''), fileBase64: b64 } });
      await refreshTemplates();
      toast('模板上传成功。需要查看时点击模板卡片上的“预览”。', 'ok');
      state.mode = 'templates';
      renderCurrent(root, actions);
    } catch (e) {
      toast(e.message || '模板上传失败', 'danger');
    }
  };
  input.click();
}

export async function render(root, actions) {
  if (!state.projects.length) await refreshProjects();
  if (!state.templates.length) await refreshTemplates();
  if (state.mode === 'project' && state.currentProject) {
    const r = await api('/report-projects/' + state.currentProject.id);
    state.currentProject = r.item;
  }
  if (state.mode === 'instance' && state.currentInstance) {
    const r = await api('/report-instances/' + state.currentInstance.id);
    state.currentInstance = r.item;
  }
  renderCurrent(root, actions);
}
