// 项目进度：政府项目申报 —— 单一列表视图（类别 × 阶段 × 搜索 三重叠加过滤）。
// 顶栏：类别 chips + 搜索 + 共 N 项；阶段 tab 行（6 阶段，带数量徽章）。
// 卡片：客户名+截止日角标、类别·批次、阶段徽章(可点→切到该阶段)、进度条、负责人+材料 1/3、材料清单(checkbox 即时 toggle)、备注、推进/回退/编辑/删除。
// 勾完最后一个材料 → 自动弹"推进入下一阶段"确认框；取消勾选 → 删除线立即移除。
import { api } from '../api.js';
import { esc, openModal, icon, confirmDialog, toast } from './util.js';

// 材料按「类别 × 阶段」二维分布：每个阶段独立清单，进入对应阶段才看到对应材料。
// 依据：政府申报项目各阶段实际工作产出（筹备→准备/规划；材料攻坚→证明/制度；
// 审计财务→审计报告/归集表；系统申报→系统填报终版；评审核查→补充材料/核查；
// 公示领证→公示异议/档案）。
const MATERIAL_BY_STAGE = {
  hightech: {
    prepare: [
      '高新技术企业认定申请书（初稿）',
      '企业基本信息表',
      '人员花名册（姓名/学历/专业/岗位）',
      '知识产权梳理清单（已授权 + 在审）',
      '研发项目规划草案（未来 3 年 RD 立项）',
      '研发费用年度预算表',
      '企业内部立项决议',
    ],
    material: [
      '知识产权证明材料（专利证书 / 软著登记证书）',
      '研发项目立项证明（RD 清单 + 立项报告）',
      '科技成果转化证明材料（合同 / 发票 / 检测报告）',
      '科技人员证明（学历证书 / 社保证明 / 劳动合同）',
      '企业研究开发活动证明（研发管理制度 / 设备清单）',
      '研发组织管理水平证明材料',
      '企业职工人数统计表',
      '企业资质证书（ISO / 行业资质）',
    ],
    audit: [
      '近三个会计年度研发费用专项审计报告',
      '高新技术产品（服务）收入专项审计报告',
      '近三个会计年度财务审计报告',
      '研发费用辅助账及归集表',
      '近三个会计年度企业所得税年度纳税申报表',
    ],
    submit: [
      '高新技术企业认定申请书（盖章终版）',
      '系统填报数据终版（含全部附件）',
      '系统填报截图（首页 / 列表页 / 附件清单）',
      '附件上传完整性核对清单',
      '真实性承诺书（签字盖章）',
    ],
    review: [
      '评审专家反馈意见及补充材料清单',
      '现场核查准备资料（原件 / 凭证 / 现场布置）',
      'PPT 汇报材料（含核心指标 + 产品演示）',
      '财务凭证原件备查',
    ],
    grant: [
      '公示期异议应对材料',
      '公示查询截图（官方平台）',
      '证书领取登记表',
      '档案归档清单（电子 + 纸质）',
      '高新企业证后维护计划',
    ],
  },
  zjtx: {
    prepare: [
      '专精特新中小企业申请书（初稿）',
      '企业基本情况表',
      '主导产品梳理清单（行业地位 / 市占率）',
      '近三年经营数据统计',
      '研发人员花名册',
      '知识产权梳理清单',
    ],
    material: [
      '知识产权证明材料（专利 / 软著 / 商标）',
      '研发费用明细表及证明材料',
      '主导产品情况说明（性能优势 / 市场占有率）',
      '企业数字化水平评测结果',
      '科技人员及研发人员占比说明（含社保证明）',
      '企业荣誉资质证书',
    ],
    audit: [
      '近两年财务审计报告',
      '研发投入证明材料',
      '主导产品收入专项审计',
      '数字化评测佐证材料',
    ],
    submit: [
      '专精特新中小企业申请书（盖章终版）',
      '系统填报数据终版',
      '系统截图（首页 / 附件清单）',
      '真实性承诺书（签字盖章）',
    ],
    review: [
      '评审反馈意见及补充材料',
      '现场核查准备资料',
      'PPT 汇报材料',
      '财务凭证原件备查',
    ],
    grant: [
      '公示期异议应对材料',
      '公示查询截图',
      '证书领取登记表',
      '档案归档清单',
      '证后维护与复核准备',
    ],
  },
  techsme: {
    prepare: [
      '科技型中小企业信息表（初稿）',
      '企业基本信息表',
      '人员花名册',
      '知识产权梳理清单',
      '研发费用情况摸底表',
    ],
    material: [
      '科技型中小企业信息表（系统在线填报）',
      '企业营业执照副本',
      '职工人数及研发人员占比说明',
      '知识产权证明材料（如有）',
    ],
    audit: [
      '上年度财务报表',
      '研发费用辅助账',
      '研发费用归集表',
      '近一年社保证明',
    ],
    submit: [
      '系统填报终版（在线填报确认）',
      '系统截图',
      '真实性承诺书',
    ],
    review: [
      '评价机构反馈材料',
      '补充资料',
      '财务凭证原件',
    ],
    grant: [
      '入库查询截图',
      '档案归档清单',
      '下一年度评价准备',
    ],
  },
  subsidy: {
    prepare: [
      '项目申报书 / 资金申请报告（初稿）',
      '企业基本信息表',
      '项目基本情况表',
      '申报条件自查表',
      '前期调研材料',
    ],
    material: [
      '项目可行性研究报告',
      '项目实施方案',
      '项目投资计划明细',
      '前期工作证明材料（立项 / 备案 / 批复）',
      '项目相关合同 / 协议',
    ],
    audit: [
      '近两年财务审计报告',
      '项目投资证明材料（合同 / 发票 / 付款凭证）',
      '项目专项审计报告',
      '企业纳税证明',
      '社保缴纳证明',
    ],
    submit: [
      '项目申报书 / 资金申请报告（盖章终版）',
      '系统填报数据终版',
      '附件上传核对清单',
      '真实性承诺书',
    ],
    review: [
      '评审反馈及补充材料',
      '现场核查准备资料',
      '答辩 PPT',
      '佐材料原件',
    ],
    grant: [
      '公示期异议应对材料',
      '公示查询截图',
      '资金拨付确认',
      '项目档案归档',
      '项目验收准备材料',
    ],
  },
  other: {
    prepare: ['项目申请书（初稿）','企业基本信息表','前期调研材料'],
    material: ['项目相关证明材料','佐证材料汇总'],
    audit: ['财务相关证明','审计报告（如需）'],
    submit: ['项目申请书（盖章终版）','系统填报数据','承诺书'],
    review: ['评审反馈材料','补充资料'],
    grant: ['公示截图','档案归档','证书领取'],
  },
};
const DEFAULT_MAT_LIMIT = 5; // 卡片默认展示材料条数，超出显示「展开全部」

// 项目类别 → 阶段模板。key 统一，label 个性化。
const CATEGORIES = {
  hightech: { label: '高新技术企业', color: '#6366f1', stages: [
    { key: 'prepare', label: '筹备启动' }, { key: 'material', label: '材料攻坚' },
    { key: 'audit', label: '审计财务' }, { key: 'submit', label: '系统申报' },
    { key: 'review', label: '评审核查' }, { key: 'grant', label: '公示领证' },
  ]},
  zjtx: { label: '专精特新', color: '#8b5cf6', stages: [
    { key: 'prepare', label: '培育储备' }, { key: 'material', label: '材料编制' },
    { key: 'audit', label: '审计财务' }, { key: 'submit', label: '系统申报' },
    { key: 'review', label: '评审核查' }, { key: 'grant', label: '公示认定' },
  ]},
  techsme: { label: '科技型中小企业', color: '#22d3ee', stages: [
    { key: 'prepare', label: '自评入库' }, { key: 'material', label: '资料填报' },
    { key: 'audit', label: '财务归集' }, { key: 'submit', label: '平台提交' },
    { key: 'review', label: '形式审查' }, { key: 'grant', label: '审核公示' },
  ]},
  subsidy: { label: '政府补贴/专项', color: '#f59e0b', stages: [
    { key: 'prepare', label: '政策匹配' }, { key: 'material', label: '材料编制' },
    { key: 'audit', label: '审计财务' }, { key: 'submit', label: '提交申报' },
    { key: 'review', label: '部门审核' }, { key: 'grant', label: '公示拨付' },
  ]},
  other: { label: '其他项目', color: '#64748b', stages: [
    { key: 'prepare', label: '筹备' }, { key: 'material', label: '执行' },
    { key: 'audit', label: '财务' }, { key: 'submit', label: '申报' },
    { key: 'review', label: '审核' }, { key: 'grant', label: '完成' },
  ]},
};
const CAT_LIST = Object.entries(CATEGORIES).map(([k, v]) => ({ value: k, label: v.label }));
const STAGE_KEYS = ['prepare', 'material', 'audit', 'submit', 'review', 'grant'];
// 阶段 tab 行始终使用通用阶段标签（与原"看板"一致），与卡片上类别特定的标签区分
const STAGE_TAB_LABEL = {
  prepare: '筹备启动', material: '材料攻坚', audit: '审计财务',
  submit: '系统申报', review: '评审核查', grant: '公示领证',
};

const catOf = (k) => CATEGORIES[k] || CATEGORIES.other;
const stageLabel = (cat, key) => (catOf(cat).stages.find(s => s.key === key) || {}).label || key;
const nextStageKey = (key) => {
  const i = STAGE_KEYS.indexOf(key);
  return i >= 0 && i < STAGE_KEYS.length - 1 ? STAGE_KEYS[i + 1] : null;
};
const prevStageKey = (key) => {
  const i = STAGE_KEYS.indexOf(key);
  return i > 0 ? STAGE_KEYS[i - 1] : null;
};

// materials: [{name, done}] <-> 文本（每行一项，行首 [x] 表示完成）
function parseMaterials(text) {
  return String(text || '').split('\n').map(s => s.trim()).filter(Boolean).map(line => {
    const m = line.match(/^\[([ xX])\]\s*(.+)$/);
    if (m) return { name: m[2].trim(), done: m[1].toLowerCase() === 'x' };
    return { name: line, done: false };
  });
}
function materialsToText(list) {
  return (list || []).map(m => (m.done ? '[x] ' : '[ ] ') + m.name).join('\n');
}
function materialsDone(list) {
  const l = list || [];
  if (!l.length) return null;
  return l.filter(m => m.done).length + '/' + l.length;
}
function materialsAllDone(list) {
  const l = list || [];
  return l.length > 0 && l.every(m => m.done);
}

// 截止日辅助
function daysUntil(dateStr) {
  if (!dateStr) return null;
  const d = new Date(dateStr + 'T00:00:00');
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return Math.round((d - today) / 86400000);
}
function dueChip(it) {
  if (!it.due) return '';
  const n = daysUntil(it.due);
  const prog = Number(it.progress) || 0;
  const overdue = n < 0 && prog < 100;
  const soon = n >= 0 && n <= 7;
  let cls = 'due-chip';
  let text = '';
  if (overdue) { cls += ' due-overdue'; text = '逾期 ' + Math.abs(n) + ' 天'; }
  else if (n === 0) { cls += ' due-soon'; text = '今天截止'; }
  else if (soon) { cls += ' due-soon'; text = n + ' 天后'; }
  else { text = n + ' 天后'; }
  return '<span class="' + cls + '">' + icon('clock', 'btn-ico') + esc(text) + '</span>';
}

// 全局视图状态
let filterCat = '';         // '' = 全部
let filterStage = '';       // '' = 全部
let searchTerm = '';
let viewMode = 'list';      // 'list' | 'summary'
const expandedMats = new Set(); // 已展开全部材料的项目 id

function cardHtml(it) {
  const cat = catOf(it.category);
  const prog = Number(it.progress) || 0;
  const curList = it.materialsByStage?.[it.stage] || it.materials || [];
  const mats = materialsDone(curList);
  const canAdvance = materialsAllDone(curList) && nextStageKey(it.stage) != null && prog < 100;
  const canRollback = prevStageKey(it.stage) != null;
  return `<div class="task proj-card" style="--cat:${cat.color}">
    <div class="card-head">
      <span class="cat-dot" style="background:${cat.color}"></span>
      <div class="card-client">${esc(it.client || it.name || '未命名项目')}</div>
      ${dueChip(it)}
    </div>
    <div class="card-sub">${esc(cat.label)} · ${esc(it.batch || '—')}</div>
    <div class="badge stage-badge clickable" data-jump-stage="${it.stage}" style="color:${cat.color};background:${cat.color}22" title="点击只看「${esc(stageLabel(it.category, it.stage))}」阶段">
      ${icon('flag', 'btn-ico')} ${esc(stageLabel(it.category, it.stage))}
    </div>
    <div class="progress-bar"><span style="width:${prog}%;background:${cat.color}"></span></div>
    <div class="card-meta">
      <span>${icon('user', 'btn-ico')} ${esc(it.owner || '—')}</span>
      <span>${icon('checkCircle', 'btn-ico')} ${esc(mats || '—')}</span>
    </div>
    ${(it.materialsByStage?.[it.stage] || it.materials || []).length ? (() => {
      const list = it.materialsByStage?.[it.stage] || it.materials || [];
      const expanded = expandedMats.has(it.id);
      const visible = expanded ? list : list.slice(0, DEFAULT_MAT_LIMIT);
      const hidden = list.length - visible.length;
      return `
      <div class="mat-block">
        <div class="mat-head">材料清单 <span class="mat-count" data-matcount="${it.id}">${esc(mats)}</span>
          <button class="mat-add" data-addmat="${it.id}" title="添加新材料">${icon('plus', 'btn-ico')}添加</button>
        </div>
        <div class="mat-list">
          ${visible.map((m, i) => `
            <label class="mat-item">
              <input type="checkbox" data-mat="${it.id}" data-idx="${i}" ${m.done ? 'checked' : ''}/>
              <span class="${m.done ? 'done' : ''}">${esc(m.name)}</span>
              <button class="mat-del" data-delmat="${it.id}" data-idx="${i}" title="删除该材料">×</button>
            </label>`).join('')}
        </div>
        ${list.length > DEFAULT_MAT_LIMIT ? `
          <button class="mat-toggle" data-toggle-mats="${it.id}">${icon(expanded ? 'chevronUp' : 'chevronDown', 'btn-ico')}${expanded ? '收起' : '展开全部（' + list.length + ' 项）'}</button>
        ` : ''}
      </div>`;
    })() : `
      <div class="mat-block">
        <div class="mat-head">材料清单 <span class="mat-count">0/0</span>
          <button class="mat-add" data-addmat="${it.id}" title="添加新材料">${icon('plus', 'btn-ico')}添加</button>
        </div>
        <div class="mat-empty">暂无材料，点击「添加」补充</div>
      </div>`}
    ${it.note ? `<div class="card-note">${esc(it.note)}</div>` : ''}
    <div class="task-actions stage-actions">
      ${canAdvance ? `<button class="btn primary sm" data-advance="${it.id}">${icon('arrowRight', 'btn-ico')}推进入下一阶段</button>` : ''}
      ${canRollback ? `<button class="btn ghost sm" data-rollback="${it.id}">${icon('arrowLeft', 'btn-ico')}回退到上一阶段</button>` : ''}
    </div>
    <div class="task-actions">
      <button class="btn ghost sm" data-edit="${it.id}">${icon('edit', 'btn-ico')}编辑</button>
      <button class="btn danger sm" data-del="${it.id}">${icon('trash', 'btn-ico')}删除</button>
    </div>
  </div>`;
}

function openProjectModal(it, view, actions, ctx) {
  const isEdit = !!it;
  const initCat = it ? it.category : (filterCat || 'hightech');
  const initStage = it ? it.stage : 'prepare';
  // 模板按 (cat, stage) 取字符串版
  const tpl = (cat, stage) => (MATERIAL_BY_STAGE[cat]?.[stage] || []).map(n => '[ ] ' + n).join('\n');
  // 编辑模式：显示当前阶段已存材料；新建模式：显示当前类别+阶段模板
  const materialsVal = (cat, stage) => {
    if (isEdit) return materialsToText(it.materialsByStage?.[stage] || it.materials || []);
    return tpl(cat, stage);
  };
  openModal({
    title: isEdit ? '编辑申报项目' : '新建申报项目',
    submitText: isEdit ? '保存' : '创建',
    fields: [
      { name: 'client', label: '客户企业', placeholder: '如：深圳市XX科技有限公司', value: it ? it.client : '' },
      { name: 'category', label: '项目类别', type: 'select', options: CAT_LIST, value: initCat,
        onChange: (val, select) => {
          // 类别切换 → 同步刷新当前阶段的材料 textarea（编辑模式显示数据；新建模式显示模板）
          const ta = select.closest('.modal-body').querySelector('[name="materials"]');
          const stEl = select.closest('.modal-body').querySelector('[name="stage"]');
          if (ta && stEl) ta.value = materialsVal(val, stEl.value);
        } },
      { name: 'name', label: '项目名称（留空按类别+批次生成）', placeholder: '如：2026年高新技术企业认定', value: it ? it.name : '' },
      { name: 'batch', label: '申报批次 / 年度', placeholder: '如：2026 第一批', value: it ? it.batch : '' },
      { name: 'stage', label: '当前阶段（材料清单按阶段分布）', type: 'select', options: STAGE_KEYS.map(k => ({ value: k, label: STAGE_TAB_LABEL[k] })), value: initStage,
        onChange: (val, select) => {
          // 切阶段 → 切到该阶段材料
          const ta = select.closest('.modal-body').querySelector('[name="materials"]');
          const catEl = select.closest('.modal-body').querySelector('[name="category"]');
          if (ta && catEl) ta.value = materialsVal(catEl.value, val);
        } },
      { name: 'progress', label: '整体进度 (%)', type: 'number', value: it ? it.progress : 0 },
      { name: 'owner', label: '负责人', value: it ? it.owner : '' },
      { name: 'due', label: '关键截止日', type: 'date', value: it ? it.due : '' },
      { name: 'materials', label: '材料清单（仅当前阶段；每行一项，行首 [x] 表示已完成；其它阶段材料在项目卡片切换阶段后显示）', type: 'textarea', rows: 8, value: materialsVal(initCat, initStage) },
      { name: 'note', label: '备注', type: 'textarea', rows: 2, value: it ? it.note : '' },
    ],
    onSubmit: async (v) => {
      const curStageList = parseMaterials(v.materials);
      let materialsByStage;
      if (isEdit && it.materialsByStage) {
        // 编辑模式：保留其它阶段数据，仅更新当前阶段
        materialsByStage = Object.assign({}, it.materialsByStage, { [v.stage]: curStageList });
      } else if (isEdit && it.materials) {
        // 旧数据迁移：旧平铺数组归到「提交阶段」（v.stage 是用户最后选的阶段）
        materialsByStage = { prepare: [], material: [], audit: [], submit: [], review: [], grant: [] };
        materialsByStage[v.stage] = curStageList;
      } else {
        // 新建模式：所有阶段都按类别初始化（done 全部 false）
        materialsByStage = STAGE_KEYS.reduce((m, k) => {
          m[k] = (MATERIAL_BY_STAGE[v.category]?.[k] || []).map(n => ({ name: n, done: false }));
          return m;
        }, {});
      }
      const payload = {
        client: v.client, category: v.category, name: v.name, batch: v.batch,
        stage: v.stage, progress: Number(v.progress) || 0, owner: v.owner, due: v.due,
        materialsByStage, note: v.note,
      };
      if (isEdit) await api('/projects/' + it.id, { method: 'PUT', body: payload });
      else await api('/projects', { method: 'POST', body: payload });
      render(view, actions, ctx);
    },
  });
}

// 推进到下一阶段：弹确认 → 写入新 stage、进度 0、新阶段材料按类别模板初始化（其它阶段数据保留）
function advanceStage(it, view, actions, ctx) {
  const next = nextStageKey(it.stage);
  if (!next) return;
  const nextLabel = stageLabel(it.category, next);
  const nextMats = (MATERIAL_BY_STAGE[it.category]?.[next] || []).map(n => ({ name: n, done: false }));
  confirmDialog({
    title: '推进到下一阶段？',
    message: '「' + (it.client || it.name) + '」将进入「' + nextLabel + '」阶段。\n· 当前进度归零（0%）\n· 新阶段材料清单已按类别自动初始化（' + nextMats.length + ' 项，全部未完成），其它阶段数据保留。',
    okText: '确定推进',
    onOk: async () => {
      const mbs = Object.assign({}, it.materialsByStage || {}, { [next]: nextMats });
      await api('/projects/' + it.id, { method: 'PUT', body: { stage: next, progress: 0, materialsByStage: mbs } });
      render(view, actions, ctx);
    },
  });
}

// 回退到上一阶段：进度归零，原阶段材料按类别模板重新初始化
function rollbackStage(it, view, actions, ctx) {
  const prev = prevStageKey(it.stage);
  if (!prev) return;
  const prevLabel = stageLabel(it.category, prev);
  const prevMats = (MATERIAL_BY_STAGE[it.category]?.[prev] || []).map(n => ({ name: n, done: false }));
  confirmDialog({
    title: '回退到上一阶段？',
    message: '「' + (it.client || it.name) + '」将回到「' + prevLabel + '」阶段。\n· 当前进度归零（0%）\n· 该阶段材料清单已按类别重新初始化（' + prevMats.length + ' 项，全部未完成），其它阶段数据保留。',
    okText: '确定回退',
    onOk: async () => {
      const mbs = Object.assign({}, it.materialsByStage || {}, { [prev]: prevMats });
      await api('/projects/' + it.id, { method: 'PUT', body: { stage: prev, progress: 0, materialsByStage: mbs } });
      render(view, actions, ctx);
    },
  });
}

// 删除二次确认
function confirmDelete(id, view, actions, ctx, items) {
  const it = items.find(x => String(x.id) === id);
  const name = it ? (it.client || it.name) : '';
  confirmDialog({
    title: '删除该项目？',
    message: '「' + name + '」将被永久删除，无法恢复。',
    okText: '删除',
    danger: true,
    onOk: async () => {
      await api('/projects/' + id, { method: 'DELETE' });
      render(view, actions, ctx);
    },
  });
}

// 添加新材料：卡片「+添加」→ 单字段弹窗 → 追加到项目当前阶段 materials
function addMaterial(id, view, actions, ctx, items) {
  const it = items.find(x => String(x.id) === id); if (!it) return;
  openModal({
    title: '添加材料',
    submitText: '添加',
    fields: [
      { name: 'name', label: '材料名称', placeholder: '如：2026年度财务审计报告' },
    ],
    onSubmit: async (v) => {
      const n = (v.name || '').trim();
      if (!n) throw new Error('材料名称不能为空');
      const mbs = it.materialsByStage || (it.materialsByStage = { prepare: [], material: [], audit: [], submit: [], review: [], grant: [] });
      const mats = mbs[it.stage] || (mbs[it.stage] = []);
      if (mats.some(m => m.name === n)) throw new Error('该材料已在「' + STAGE_TAB_LABEL[it.stage] + '」清单中');
      mats.push({ name: n, done: false });
      await api('/projects/' + id, { method: 'PUT', body: { materialsByStage: mbs } });
      toast('已添加：' + n, 'ok');
      render(view, actions, ctx);
    },
  });
}

// 删除单项材料：二次确认后从当前阶段清单移除
function removeMaterial(btn, view, actions, ctx, items) {
  const id = btn.dataset.delmat, idx = Number(btn.dataset.idx);
  const it = items.find(x => String(x.id) === id); if (!it) return;
  const mbs = it.materialsByStage || {};
  const mats = mbs[it.stage] || [];
  const name = mats[idx] ? mats[idx].name : '';
  if (!name) return;
  confirmDialog({
    title: '删除该材料？',
    message: '将从「' + (it.client || it.name) + '」的「' + STAGE_TAB_LABEL[it.stage] + '」阶段材料清单中移除：' + name,
    okText: '删除',
    danger: true,
    onOk: async () => {
      mats.splice(idx, 1);
      mbs[it.stage] = mats;
      await api('/projects/' + id, { method: 'PUT', body: { materialsByStage: mbs } });
      render(view, actions, ctx);
    },
  });
}

// 计算汇总数据（保留）
function computeSummary(allItems) {
  const total = allItems.length;
  const active = allItems.filter(it => Number(it.progress) < 100).length;
  const done = total - active;
  const overdue = allItems.filter(it => {
    const n = daysUntil(it.due); return n != null && n < 0 && Number(it.progress) < 100;
  });
  const thisWeek = allItems.filter(it => {
    const n = daysUntil(it.due); return n != null && n >= 0 && n <= 7;
  });
  const thisMonth = allItems.filter(it => {
    const n = daysUntil(it.due); return n != null && n >= 0 && n <= 30;
  });
  const stages = catOf(filterCat || 'hightech').stages;
  const stageCounts = stages.map(s => ({
    key: s.key, label: s.label,
    count: allItems.filter(it => (filterCat ? it.category === filterCat : true) && it.stage === s.key).length,
  }));
  const catCounts = CAT_LIST.map(c => ({
    key: c.value, label: c.label, color: CATEGORIES[c.value].color,
    count: allItems.filter(it => it.category === c.value).length,
  }));
  const ownerMap = new Map();
  allItems.forEach(it => {
    const o = it.owner || '未分配';
    const cur = ownerMap.get(o) || { name: o, total: 0, overdue: 0, active: 0 };
    cur.total++;
    if (Number(it.progress) < 100) cur.active++;
    const n = daysUntil(it.due);
    if (n != null && n < 0 && Number(it.progress) < 100) cur.overdue++;
    ownerMap.set(o, cur);
  });
  const matGap = allItems.map(it => {
    const list = it.materials || [];
    const undone = list.filter(m => !m.done).length;
    return { it, undone, total: list.length };
  }).filter(x => x.total > 0 && x.undone > 0 && Number(x.it.progress) < 100)
    .sort((a, b) => b.undone - a.undone).slice(0, 6);
  const upcoming = allItems.filter(it => it.due && Number(it.progress) < 100)
    .sort((a, b) => daysUntil(a.due) - daysUntil(b.due)).slice(0, 6);
  return { total, active, done, overdue, thisWeek, thisMonth, stageCounts, catCounts, ownerMap, matGap, upcoming };
}

function focusItemHtml(it, kind, extra) {
  const cat = catOf(it.category);
  const n = daysUntil(it.due);
  let badge = '';
  if (kind === 'overdue') badge = `<span class="badge focus-badge" style="background:#ef444422;color:#f87171">逾期 ${Math.abs(n)} 天</span>`;
  else if (kind === 'soon') badge = `<span class="badge focus-badge" style="background:#f59e0b22;color:#fbbf24">${n === 0 ? '今天' : n + ' 天后'}</span>`;
  else if (kind === 'mat') badge = `<span class="badge focus-badge" style="background:#6366f122;color:#818cf8">${esc(extra || '')}</span>`;
  else if (kind === 'due') badge = it.due ? `<span class="badge focus-badge" style="background:#22d3ee22;color:#22d3ee">${esc(it.due)}</span>` : '';
  return `<li class="focus-item" data-edit="${it.id}">
    <span class="cat-dot" style="background:${cat.color}"></span>
    <div class="focus-main">
      <div class="focus-title">${esc(it.client || it.name || '未命名')}</div>
      <div class="focus-sub">${esc(cat.label)} · ${esc(stageLabel(it.category, it.stage))} · ${esc(it.owner || '—')}</div>
    </div>
    ${badge}
  </li>`;
}

// 单一列表视图：顶栏（chips+搜索+统计）+ 阶段 tab 行（带数量徽章）+ 项目网格
function renderList(view, actions, ctx, allItems) {
  // 过滤
  const filtered = allItems.filter(it => {
    if (filterCat && it.category !== filterCat) return false;
    if (filterStage && it.stage !== filterStage) return false;
    if (searchTerm) {
      const q = searchTerm.toLowerCase();
      if (!(it.client || '').toLowerCase().includes(q) && !(it.name || '').toLowerCase().includes(q)) return false;
    }
    return true;
  });
  // 按截止日升序（无截止日末位）
  filtered.sort((a, b) => {
    const da = a.due ? new Date(a.due).getTime() : Infinity;
    const db = b.due ? new Date(b.due).getTime() : Infinity;
    return da - db;
  });
  // 阶段 tab 数量 = 当前类别下各阶段的项目数（全部类别时不含类别过滤）
  const inCat = filterCat ? allItems.filter(it => it.category === filterCat) : allItems;
  const stageCount = {};
  STAGE_KEYS.forEach(k => stageCount[k] = 0);
  inCat.forEach(it => { stageCount[it.stage] = (stageCount[it.stage] || 0) + 1; });
  const allCount = inCat.length;

  view.innerHTML = `
    <div class="proj-toolbar">
      <div class="chips">
        <button class="chip ${!filterCat ? 'active' : ''}" data-cat="">全部</button>
        ${CAT_LIST.map(c => `<button class="chip ${filterCat === c.value ? 'active' : ''}" data-cat="${c.value}">${esc(c.label)}</button>`).join('')}
      </div>
      <div class="search-box">
        ${icon('search', 'btn-ico')}
        <input id="proj-search" type="text" placeholder="搜索客户 / 项目名" value="${esc(searchTerm)}"/>
      </div>
      <div class="proj-stat">
        <span class="tag">共 ${filtered.length} 项</span>
        ${filterCat ? `<span class="tag" style="color:${CATEGORIES[filterCat].color}">${esc(CATEGORIES[filterCat].label)}</span>` : ''}
        ${filterStage ? `<span class="tag" style="color:#818cf8">${esc(STAGE_TAB_LABEL[filterStage])}</span>` : ''}
      </div>
    </div>
    <div class="stage-tabs" role="tablist">
      <button class="stage-tab ${!filterStage ? 'active' : ''}" data-stage="" role="tab">
        <span class="stage-tab-icon">${icon('layoutGrid', 'btn-ico')}</span>
        <span class="stage-tab-label">全部阶段</span>
        <span class="stage-tab-count">${allCount}</span>
      </button>
      ${STAGE_KEYS.map(k => `
        <button class="stage-tab ${filterStage === k ? 'active' : ''} ${stageCount[k] === 0 ? 'is-zero' : ''}" data-stage="${k}" role="tab" title="只看「${esc(STAGE_TAB_LABEL[k])}」阶段">
          <span class="stage-tab-icon">${icon('flag', 'btn-ico')}</span>
          <span class="stage-tab-label">${esc(STAGE_TAB_LABEL[k])}</span>
          <span class="stage-tab-count">${stageCount[k]}</span>
        </button>`).join('')}
    </div>
    ${filtered.length ? `
      <div class="proj-grid">
        ${filtered.map(cardHtml).join('')}
      </div>
    ` : `
      <div class="empty-state">
        <div class="empty-ico">${icon('briefcase')}</div>
        <div class="empty-title">${filterCat || filterStage ? '没有符合条件的项目' : '还没有任何申报项目'}</div>
        <div class="empty-sub">${filterCat || filterStage ? '调整筛选条件，或' : ''}点击右上角「新建申报项目」开始</div>
      </div>
    `}`;
  bindListEvents(view, actions, ctx, allItems);
}

function renderSummaryView(view, actions, ctx, allItems, sum) {
  const maxStage = Math.max(1, ...sum.stageCounts.map(s => s.count));
  const maxCat = Math.max(1, ...sum.catCounts.map(c => c.count));
  const owners = Array.from(sum.ownerMap.values()).sort((a, b) => b.active - a.active);

  view.innerHTML = `
    <div class="sum-grid">
      <div class="sum-col">
        <div class="stat-row">
          <div class="stat-card">
            <div class="stat-icon" style="background:#6366f122;color:#818cf8">${icon('briefcase', 'stat-ico')}</div>
            <div><div class="stat-num">${sum.total}</div><div class="stat-lbl">申报项目总数</div></div>
          </div>
          <div class="stat-card">
            <div class="stat-icon" style="background:#22d3ee22;color:#22d3ee">${icon('clock', 'stat-ico')}</div>
            <div><div class="stat-num">${sum.active}</div><div class="stat-lbl">进行中</div></div>
          </div>
          <div class="stat-card ${sum.overdue.length ? 'stat-warn' : ''}">
            <div class="stat-icon" style="background:#ef444422;color:#f87171">${icon('alertTriangle', 'stat-ico')}</div>
            <div><div class="stat-num">${sum.overdue.length}</div><div class="stat-lbl">已逾期</div></div>
          </div>
          <div class="stat-card ${sum.thisWeek.length ? 'stat-warn' : ''}">
            <div class="stat-icon" style="background:#f59e0b22;color:#fbbf24">${icon('clock', 'stat-ico')}</div>
            <div><div class="stat-num">${sum.thisWeek.length}</div><div class="stat-lbl">本周截止</div></div>
          </div>
          <div class="stat-card">
            <div class="stat-icon" style="background:#10b98122;color:#34d399">${icon('checkCircle', 'stat-ico')}</div>
            <div><div class="stat-num">${sum.done}</div><div class="stat-lbl">已完成</div></div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-title">阶段分布${filterCat ? ' · ' + esc(catOf(filterCat).label) : ''}</div>
          <div class="bar-rows">
            ${sum.stageCounts.map(s => `
              <div class="bar-row">
                <div class="bar-label">${esc(s.label)}</div>
                <div class="bar-track"><div class="bar-fill" style="width:${(s.count / maxStage * 100).toFixed(1)}%"></div></div>
                <div class="bar-num">${s.count}</div>
              </div>`).join('')}
          </div>
        </div>

        <div class="panel">
          <div class="panel-title">类别分布</div>
          <div class="bar-rows">
            ${sum.catCounts.map(c => `
              <div class="bar-row">
                <div class="bar-label"><span class="cat-dot" style="background:${c.color}"></span>${esc(c.label)}</div>
                <div class="bar-track"><div class="bar-fill" style="width:${(c.count / maxCat * 100).toFixed(1)}%;background:${c.color}"></div></div>
                <div class="bar-num">${c.count}</div>
              </div>`).join('')}
          </div>
        </div>

        <div class="panel">
          <div class="panel-title">负责人负载</div>
          <div class="owner-grid">
            ${owners.length ? owners.map(o => `
              <div class="owner-card ${o.overdue ? 'owner-warn' : ''}">
                <div class="owner-name">${icon('user', 'btn-ico')} ${esc(o.name)}</div>
                <div class="owner-stats">
                  <span class="tag">在办 ${o.active}</span>
                  <span class="tag">总计 ${o.total}</span>
                  ${o.overdue ? `<span class="tag tag-red">逾期 ${o.overdue}</span>` : ''}
                </div>
              </div>`).join('') : '<div class="muted" style="padding:8px 0;font-size:12px">暂无数据</div>'}
          </div>
        </div>
      </div>

      <div class="sum-col">
        <div class="panel focus-panel ${sum.overdue.length ? 'focus-warn' : ''}">
          <div class="panel-title">${icon('alertTriangle', 'btn-ico')} 已逾期 <span class="panel-count">${sum.overdue.length}</span></div>
          ${sum.overdue.length ? `
            <ul class="focus-list">
              ${sum.overdue.map(it => focusItemHtml(it, 'overdue')).join('')}
            </ul>` : '<div class="muted" style="font-size:12px;padding:6px 0">无逾期 ✓</div>'}
        </div>

        <div class="panel focus-panel ${sum.thisWeek.length ? 'focus-warn' : ''}">
          <div class="panel-title">${icon('clock', 'btn-ico')} 本周截止 <span class="panel-count">${sum.thisWeek.length}</span></div>
          ${sum.thisWeek.length ? `
            <ul class="focus-list">
              ${sum.thisWeek.map(it => focusItemHtml(it, 'soon')).join('')}
            </ul>` : '<div class="muted" style="font-size:12px;padding:6px 0">无</div>'}
        </div>

        <div class="panel">
          <div class="panel-title">${icon('list', 'btn-ico')} 材料缺失 Top 6</div>
          ${sum.matGap.length ? `
            <ul class="focus-list">
              ${sum.matGap.map(x => focusItemHtml(x.it, 'mat', x.undone + '/' + x.total)).join('')}
            </ul>` : '<div class="muted" style="font-size:12px;padding:6px 0">所有在办项目材料均已完备 ✓</div>'}
        </div>

        <div class="panel">
          <div class="panel-title">${icon('calendar', 'btn-ico')} 近期截止 Top 6</div>
          ${sum.upcoming.length ? `
            <ul class="focus-list">
              ${sum.upcoming.map(it => focusItemHtml(it, 'due')).join('')}
            </ul>` : '<div class="muted" style="font-size:12px;padding:6px 0">无</div>'}
        </div>
      </div>
    </div>`;
  bindSummaryEvents(view, actions, ctx, allItems);
}

function bindListEvents(view, actions, ctx, allItems) {
  // 类别 chips
  view.querySelectorAll('.chip').forEach(ch => {
    ch.onclick = () => { filterCat = ch.dataset.cat; render(view, actions, ctx); };
  });
  // 阶段 tab
  view.querySelectorAll('.stage-tab').forEach(t => {
    t.onclick = () => { filterStage = t.dataset.stage; render(view, actions, ctx); };
  });
  // 搜索
  const search = view.querySelector('#proj-search');
  if (search) search.oninput = (e) => { searchTerm = e.target.value; render(view, actions, ctx); };
  // 卡片操作
  view.querySelectorAll('[data-edit]').forEach(b => {
    b.onclick = () => { const it = allItems.find(x => String(x.id) === b.dataset.edit); openProjectModal(it, view, actions, ctx); };
  });
  view.querySelectorAll('[data-del]').forEach(b => {
    b.onclick = () => confirmDelete(b.dataset.del, view, actions, ctx, allItems);
  });
  view.querySelectorAll('[data-advance]').forEach(b => {
    b.onclick = () => { const it = allItems.find(x => String(x.id) === b.dataset.advance); advanceStage(it, view, actions, ctx); };
  });
  view.querySelectorAll('[data-rollback]').forEach(b => {
    b.onclick = () => { const it = allItems.find(x => String(x.id) === b.dataset.rollback); rollbackStage(it, view, actions, ctx); };
  });
  // 材料勾选：即时同步删除线 + 同步推进按钮可见性 + 勾完最后一个自动弹"推进"确认框
  view.querySelectorAll('[data-mat]').forEach(cb => {    cb.onchange = async () => {
      const id = cb.dataset.mat, idx = Number(cb.dataset.idx);
      const it = allItems.find(x => String(x.id) === id); if (!it) return;
      const mbs = it.materialsByStage || (it.materialsByStage = { prepare: [], material: [], audit: [], submit: [], review: [], grant: [] });
      const list = mbs[it.stage] || (mbs[it.stage] = []);
      const before = materialsAllDone(list);
      list[idx] = Object.assign({}, list[idx], { done: cb.checked });
      const after = materialsAllDone(list);

      // 1) 同步删除线
      const span = cb.parentElement.querySelector('span');
      if (span) span.classList.toggle('done', cb.checked);
      // 2) 同步推进按钮可见性
      const adv = view.querySelector('[data-advance="' + id + '"]');
      if (adv) {
        const canAdv = materialsAllDone(list) && nextStageKey(it.stage) != null && Number(it.progress) < 100;
        adv.style.display = canAdv ? '' : 'none';
      }
      // 3) 持久化
      try { await api('/projects/' + id, { method: 'PUT', body: { materialsByStage: mbs } }); } catch (e) {}
      const counter = view.querySelector('[data-matcount="' + id + '"]');
      if (counter) counter.textContent = materialsDone(list);

      // 4) 勾完最后一个材料 → 弹"推进"确认框
      if (!before && after && nextStageKey(it.stage) && Number(it.progress) < 100) {
        advanceStage(it, view, actions, ctx);
      }
    };
  });
  // 卡片上的阶段徽章 → 切到该阶段 tab
  view.querySelectorAll('[data-jump-stage]').forEach(el => {
    el.onclick = (e) => { e.stopPropagation(); filterStage = el.dataset.jumpStage; render(view, actions, ctx); };
  });
  // 添加材料
  view.querySelectorAll('[data-addmat]').forEach(b => {
    b.onclick = () => addMaterial(b.dataset.addmat, view, actions, ctx, allItems);
  });
  // 删除材料（阻止 label 默认触发 checkbox）
  view.querySelectorAll('[data-delmat]').forEach(b => {
    b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); removeMaterial(b, view, actions, ctx, allItems); };
  });
  // 展开 / 收起材料清单
  view.querySelectorAll('[data-toggle-mats]').forEach(b => {
    b.onclick = () => {
      const id = b.dataset.toggleMats;
      if (expandedMats.has(id)) expandedMats.delete(id); else expandedMats.add(id);
      render(view, actions, ctx);
    };
  });
}

function bindSummaryEvents(view, actions, ctx, items) {
  view.querySelectorAll('.focus-item[data-edit]').forEach(li => {
    li.onclick = () => { const it = items.find(x => String(x.id) === li.dataset.edit); openProjectModal(it, view, actions, ctx); };
  });
}

export async function render(view, actions, ctx) {
  const data = await api('/projects');
  const allItems = data.items || [];

  // 顶栏：视图切换 + 新建
  actions.innerHTML = '';
  const tabGroup = document.createElement('div');
  tabGroup.className = 'view-tabs';
  tabGroup.innerHTML = `
    <button class="view-tab ${viewMode === 'list' ? 'active' : ''}" data-vm="list">${icon('layoutGrid', 'btn-ico')}项目</button>
    <button class="view-tab ${viewMode === 'summary' ? 'active' : ''}" data-vm="summary">${icon('barChart', 'btn-ico')}汇总</button>`;
  actions.appendChild(tabGroup);
  const newBtn = document.createElement('button');
  newBtn.className = 'btn';
  newBtn.innerHTML = icon('plus', 'btn-ico') + ' 新建申报项目';
  newBtn.onclick = () => openProjectModal(null, view, actions, ctx);
  actions.appendChild(newBtn);
  tabGroup.querySelectorAll('.view-tab').forEach(b => {
    b.onclick = () => { viewMode = b.dataset.vm; render(view, actions, ctx); };
  });

  if (viewMode === 'summary') {
    const sum = computeSummary(allItems);
    renderSummaryView(view, actions, ctx, allItems, sum);
  } else {
    renderList(view, actions, ctx, allItems);
  }
}
