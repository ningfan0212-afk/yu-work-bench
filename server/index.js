// 小鱼崽工作台 —— 后端（零依赖 Node http）
// 职责：托管前端静态资源（不含 .env / server 源码）、账号令牌鉴权、六大模块数据 CRUD。
// 架构沿用 amazon-workbench：ROOT 静态托管 + /api 路由 + Bearer token；数据层为本地 JSON 文件。
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { hashPassword, verifyPassword, signToken, verifyToken } = require('./auth');
const store = require('./store');
const crawler = require('./crawler');
const docxLib = require('./docx');

// ---------- 读取项目根 .env（密钥/外部服务配置，已被 .gitignore 忽略，不进 git/前端）----------
(function loadDotEnv() {
  try {
    const txt = fs.readFileSync(path.resolve(__dirname, '..', '.env'), 'utf8');
    for (const line of txt.split('\n')) {
      const m = line.match(/^\s*([\w.-]+)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
    }
  } catch (e) { /* 无 .env 则忽略 */ }
})();

// ---------- Agnes 大模型（OpenAI 兼容 Chat Completions）----------
const AGNES_API_KEY = process.env.AGNES_API_KEY || '';
const AGNES_BASE_URL = (process.env.AGNES_BASE_URL || 'https://apihub.agnes-ai.com/v1').replace(/\/$/, '');
const AGNES_MODEL = process.env.AGNES_MODEL || 'agnes-2.0-flash';
const AGNES_SYSTEM = '你是小鱼崽工作台的 AI 助理，服务于政府项目申报第三方代理团队。擅长项目进度管理、政策解读、知识产权与专利事务、文档撰写。回答简洁、务实、可执行。';

// ---------- WPS 在线编辑（WebOffice）----------
const WPS_APP_ID = process.env.WPS_APP_ID || '';
const WPS_APP_SECRET = process.env.WPS_APP_SECRET || '';
const WPS_WEB_OFFICE_URL = process.env.WPS_WEB_OFFICE_URL || 'https://o.wpsgo.com/office';
const WPS_CALLBACK_TOKEN = process.env.WPS_CALLBACK_TOKEN || (WPS_APP_SECRET ? crypto.createHash('sha256').update(WPS_APP_SECRET).digest('hex') : '');

const ROOT = path.resolve(__dirname, '..'); // 平台根目录（含 index.html / css / js）
const SECRET = process.env.SESSION_SECRET || 'dev-secret-change-me';
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'wumeiyu';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'wumeiyu123';
const PORT = process.env.PORT || 8100; // 本机 8000 被 amazon-workbench 占用，默认 8100

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};

// ---------- 种子示例数据 ----------
function seedIfEmpty() {
  store.ensureDir();
  if (!store.read('users').length) {
    store.insert('users', {
      userId: 'u_admin', username: ADMIN_USERNAME,
      passHash: hashPassword(ADMIN_PASSWORD), displayName: '小鱼崽', role: 'admin',
    });
  }
  if (!store.read('projects').length) {
    const sample = [
      { client: '深圳市睿芯智能科技有限公司', category: 'hightech', name: '2026 年高新技术企业认定', batch: '2026 第一批', stage: 'material', progress: 45, owner: '少东家', due: '2026-09-15', materials: [{ name: '研发项目立项/验收报告', done: true }, { name: '知识产权清单(6项实用新型)', done: false }, { name: '研发费用辅助账', done: false }, { name: '专项审计报告', done: false }, { name: '科技成果转化证明', done: false }], note: '客户科技人员占比已达标，重点补知识产权与审计。' },
      { client: '厦门海拓精密制造有限公司', category: 'zjtx', name: '2026 省级专精特新认定', batch: '2026 第二批', stage: 'prepare', progress: 20, owner: '小李', due: '2026-10-30', materials: [{ name: '创新型中小企业入库证明', done: true }, { name: '近三年审计报告', done: false }, { name: '细分市场占有率说明', done: false }, { name: 'I类知识产权证书', done: false }], note: '需在 10/30 前完成线上填报与纸质报送。' },
      { client: '杭州云栖网络技术有限公司', category: 'techsme', name: '科技型中小企业入库', batch: '2026 第三批', stage: 'submit', progress: 70, owner: '小王', due: '2026-08-20', materials: [{ name: '企业自评表', done: true }, { name: '科技人员名单', done: true }, { name: '研发费用归集表', done: false }], note: '平台已提交，等待形式审查。' },
      { client: '成都智造装备有限公司', category: 'subsidy', name: '智能制造专项补贴申报', batch: '2026 市级', stage: 'review', progress: 80, owner: '少东家', due: '2026-08-10', materials: [{ name: '项目可行性研究报告', done: true }, { name: '设备采购发票', done: true }, { name: '投资备案证明', done: true }], note: '部门审核中，临近截止，催办进度。' },
      { client: '广州绿源环保科技有限公司', category: 'hightech', name: '2026 年高新技术企业认定', batch: '2026 第一批', stage: 'grant', progress: 95, owner: '小李', due: '2026-07-30', materials: [{ name: '申报书撰写', done: true }, { name: '专项审计', done: true }, { name: '专家评审答辩', done: true }, { name: '公示异议处理', done: true }], note: '已公示，待备案领证。' },
    ];
    sample.forEach(p => store.insert('projects', p));
  }
  if (!store.read('policies').length) {
    const sample = [
      { date: '2026-08-04', title: '高新技术企业认定管理系统第一批受理启动', source: '科技部火炬中心', tags: ['高企', '申报'], url: 'https://www.innocom.gov.cn', summary: '2026 年高企认定第一批网上申报通道已开放，受理截止 9 月 15 日，需先完成注册激活。' },
      { date: '2026-08-03', title: '专精特新"小巨人"申报指南发布', source: '工信部', tags: ['专精特新', '政策'], url: '', summary: '第六批专精特新"小巨人"申报聚焦细分市场占有率与发明专利，明确研发费用占比门槛。' },
      { date: '2026-08-02', title: '研发费用加计扣除新政：归集口径放宽', source: '国家税务总局', tags: ['税务', '研发'], url: 'https://www.chinatax.gov.cn', summary: '委托研发费用加计扣除比例上调，其他相关费用限额提高至 10%，利好高企与科技型中小企业。' },
      { date: '2026-08-01', title: '2026 科技型中小企业评价工作通知', source: '科技部', tags: ['科技型中小', '通知'], url: '', summary: '评价系统全年受理、分批公示，建议客户尽早入库以衔接高企与补贴申报。' },
    ];
    sample.forEach(p => store.insert('policies', p));
  }
  if (!store.read('links').length) {
    const sample = [
      { name: '高新技术企业认定管理工作网', url: 'https://www.innocom.gov.cn', builtin: true },
      { name: '国家知识产权局', url: 'https://www.cnipa.gov.cn', builtin: true },
      { name: '科技部政务服务平台', url: 'https://fuwu.most.gov.cn', builtin: true },
      { name: '国家税务总局', url: 'https://www.chinatax.gov.cn', builtin: true },
      { name: '企业邮箱', url: 'https://mail.qq.com', builtin: false },
    ];
    sample.forEach(l => store.insert('links', l));
  }
  if (!store.read('ip').length) {
    const sample = [
      { client: '深圳市睿芯智能科技有限公司', type: 'invention', name: '一种边缘计算低功耗推理方法', applicationNo: '202610123456.7', stage: 'examination', outcome: '', applicant: '深圳市睿芯智能科技有限公司', inventor: '张工', owner: '少东家', filingDate: '2026-03-12', due: '2026-08-20', progress: 60, note: '已收到第一次审查意见，需在 8/20 前提交答复并修改权利要求。', documents: [{ name: '申请文件', done: true }, { name: '实质审查请求', done: true }, { name: '第一次审查意见答复', done: false }, { name: '权利要求修改对照页', done: false }] },
      { client: '厦门海拓精密制造有限公司', type: 'utility', name: '精密五金件多工位冲压模具', applicationNo: '202620223344.5', stage: 'authorized', outcome: '', applicant: '厦门海拓精密制造有限公司', inventor: '李工', owner: '小李', filingDate: '2025-09-01', annuityDue: '2026-09-01', progress: 90, note: '已授权，下证中；年费 9/1 前缴纳第 2 年度。', documents: [{ name: '受理通知书', done: true }, { name: '授权办登手续', done: true }, { name: '年费缴纳', done: false }] },
      { client: '杭州云栖网络技术有限公司', type: 'softcopyright', name: '云栖智能排产管理系统 V1.0', applicationNo: '2026SR112233', stage: 'filing', outcome: '', applicant: '杭州云栖网络技术有限公司', inventor: '王工', owner: '小王', filingDate: '2026-07-20', due: '2026-08-25', progress: 40, note: '材料已提交中国版权保护中心，等待受理。', documents: [{ name: '源程序', done: true }, { name: '文档', done: true }, { name: '申请表', done: false }] },
      { client: '成都智造装备有限公司', type: 'invention', name: '基于视觉的工件缺陷检测方法', applicationNo: '202510556677.8', stage: 'drafting', outcome: '', applicant: '成都智造装备有限公司', inventor: '赵工', owner: '少东家', filingDate: '', due: '2026-09-30', progress: 25, note: '撰写交底书，检索查新已完成，待客户确认技术方案。', documents: [{ name: '技术交底书', done: true }, { name: '查新检索报告', done: true }, { name: '申请文件初稿', done: false }] },
      { client: '广州绿源环保科技有限公司', type: 'trademark', name: '绿源及图 第 11 类', applicationNo: '202610778899.2', stage: 'examination', outcome: '', applicant: '广州绿源环保科技有限公司', inventor: '', owner: '小李', filingDate: '2026-04-15', due: '2026-08-18', progress: 55, note: '初审中，关注是否存在近似商标驳回风险。', documents: [{ name: '商标图样', done: true }, { name: '商品清单', done: true }, { name: '驳回风险分析', done: false }] },
      { client: '深圳市睿芯智能科技有限公司', type: 'utility', name: '一种模块化物联网网关', applicationNo: '202520334455.6', stage: 'rejected', outcome: 'rejected', applicant: '深圳市睿芯智能科技有限公司', inventor: '张工', owner: '少东家', filingDate: '2024-11-02', due: '', progress: 100, note: '因缺乏创造性被驳回，已与客户沟通是否复审或重新申请。', documents: [{ name: '申请文件', done: true }, { name: '驳回决定', done: true }, { name: '复审请求', done: false }] },
      { client: '杭州云栖网络技术有限公司', type: 'design', name: '智能音箱(云栖 A1)', applicationNo: '202530112233.4', stage: 'authorized', outcome: '', applicant: '杭州云栖网络技术有限公司', inventor: '王工', owner: '小王', filingDate: '2025-06-10', annuityDue: '2026-06-10', progress: 100, note: '已授权下证，年费已逾期，需补缴并办理恢复手续。', documents: [{ name: '授权办登', done: true }, { name: '年费补缴', done: false }] },
      { client: '成都智造装备有限公司', type: 'invention', name: '一种高精度位移传感器', applicationNo: '202610998877.1', stage: 'proposal', outcome: '', applicant: '成都智造装备有限公司', inventor: '赵工', owner: '少东家', filingDate: '', due: '2026-10-15', progress: 10, note: '客户新提案，先做可专利性评估与检索查新。', documents: [{ name: '技术评估表', done: true }, { name: '检索查新', done: false }] },
    ];
    sample.forEach(p => store.insert('ip', p));
  }
  if (!store.read('tracking').length) {
    const sample = [
      { title: '南山区关于延长第三批应用场景揭榜支持行动申报截止时间的通知', category: 'fund', dept: '深圳市南山区科技创新局', region: 'nanshan', sourceName: '微信公众号（原文待补录）', sourceUrl: '', due: '2026-08-15T18:00:00', desc: '原截止 7/31，延长至 8/15 18:00，登录"Ai南山"平台提交材料。', subscribed: false, remindDays: 3 },
      { title: '2026 年深圳市龙岗区场景应用揭榜项目扶持申报指南', category: 'fund', dept: '深圳市龙岗区科技创新局', region: 'longgang', sourceName: '微信公众号（原文待补录）', sourceUrl: '', due: '2026-09-04T18:00:00', desc: '场景应用揭榜扶持，线上申报通道开放中。', subscribed: false, remindDays: 3 },
      { title: '宝安区软件产品测试奖励项目申报时间延期通知', category: 'fund', dept: '深圳市宝安区工业和信息化局', region: 'baoan', sourceName: '微信公众号（原文待补录）', sourceUrl: '', due: '2026-08-05T18:00:00', desc: '软件产品测试奖励，延期至 8/5 18:00，临近截止。', subscribed: false, remindDays: 3 },
      { title: '市工业和信息化局关于开展 2026 年深圳市企业技术中心认定工作的通知', category: 'honor', dept: '深圳市工业和信息化局', region: 'futian', sourceName: '微信公众号（原文待补录）', sourceUrl: '', due: '2026-08-20T18:00:00', desc: '市级企业技术中心认定，需提交专项材料与审计报告。', subscribed: false, remindDays: 3 },
      { title: '工业和信息化部办公厅关于开展 2026 年科技型企业孵化器申报工作的通知', category: 'honor', dept: '工业和信息化部', region: 'other', sourceName: '微信公众号（原文待补录）', sourceUrl: '', due: '2026-08-30T16:00:00', desc: '国家级科技型企业孵化器认定申报。', subscribed: false, remindDays: 3 },
      { title: '深圳市交通运输局城市工程运输车辆盲区风险防控技术"揭榜挂帅"需求榜单', category: 'other', dept: '深圳市交通运输局', region: 'futian', sourceName: '微信公众号（原文待补录）', sourceUrl: '', due: '2026-08-21T18:00:00', desc: '揭榜挂帅需求榜单，征集技术解决方案。', subscribed: false, remindDays: 3 },
      { title: '深圳市发展和改革委员会 2026 年第一批战略性新兴产业专项资金项目申报指南', category: 'fund', dept: '深圳市发展和改革委员会', region: 'futian', sourceName: '微信公众号（原文待补录）', sourceUrl: '', due: '2026-08-31T18:00:00', desc: '半导体与集成电路、生物医药、高端医疗器械等领域。', subscribed: false, remindDays: 3 },
      { title: '深圳市商务局关于延长 2026 年会展业发展扶持计划受理时间的通知', category: 'fund', dept: '深圳市商务局', region: 'futian', sourceName: '微信公众号（原文待补录）', sourceUrl: '', due: '2026-08-04T18:00:00', desc: '会展业发展扶持（市外国内参展支持），今日截止。', subscribed: false, remindDays: 3 },
      { title: '深圳市民政局 2026 年度"雏鹰展翅计划"项目通告', category: 'fund', dept: '深圳市民政局', region: 'futian', sourceName: '微信公众号（原文待补录）', sourceUrl: '', due: '2026-10-31T18:00:00', desc: '雏鹰展翅计划，周期较长可提前储备。', subscribed: false, remindDays: 3 },
      { title: '【示例·已逾期】某区 2026 年第二季度研发投入补贴申报', category: 'fund', dept: '示例部门', region: 'longhua', sourceUrl: '', due: '2026-08-01T18:00:00', desc: '此条用于演示逾期置灰效果，可删除。', subscribed: false, remindDays: 3 },
    ];
    sample.forEach(p => store.insert('tracking', p));
  }
  if (!store.read('sources').length) {
    const sample = [
      { name: '深圳市政府通知公告', url: 'https://www.sz.gov.cn/cn/xxgk/zfxxgj/tzgg/', type: 'gov', region: 'other', enabled: true, lastSync: 0, count: 0 },
      { name: '深圳市商务局', url: 'https://commerce.sz.gov.cn/', type: 'gov', region: 'futian', enabled: true, lastSync: 0, count: 0 },
      { name: '深圳市科技创新局', url: 'https://stic.sz.gov.cn/', type: 'gov', region: 'futian', enabled: true, lastSync: 0, count: 0 },
    ];
    sample.forEach(s => store.insert('sources', s));
  }
}

// ---------- 工具 ----------
function sendJSON(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 12 * 1024 * 1024) req.destroy(); });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch (e) { resolve({}); }
    });
  });
}
function authUser(req) {
  const h = req.headers['authorization'] || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  const payload = verifyToken(token, SECRET);
  if (!payload) return null;
  const user = store.query('users', { userId: payload.uid })[0];
  if (!user || user.disabled) return null; // 禁用账号 token 立即失效
  return user || null;
}

// ---------- 账号审核（仿 amazon-workbench） ----------
// 对外用户视图：剥离敏感字段；注册用户默认 disabled+pending 待管理员审核
function publicUser(u) {
  const { passHash, ...rest } = u || {};
  return Object.assign({ role: 'user', disabled: false, pending: false }, rest);
}
// 启动时确保配置的管理员账号始终为 admin 且不被禁用/待审
function ensureAdminAccount() {
  const admin = store.query('users', { username: ADMIN_USERNAME })[0];
  if (!admin) return;
  if (admin.role !== 'admin' || admin.disabled || admin.pending) {
    try {
      store.update('users', admin.id, { role: 'admin', disabled: false, pending: false });
    } catch (e) {
      console.error('[workbench] 管理员提权同步失败（不影响服务）：', e.message);
    }
  }
}
// 新注册账号：默认待管理员审核（不能登录）
function createUser(username, displayName, passHash) {
  const userId = 'u_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  const user = { userId, username, displayName, passHash, role: 'user', disabled: true, pending: true, createdAt: Date.now() };
  const id = store.insert('users', user);
  return Object.assign({ id }, user);
}

// ---------- 静态托管 ----------
function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const filePath = path.normalize(path.join(ROOT, rel));
  // 安全守卫：绝不暴露服务端密钥与源码
  if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) return res.writeHead(403).end();
  if (rel.endsWith('.env') || rel.startsWith('/server/') || rel.startsWith('/node_modules/') || rel === '/package.json')
    return res.writeHead(404).end();
  fs.readFile(filePath, (err, buf) => {
    if (err) {
      // SPA 回退：未知路径返回 index.html
      const idx = path.join(ROOT, 'index.html');
      fs.readFile(idx, (e2, b2) => {
        if (e2) return res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not Found');
        res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
        res.end(b2);
      });
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

// ---------- AI 助理 ----------
// 规则兜底（无 Agnes key 或调用失败时启用）
function aiReply(message) {
  const m = (message || '').toLowerCase();
  if (m.includes('你好') || m.includes('hi') || m.includes('hello')) return '你好，我是你的 AI 助理。可以帮你查项目、整理政策、起草文档。';
  if (m.includes('项目')) return '你可以在「项目进度」看板查看当前任务；需要我帮你新建或催办某个任务吗？';
  if (m.includes('政策')) return '「每日新闻」已按日期整理最新平台政策，建议重点看标题合规与 FBA 费用变动。';
  if (m.includes('广告') || m.includes('acos')) return '广告优化建议：先按 ACoS 分层，收割高转化词、否定无效词，再调竞价。需要我生成清单吗？';
  return '收到。当前为示例模式（规则回复），后续可接入真实大模型以获得更强的理解与生成能力。';
}

// 调用 Agnes（OpenAI 兼容 Chat Completions）— 单次请求实现
function callAgnesCore(message) {
  return new Promise((resolve, reject) => {
    if (!AGNES_API_KEY) return reject(new Error('AGNES_API_KEY 未配置'));
    let url;
    try { url = new URL(AGNES_BASE_URL + '/chat/completions'); }
    catch (e) { return reject(new Error('AGNES_BASE_URL 非法: ' + AGNES_BASE_URL)); }
    const payload = JSON.stringify({
      model: AGNES_MODEL,
      messages: [
        { role: 'system', content: AGNES_SYSTEM },
        { role: 'user', content: message },
      ],
    });
    const req = https.request({
      hostname: url.hostname,
      port: url.port || 443,
      path: url.pathname,
      method: 'POST',
      timeout: 50000,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + AGNES_API_KEY,
        'Content-Length': Buffer.byteLength(payload),
      },
    }, (resp) => {
      let data = '';
      resp.on('data', c => data += c);
      resp.on('end', () => {
        try {
          const j = JSON.parse(data);
          const text = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
          if (text) resolve(text.trim());
          else reject(new Error('HTTP ' + resp.statusCode + ' 无 choices: ' + data.slice(0, 400)));
        } catch (e) { reject(new Error('HTTP ' + resp.statusCode + ' 解析失败: ' + data.slice(0, 400))); }
      });
    });
    req.on('error', e => reject(new Error('NET ' + (e.code || e.name || 'ERR') + ' ' + (e.message || ''))));
    req.on('timeout', () => req.destroy(new Error('Agnes 请求超时(50s)')));
    req.write(payload);
    req.end();
  });
}

// 对瞬时网络错误（ECONNRESET/ETIMEDOUT/EAI_AGAIN/EPIPE/超时）自动重试一次，HTTP 错误不重试
// 注意：① 不要用 RegExp.test() 做错误信息判断——曾触发 V8 灾难性回溯（Maximum call stack size exceeded）；
//       ② 底层函数必须改名 callAgnesCore，不能与原名 collision——否则函数声明 hoisting 会让
//          _origCallAgnes 捕获到重试包装自身，导致无限递归爆栈。
async function callAgnes(message) {
  const MAX = 2;
  const TRANSIENT_CODES = ['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'EPIPE'];
  const TRANSIENT_TOKENS = ['Agnes 请求超时'];
  for (let attempt = 1; attempt <= MAX; attempt++) {
    try { return await callAgnesCore(message); }
    catch (e) {
      const m = e.message || '';
      const transient = TRANSIENT_CODES.some(c => m.indexOf(c) >= 0)
        || TRANSIENT_TOKENS.some(t => m.indexOf(t) >= 0);
      if (attempt === MAX || !transient) throw e;
    }
  }
}

// ---------- Agnes 多模态（图 / 视频，复用 AGNES_API_KEY / AGNES_BASE_URL）----------
// AGNES_BASE_URL 形如 https://api.agnes-ai.cn/v1 —— 图片/视频创建走 /v1 下，视频轮询走根 /agnesapi
const AGNES_HOST = (AGNES_BASE_URL || '').replace(/\/v1$/, '').replace(/\/$/, '');
const AGNES_IMAGE_MODEL = process.env.AGNES_IMAGE_MODEL || 'agnes-image-2.1-flash';
const AGNES_VIDEO_MODEL = process.env.AGNES_VIDEO_MODEL || 'agnes-video-v2.0';

function agnesPost(target, payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    const u = new URL(target);
    const body = JSON.stringify(payload);
    const req = https.request({
      hostname: u.hostname, port: u.port || 443, path: u.pathname + (u.search || ''),
      method: 'POST', timeout: timeoutMs || 120000,
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + AGNES_API_KEY, 'Content-Length': Buffer.byteLength(body) },
    }, (resp) => {
      let data = ''; resp.on('data', c => data += c);
      resp.on('end', () => {
        try { resolve({ status: resp.statusCode, body: JSON.parse(data) }); }
        catch (e) { reject(new Error('HTTP ' + resp.statusCode + ' 解析失败: ' + data.slice(0, 400))); }
      });
    });
    req.on('error', e => reject(new Error('NET ' + (e.code || e.name || 'ERR') + ' ' + (e.message || ''))));
    req.on('timeout', () => req.destroy(new Error('Agnes 请求超时')));
    req.write(body); req.end();
  });
}

function agnesGet(target, timeoutMs) {
  return new Promise((resolve, reject) => {
    const u = new URL(target);
    const req = https.request({
      hostname: u.hostname, port: u.port || 443, path: u.pathname + (u.search || ''),
      method: 'GET', timeout: timeoutMs || 60000,
      headers: { 'Authorization': 'Bearer ' + AGNES_API_KEY },
    }, (resp) => {
      let data = ''; resp.on('data', c => data += c);
      resp.on('end', () => {
        try { resolve({ status: resp.statusCode, body: JSON.parse(data) }); }
        catch (e) { reject(new Error('HTTP ' + resp.statusCode + ' 解析失败: ' + data.slice(0, 400))); }
      });
    });
    req.on('error', e => reject(new Error('NET ' + (e.code || e.name || 'ERR') + ' ' + (e.message || ''))));
    req.on('timeout', () => req.destroy(new Error('Agnes 请求超时')));
    req.end();
  });
}

// 文生图：POST /v1/images/generations → data[0].url
async function callAgnesImage(prompt, size) {
  if (!AGNES_API_KEY) throw new Error('AGNES_API_KEY 未配置');
  const r = await agnesPost(AGNES_HOST + '/v1/images/generations', {
    model: AGNES_IMAGE_MODEL, prompt, size: size || '1024x1024',
    extra_body: { response_format: 'url' },
  }, 180000);
  if (r.status !== 200) throw new Error('HTTP ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 300));
  const items = (r.body && r.body.data) || [];
  if (!items.length) throw new Error('未返回图片: ' + JSON.stringify(r.body).slice(0, 300));
  return items[0].url;
}

// 文生视频创建：POST /v1/videos → video_id（异步，需轮询）
async function createAgnesVideo(prompt, opts) {
  if (!AGNES_API_KEY) throw new Error('AGNES_API_KEY 未配置');
  const o = opts || {};
  const r = await agnesPost(AGNES_HOST + '/v1/videos', {
    model: AGNES_VIDEO_MODEL, prompt,
    width: o.width || 1152, height: o.height || 768,
    num_frames: o.frames || 121, frame_rate: o.fps || 24,
  }, 120000);
  if (r.status !== 200) throw new Error('HTTP ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 300));
  const vid = r.body && (r.body.video_id || r.body.id);
  if (!vid) throw new Error('未返回 video_id: ' + JSON.stringify(r.body).slice(0, 300));
  return vid;
}

// 视频轮询：GET /agnesapi?video_id= → {status, progress, url}
async function pollAgnesVideo(videoId) {
  if (!AGNES_API_KEY) throw new Error('AGNES_API_KEY 未配置');
  const r = await agnesGet(AGNES_HOST + '/agnesapi?video_id=' + encodeURIComponent(videoId), 60000);
  if (r.status !== 200) throw new Error('HTTP ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 300));
  return r.body;
}

// ---------- 路由 ----------
// 单源同步核心逻辑（/api/sources/:id/sync 与 /api/sync-all 共用）
// 通知公告属于"资讯流"→ 写入 policies（每日新闻）；tracking 保留人工录用的申报机会（资金/荣誉类）
function classifyTrackingCategory(title, dept, desc) {
  const text = [title, dept, desc].filter(Boolean).join(' ');
  if (/(补贴|奖励|扶持|资助|专项资金|资金|揭榜支持|会展业发展)/.test(text)) return 'fund';
  if (/(认定|认证|评价|荣誉|高新|专精特新|企业技术中心|孵化器|雏鹰展翅)/.test(text)) return 'honor';
  return 'other';
}

async function syncSource(src) {
  const html = await crawler.fetchText(src.url);
  const notices = crawler.parseNotices(html, src.url);
  const have = new Set(store.query('policies').map(p => crawler.normUrl(p.url)));
  const trackingHave = new Set(store.query('tracking').map(p => crawler.normUrl(p.sourceUrl)).filter(Boolean));
  let added = 0, skipped = 0;
  for (const n of notices) {
    const key = crawler.normUrl(n.url);
    if (!have.has(key)) {
      store.insert('policies', {
        date: n.date || new Date().toISOString().slice(0, 10),
        title: n.title,
        source: src.name || '',
        tags: ['通知'],
        summary: '',
        url: n.url,
      });
      have.add(key);
    }
    if (!trackingHave.has(key)) {
      const now = Date.now();
      store.insert('tracking', {
        title: n.title,
        category: classifyTrackingCategory(n.title, src.name, ''),
        dept: src.name || '',
        region: src.region || 'other',
        sourceName: src.name || '',
        sourceType: src.type || 'gov',
        sourceUrl: n.url,
        due: '',
        desc: '来自数据源同步，请打开原文确认申报截止时间。',
        subscribed: false,
        remindDays: 3,
        createdAt: now,
        updatedAt: now,
      });
      trackingHave.add(key);
      added++;
    } else {
      skipped++;
    }
  }
  store.update('sources', src.id, { lastSync: Date.now(), count: (src.count || 0) + added });
  return { added, skipped, total: notices.length };
}

// 同步全部已启用数据源（定时触发器 / 手动"同步全部"共用）
async function runSyncAll(res) {
  const all = store.query('sources');
  const enabled = all.filter(s => s.enabled !== false);
  if (!enabled.length) return sendJSON(res, 200, { results: [], summary: { ok: 0, fail: 0, added: 0 } });
  const results = [];
  let okCount = 0, failCount = 0, addedTotal = 0;
  for (const src of enabled) {
    try {
      const r = await syncSource(src);
      okCount++; addedTotal += r.added;
      results.push({ id: src.id, name: src.name, ok: true, added: r.added, skipped: r.skipped, total: r.total });
    } catch (e) {
      failCount++;
      results.push({ id: src.id, name: src.name, ok: false, error: String(e.message || e).slice(0, 200) });
    }
  }
  return sendJSON(res, 200, { results, summary: { ok: okCount, fail: failCount, added: addedTotal } });
}

// ---------- 立项报告（模板驱动生成）----------
// 模板 docx 存 server/data/reports/；生成产物存 server/data/reports-gen/（历史只存 values，可随时重新生成）
const RPT_DIR = path.join(store.DATA_DIR, 'reports');
const RPT_GEN_DIR = path.join(store.DATA_DIR, 'reports-gen');
const RPT_PREVIEW_DIR = path.join(store.DATA_DIR, 'reports-preview');
const RPT_SKILL_FILE = path.join(__dirname, 'skills', 'RD新2026技能文档_整合版.md');
function rptLoadSkillText() {
  try { return fs.readFileSync(RPT_SKILL_FILE, 'utf8').trim(); }
  catch (e) { return ''; }
}
function rptFileOf(id) { return path.join(RPT_DIR, id + '.docx'); }
function rptPreviewDocxFileOf(inst) {
  const preview = inst && inst.latestPreview;
  if (!preview || !preview.fileName) return '';
  return path.join(RPT_GEN_DIR, preview.fileName);
}
function rptReadDocxBase64(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return '';
  return fs.readFileSync(filePath).toString('base64');
}
function rptEnsurePreviewDocxFile(inst) {
  const preview = inst && inst.latestPreview;
  if (!preview || !preview.fileName) return '';
  const filePath = rptPreviewDocxFileOf(inst);
  if (filePath && fs.existsSync(filePath)) return filePath;
  if (!preview.fileBase64) return '';
  let buf;
  try { buf = Buffer.from(preview.fileBase64, 'base64'); } catch (e) { return ''; }
  if (buf.length < 4 || buf.toString('latin1', 0, 4) !== 'PK\u0003\u0004') return '';
  fs.mkdirSync(RPT_GEN_DIR, { recursive: true });
  fs.writeFileSync(filePath, buf);
  return filePath;
}
function rptHistoryDocxPath(inst, h) {
  if (!h || !h.fileName) return '';
  const filePath = path.join(RPT_GEN_DIR, h.fileName);
  if (fs.existsSync(filePath)) return filePath;
  if (!h.fileBase64) return '';
  let buf;
  try { buf = Buffer.from(h.fileBase64, 'base64'); } catch (e) { return ''; }
  if (buf.length < 4 || buf.toString('latin1', 0, 4) !== 'PK\u0003\u0004') return '';
  fs.mkdirSync(RPT_GEN_DIR, { recursive: true });
  fs.writeFileSync(filePath, buf);
  return filePath;
}
function rptResolveWpsFile(fileId) {
  const id = decodeURIComponent(String(fileId || ''));
  if (id.startsWith('tpl_')) {
    const tid = id.slice('tpl_'.length);
    const item = store.getById('reports', tid);
    return item ? { kind: 'template', id: tid, item, filePath: rptFileOf(tid), name: (item.name || '立项报告模板').replace(/\.docx$/i, '') + '.docx' } : null;
  }
  if (id.startsWith('pre_')) {
    const iid = id.slice('pre_'.length);
    const item = store.getById('reportInstances', iid);
    const fp = rptPreviewDocxFileOf(item);
    const preview = item && item.latestPreview;
    return item && fp ? { kind: 'preview', id: iid, item, filePath: fp, name: (preview && preview.fileName) || '预览稿.docx' } : null;
  }
  return null;
}
function rptWpsToken(fileId) {
  return crypto.createHmac('sha256', WPS_CALLBACK_TOKEN || 'dev-wps-token').update(String(fileId || '')).digest('hex');
}
function rptVerifyWpsAccess(req, fileId) {
  const u = new URL(req.url, 'http://localhost');
  const token = req.headers['x-wps-token'] || req.headers['x-weboffice-token'] || u.searchParams.get('access_token') || u.searchParams.get('token');
  return token && String(token) === rptWpsToken(fileId);
}
function rptPublicBaseUrl(req) {
  const proto = req.headers['x-forwarded-proto'] || (req.socket && req.socket.encrypted ? 'https' : 'http');
  const host = req.headers['x-forwarded-host'] || req.headers.host || '127.0.0.1:' + PORT;
  return proto + '://' + host;
}
function rptWpsEditUrl(req, fileId, name) {
  const base = WPS_WEB_OFFICE_URL.replace(/\/$/, '') + '/w/' + encodeURIComponent(fileId);
  const u = new URL(base);
  u.searchParams.set('_w_appid', WPS_APP_ID);
  u.searchParams.set('_w_tokentype', '1');
  u.searchParams.set('access_token', rptWpsToken(fileId));
  u.searchParams.set('file_name', name || 'document.docx');
  u.searchParams.set('callback_url', rptPublicBaseUrl(req) + '/api/wps/files/' + encodeURIComponent(fileId));
  return u.toString();
}
async function rptAfterWpsSaved(ref) {
  if (ref.kind === 'template') {
    const parsed = await rptParseTemplate(ref.filePath, ref.id);
    store.update('reports', ref.id, {
      placeholders: parsed.placeholders,
      structure: parsed.structure,
      hasLogo: parsed.hasLogo,
      updatedAt: Date.now(),
    });
    return;
  }
  if (ref.kind === 'preview') {
    const inst = ref.item;
    const preview = inst.latestPreview || {};
    store.update('reportInstances', ref.id, {
      latestPreview: Object.assign({}, preview, { editedAt: Date.now() }),
      updatedAt: Date.now(),
    });
  }
}
function rptCleanTablePageBreaksXml(xml) {
  return String(xml || '').replace(/<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>/g, tbl => tbl
    .replace(/<w:pageBreakBefore\b[^>]*\/>/g, '')
    .replace(/<w:lastRenderedPageBreak\b[^>]*\/>/g, '')
    .replace(/<w:br\b[^>]*w:type="page"[^>]*\/>/g, '')
    .replace(/<w:br\b[^>]*w:type="page"[^>]*><\/w:br>/g, '')
  );
}
function rptOpenLocalDocx(filePath) {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(filePath)) return reject(new Error('文件不存在'));
    if (process.platform === 'win32') {
      const ps = '$f = ' + JSON.stringify(filePath) + '; Start-Process -FilePath $f';
      execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], {
        timeout: 15000,
        windowsHide: true,
      }, (err, stdout, stderr) => {
        if (err) return reject(new Error((stderr || err.message || '').toString().trim().slice(0, 300) || '打开 WPS 失败'));
        resolve();
      });
      return;
    }
    reject(new Error('线上环境无法直接打开 WPS，请下载模板后在本机 WPS 修改，再重新上传模板。'));
  });
}
async function rptSyncTemplate(tid) {
  const t = store.getById('reports', tid);
  if (!t) throw new Error('未找到模板');
  const filePath = rptFileOf(tid);
  if (!fs.existsSync(filePath)) throw new Error('模板文件缺失，请重新上传模板');
  const parsed = await rptParseTemplate(filePath, tid);
  const updated = store.update('reports', tid, {
    placeholders: parsed.placeholders,
    structure: parsed.structure,
    hasLogo: parsed.hasLogo,
    updatedAt: Date.now(),
  });
  if (!updated) throw new Error('模板同步失败');
  return rptDetail(updated);
}
const RPT_BODY_PLACEHOLDERS = ['生成正文', 'AI正文', '立项正文', '报告正文'];
function rptBodyPlaceholder(t) {
  const names = (t && Array.isArray(t.placeholders) ? t.placeholders : []).map(p => {
    if (typeof p === 'string') return p;
    return String((p && (p.name || p.field || p.key || p.label)) || '');
  });
  return RPT_BODY_PLACEHOLDERS.find(name => names.includes(name)) || '';
}
function rptTemplateFileExists(id) {
  return !!id && fs.existsSync(rptFileOf(id));
}
function rptEnsureTemplateFileFromRecord(t) {
  if (!t || !t.id || rptTemplateFileExists(t.id) || !t.templateFileBase64) return false;
  try {
    const buf = Buffer.from(t.templateFileBase64, 'base64');
    if (buf.length < 4 || buf.toString('latin1', 0, 4) !== 'PK\u0003\u0004') return false;
    fs.mkdirSync(RPT_DIR, { recursive: true });
    fs.writeFileSync(rptFileOf(t.id), buf);
    return true;
  } catch (e) {
    return false;
  }
}
function rptList() {
  return store.query('reports')
    .map(t => ({
      id: t.id, name: t.name, note: t.note || '',
      createdAt: t.createdAt, updatedAt: t.updatedAt,
      fieldCount: (t.placeholders || []).length, historyCount: (t.history || []).length, bodyPlaceholder: rptBodyPlaceholder(t),
      fileMissing: !rptTemplateFileExists(t.id),
    }));
}
function rptDetail(t) {
  const raw = t.structure || {};
  return {
    id: t.id, name: t.name, note: t.note || '',
    createdAt: t.createdAt, updatedAt: t.updatedAt,
    placeholders: t.placeholders || [], fieldLabels: t.fieldLabels || {},
    anchors: t.anchors || [], hasLogo: !!t.hasLogo, bodyPlaceholder: rptBodyPlaceholder(t),
    fileMissing: !rptTemplateFileExists(t.id),
    structure: raw.nodes || (Array.isArray(raw) ? raw : []),
    sections: rptBuildSections(t),
    history: (t.history || []).slice(-30).reverse(),
  };
}
// 读取板块列表并合并用户调整（title/disabled）+ 生成模板原文预览 snippet
function rptBuildSections(t) {
  const raw = (t.structure && t.structure.sections) || [];
  const nodes = (t.structure && t.structure.nodes) || [];
  const nodeByRef = new Map(nodes.map(n => [n.ref, n]));
  const meta = t.sectionMeta || {};
  return raw.map((s, i) => {
    const m = meta[i] || {};
    const out = Object.assign({}, s);
    if (m.title) out.title = m.title;
    if (m.disabled) out.disabled = true;
    // snippet：该板块 blocks 内非标题节点原文拼接（供左侧预览）
    const texts = [];
    for (const ref of s.blocks || []) {
      const n = nodeByRef.get(ref);
      if (n && n.type !== 'h' && n.text) texts.push(n.text);
      if (texts.join('').length > 160) break;
    }
    out.snippet = texts.join(' / ').slice(0, 200);
    return out;
  });
}
function rptSections(t) { return rptBuildSections(t); }
function rptLatestHistory(inst) {
  const history = inst && Array.isArray(inst.history) ? inst.history : [];
  return history.length ? history[history.length - 1] : null;
}
function rptInstanceStatus(inst) {
  if (inst.status === '已定稿') return '已定稿';
  if (rptLatestHistory(inst)) return '待确认';
  if ((inst.homeValues && Object.keys(inst.homeValues).length) || (inst.sectionContents || []).some(Boolean)) return '编排中';
  return '草稿';
}
function rptInstanceSummary(inst) {
  const template = store.getById('reports', inst.templateId);
  const latest = rptLatestHistory(inst);
  return {
    id: inst.id,
    projectId: inst.projectId,
    templateId: inst.templateId,
    templateName: template ? template.name : '模板已删除',
    name: inst.name || '未命名立项',
    status: rptInstanceStatus(inst),
    createdAt: inst.createdAt,
    updatedAt: inst.updatedAt,
    sourceInstanceId: inst.sourceInstanceId || '',
    latestFileId: latest ? latest.fileId : '',
    latestFileName: latest ? latest.fileName : '',
    templateFileMissing: template ? !rptTemplateFileExists(template.id) : true,
  };
}
function rptProjectSummary(p) {
  const instances = store.query('reportInstances', { projectId: p.id });
  const counts = { '草稿': 0, '编排中': 0, '待确认': 0, '已定稿': 0 };
  instances.forEach(inst => { counts[rptInstanceStatus(inst)] = (counts[rptInstanceStatus(inst)] || 0) + 1; });
  const latest = instances.reduce((max, inst) => Math.max(max, inst.updatedAt || 0), p.updatedAt || 0);
  return {
    id: p.id,
    company: p.company || '',
    name: p.name || '',
    note: p.note || '',
    createdAt: p.createdAt,
    updatedAt: latest,
    instanceCount: instances.length,
    statusCounts: counts,
  };
}
function rptProjectDetail(p) {
  return Object.assign(rptProjectSummary(p), {
    instances: store.query('reportInstances', { projectId: p.id })
      .map(rptInstanceSummary)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
  });
}
function rptInstanceDetail(inst) {
  const template = store.getById('reports', inst.templateId);
  const project = store.getById('reportProjects', inst.projectId);
  return Object.assign(rptInstanceSummary(inst), {
    project,
    template: template ? rptDetail(template) : null,
    homeValues: inst.homeValues || {},
    sectionContents: Array.isArray(inst.sectionContents) ? inst.sectionContents : [],
    logoBase64: inst.logoBase64 || '',
    latestPreview: inst.latestPreview || null,
    history: (inst.history || []).slice(-30).reverse(),
  });
}
function rptValidateInstanceRequest(inst, template, body, action) {
  if (!inst || !template) return '当前立项实例或模板不存在，请返回项目重新打开。';
  if (!rptTemplateFileExists(template.id)) return '模板文件缺失，请重新上传模板。';
  if (!rptBodyPlaceholder(template)) return '当前模板还没有配置正文插入点，请先完成模板预设置和预设同步。';
  const homeValues = body && body.homeValues && typeof body.homeValues === 'object' ? body.homeValues : {};
  if (action === 'compose' && !String(homeValues.__inputContent || body.inputContent || '').trim()) {
    return '请先填写右侧输入内容，再生成正文。';
  }
  if ((action === 'preview' || action === 'finalize') && !String(homeValues.__generatedContent || '').trim()) {
    return '还没有生成正文，请先点击生成，再打开预览。';
  }
  return '';
}
function rptSafeName(s) {
  return String(s || '立项报告').replace(/[\\/:*?"<>|]/g, '_').trim() || '立项报告';
}
function rptRestoreTemplateFilesFromStore() {
  const items = store.query('reports');
  let restored = 0;
  items.forEach(t => {
    if (rptEnsureTemplateFileFromRecord(t)) restored += 1;
  });
  return restored;
}
function rptReportValues(homeValues) {
  const h = (homeValues && typeof homeValues === 'object') ? homeValues : {};
  const pick = (...keys) => {
    for (const k of keys) if (h[k] !== undefined && h[k] !== '') return h[k];
    return '';
  };
  return {
    '公司名称': pick('公司名称', 'companyName'),
    '立项报告名称': pick('立项报告名称', 'reportTitle'),
    '项目名称': pick('项目名称', 'projectName'),
    '项目负责人': pick('项目负责人', 'projectOwner'),
    '负责人': pick('项目负责人', '负责人', 'projectOwner'),
    '项目计划周期': pick('项目计划周期', 'projectPeriod'),
    '项目类别': pick('项目类别', 'projectType'),
    '报告编号': pick('报告编号', 'reportNo'),
    '报告编写': pick('报告编写', 'reportWriter', '项目负责人', 'projectOwner'),
    '总经理审批意见': pick('总经理审批意见', 'approvalOpinion'),
  };
}
function rptLabelLine(label, value) {
  if (!value) return '';
  if (label === '项目名称') return '项 目 名 称：         ' + value;
  if (label === '项目负责人') return '项 目 负 责 人：               ' + value;
  return label + '：' + value;
}
function rptCleanGeneratedText(s) {
  return String(s || '')
    .replace(/^\s*根据提供的[\s\S]*?呈现[:：]?\s*/m, '')
    .replace(/^\s*注意[:：][\s\S]*?(?=^[一二三四五六][、.．])/gm, '')
    .replace(/^\s*输出为WORD文档格式[\s\S]*$/m, '')
    .trim();
}
function rptExtractGeneratedSections(text) {
  const src = rptCleanGeneratedText(text);
  const out = {};
  const re = /(?:^|\n)\s*([一二三四五六])\s*[、.．]\s*([^：:\n]*)[:：]?\s*/g;
  const hits = [];
  let m;
  while ((m = re.exec(src))) hits.push({ n: m[1], title: m[2] || '', start: re.lastIndex, head: m.index });
  for (let i = 0; i < hits.length; i++) {
    const end = i + 1 < hits.length ? hits[i + 1].head : src.length;
    const body = src.slice(hits[i].start, end).trim();
    if (hits[i].n === '一') out.background = body;
    if (hits[i].n === '二') out.organization = body;
    if (hits[i].n === '三') out.core = body;
    if (hits[i].n === '四') out.indicators = body;
    if (hits[i].n === '五') out.schedule = body;
    if (hits[i].n === '六') out.achievements = body;
  }
  if (out.core) {
    const parts = out.core.split(/(?:^|\n)\s*创新点[:：]\s*/);
    if (parts.length > 1) {
      out.coreTech = parts[0].replace(/^\s*核心技术[:：]\s*/, '').trim();
      out.innovations = parts.slice(1).join('\n创新点：').trim();
    } else {
      out.coreTech = out.core.replace(/^\s*核心技术[:：]\s*/, '').trim();
    }
  }
  return out;
}
function rptPushReplace(anchors, values, ref, field, value) {
  anchors.push({ ref, field });
  values[field] = value == null ? '' : String(value);
}
function rptXmlText(block) {
  return String(block || '').replace(/<w:tab\/>/g, ' ')
    .replace(/<w:br\/>/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/\s+/g, '')
    .trim();
}
function rptIsEmptyParaXml(p) {
  return p.indexOf('<w:drawing') < 0 && p.indexOf('<w:pict') < 0 && rptXmlText(p) === '';
}
function rptStartsFixedTail(p) {
  const t = rptXmlText(p);
  return t.indexOf('研发经费预算安排') >= 0 || t.indexOf('审核意见') >= 0;
}
function rptCleanBodyPlaceholderGaps(xml) {
  const pRe = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  let out = '';
  let pendingEmpty = '';
  let last = 0;
  let m;
  while ((m = pRe.exec(xml))) {
    out += xml.slice(last, m.index);
    const p = m[0];
    if (rptIsEmptyParaXml(p)) {
      pendingEmpty += p;
    } else {
      if (rptStartsFixedTail(p)) pendingEmpty = '';
      else out += pendingEmpty;
      pendingEmpty = '';
      out += p;
    }
    last = m.index + p.length;
  }
  return out + pendingEmpty + xml.slice(last);
}
function rptFillParaRange(structure, anchors, values, startIdx, stopPred, field, text) {
  if (!text || startIdx < 0) return 0;
  let refs = [];
  for (let i = startIdx + 1; i < structure.length; i++) {
    const n = structure[i];
    if (stopPred && stopPred(n, i)) break;
    if (n.type === 'p') refs.push(n.ref);
  }
  if (!refs.length) return 0;
  rptPushReplace(anchors, values, refs[0], field, text);
  refs.slice(1).forEach((ref, idx) => rptPushReplace(anchors, values, ref, field + '_clear_' + idx, ''));
  return refs.length;
}
function rptSemanticFill(structure, anchors, values, generatedContent) {
  const parts = rptExtractGeneratedSections(generatedContent);
  if (!Object.keys(parts).length) return 0;
  const compact = n => String((n && n.text) || '').replace(/\s+/g, '');
  const find = pred => structure.findIndex(n => n.type === 'p' && pred(compact(n), n));
  const has = (n, word) => compact(n).indexOf(word) >= 0;
  let count = 0;
  const purposeIdx = find(t => t.indexOf('立项目的') >= 0 || t.indexOf('立项背景及目的') >= 0);
  const orgIdx = find(t => t.indexOf('组织实施方式') >= 0);
  const coreIdx = find(t => t.indexOf('核心技术') >= 0);
  const innovationIdx = find(t => t.indexOf('创新点') >= 0);
  const indicatorIdx = find(t => t.indexOf('技术指标') >= 0);
  const scheduleIdx = find(t => t.indexOf('项目计划进度') >= 0 || t.indexOf('计划进度') >= 0);
  count += rptFillParaRange(structure, anchors, values, purposeIdx, n => has(n, '组织实施方式'), '__gen_background', parts.background);
  count += rptFillParaRange(structure, anchors, values, orgIdx, n => has(n, '研究内容') || has(n, '核心技术'), '__gen_organization', parts.organization);
  count += rptFillParaRange(structure, anchors, values, coreIdx, n => has(n, '创新点'), '__gen_core', parts.coreTech || parts.core);
  count += rptFillParaRange(structure, anchors, values, innovationIdx, n => has(n, '技术指标'), '__gen_innovations', parts.innovations);
  count += rptFillParaRange(structure, anchors, values, indicatorIdx, n => has(n, '项目实施方案') || has(n, '项目计划进度') || has(n, '计划进度'), '__gen_indicators', parts.indicators);
  count += rptFillParaRange(structure, anchors, values, scheduleIdx, n => has(n, '项目批准') || has(n, '审核意见') || has(n, '项目验收报告'), '__gen_schedule', parts.schedule);
  return count;
}
// 把正文占位符（如 {{生成正文}}）绑定到含它的单元格/段落锚点 → fill 走文章模式（独立段落，格式继承模板）
function rptBindPlaceholderAnchor(structure, anchors, values, placeholder, content) {
  const compact = n => String((n && n.text) || '').replace(/\s+/g, '');
  const key = '{{' + placeholder + '}}';
  for (const n of structure) {
    if (n.type === 'tbl') {
      const rows = n.rows || [];
      for (let ri = 0; ri < rows.length; ri++) {
        const row = rows[ri];
        for (let ci = 0; ci < row.length; ci++) {
          const cell = row[ci];
          if (cell && cell.ref && compact(cell).indexOf(key) >= 0) {
            rptPushReplace(anchors, values, cell.ref, placeholder, content);
            values.__pageBreakBeforeTableRef = n.ref;
            return true;
          }
        }
      }
    } else if (n.type === 'p' && n.ref && compact(n).indexOf(key) >= 0) {
      rptPushReplace(anchors, values, n.ref, placeholder, content);
      return true;
    }
  }
  return false;
}

function rptGeneratedMarkers(generatedContent) {
  return String(generatedContent || '').trim().split(/\n+/)
    .map(s => s.trim())
    .filter(s => s.length >= 6)
    .slice(0, 12)
    .map(s => s.replace(/\s+/g, ''));
}
function rptBodyTableMatch(tableXml, compactMarkers) {
  const tableText = docxLib.textOf(tableXml).replace(/\s+/g, '');
  const hasGeneratedText = compactMarkers.some(marker => tableText.indexOf(marker) >= 0);
  const looksLikeBodyTable = tableText.indexOf('\u9879\u76ee\u8ba1\u5212\u5468\u671f') >= 0
    || tableText.indexOf('\u7814\u53d1\u7ecf\u8d39\u9884\u7b97') >= 0
    || tableText.indexOf('\u5ba1\u6838\u610f\u89c1') >= 0;
  return hasGeneratedText && looksLikeBodyTable;
}
function rptPageBreakParaXml() {
  return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
}
function rptShouldRemoveAuditRows(template, outPrefix) {
  const text = String((template && template.name) || '') + ' ' + String(outPrefix || '');
  return text.indexOf('无最后审核版') >= 0 || text.indexOf('无审核') >= 0;
}
function rptRemoveAuditRowsForNoAuditVersion(xml, enabled) {
  if (!enabled) return xml;
  const tableRe = /<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>/g;
  return String(xml || '').replace(tableRe, tbl => {
    const tableText = docxLib.textOf(tbl).replace(/\s+/g, '');
    const looksLikeBodyTable = tableText.indexOf('项目计划周期') >= 0 && tableText.indexOf('审核意见') >= 0;
    if (!looksLikeBodyTable) return tbl;
    let skipNext = false;
    return tbl.replace(/<w:tr\b[^>]*>[\s\S]*?<\/w:tr>/g, tr => {
      const rowText = docxLib.textOf(tr).replace(/\s+/g, '');
      if (skipNext) {
        skipNext = false;
        if (rowText.indexOf('经公司研究决定') >= 0 || rowText.indexOf('签章') >= 0 || rowText.length < 180) return '';
      }
      if (rowText === '审核意见' || rowText.indexOf('审核意见') === 0) {
        skipNext = true;
        return '';
      }
      return tr;
    });
  });
}
function rptPruneEmptyCellParagraphs(xml) {
  const tableRe = /<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>/g;
  return String(xml || '').replace(tableRe, tbl => {
    const tableText = docxLib.textOf(tbl).replace(/\s+/g, '');
    const looksLikeReportTable = tableText.indexOf('项目名称') >= 0
      || tableText.indexOf('项目计划周期') >= 0
      || tableText.indexOf('负责人') >= 0
      || tableText.indexOf('项目周期') >= 0;
    if (!looksLikeReportTable) return tbl;
    return tbl.replace(/<w:tc\b[^>]*>[\s\S]*?<\/w:tc>/g, tc => {
      const cellText = docxLib.textOf(tc).replace(/\s+/g, '');
      if (!cellText) return tc;
      const paras = tc.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g) || [];
      if (paras.length <= 1) return tc;
      let next = tc;
      for (const p of paras) {
        const paraText = docxLib.textOf(p).replace(/\s+/g, '');
        const hasDrawing = p.indexOf('<w:drawing') >= 0 || p.indexOf('<w:pict') >= 0;
        if (!paraText && !hasDrawing) next = next.replace(p, '');
      }
      return next;
    });
  });
}
function rptNormalizeGeneratedBodyTableSpacing(xml) {
  const bodyTableRe = /<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>/g;
  return String(xml || '').replace(bodyTableRe, tbl => {
    const tableText = docxLib.textOf(tbl).replace(/\s+/g, '');
    const looksLikeBodyTable = tableText.indexOf('\u9879\u76ee\u8ba1\u5212\u5468\u671f') >= 0
      && (tableText.indexOf('\u7814\u53d1\u7ecf\u8d39\u9884\u7b97') >= 0
        || tableText.indexOf('\u5ba1\u6838\u610f\u89c1') >= 0);
    if (!looksLikeBodyTable) return tbl;
    return tbl.replace(/<w:tr\b[^>]*>[\s\S]*?<\/w:tr>/g, tr => {
      const pCount = (tr.match(/<w:p\b/g) || []).length;
      const rowTextLen = docxLib.textOf(tr).replace(/\s+/g, '').length;
      if (pCount < 6 && rowTextLen < 300) return tr;
      return tr
        .replace(/<w:spacing\b([^>]*?)\/>/g, (m, attrs) => {
          const next = attrs
            .replace(/\s+w:after="[^"]*"/g, '')
            .replace(/\s+w:before="[^"]*"/g, '')
            .replace(/\s+w:line="[^"]*"/g, '')
            .replace(/\s+w:lineRule="[^"]*"/g, '');
          return '<w:spacing' + next + ' w:after="0" w:before="0" w:line="240" w:lineRule="auto"/>';
        })
        .replace(/<w:pPr>/g, '<w:pPr><w:spacing w:after="0" w:before="0" w:line="240" w:lineRule="auto"/>');
    });
  });
}
function rptShrinkRequiredTailParagraph(xml) {
  const src = String(xml || '');
  const lastTableEnd = src.lastIndexOf('</w:tbl>');
  if (lastTableEnd < 0) return src;
  const before = src.slice(0, lastTableEnd + '</w:tbl>'.length);
  const after = src.slice(lastTableEnd + '</w:tbl>'.length);
  return before + after.replace(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/, p => {
    if (docxLib.textOf(p).replace(/\s+/g, '') !== '') return p;
    let nextP = p
      .replace(/<w:pageBreakBefore\b[^>]*\/>/g, '')
      .replace(/<w:spacing\b[^>]*\/>/g, '');
    if (nextP.indexOf('<w:pPr>') >= 0) {
      nextP = nextP.replace('<w:pPr>', '<w:pPr><w:spacing w:after="0" w:before="0" w:line="20" w:lineRule="exact"/>');
    } else {
      nextP = nextP.replace(/<w:p\b([^>]*)>/, '<w:p$1><w:pPr><w:spacing w:after="0" w:before="0" w:line="20" w:lineRule="exact"/></w:pPr>');
    }
    return nextP;
  });
}
function rptStripBodyTablePrefaceRows(xml, generatedContent) {
  const tableRe = /<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>/g;
  return xml.replace(tableRe, tableXml => {
    const tableText = docxLib.textOf(tableXml).replace(/\s+/g, '');
    const looksLikeBodyTable = tableText.indexOf('\u9879\u76ee\u8ba1\u5212\u5468\u671f') >= 0
      && (tableText.indexOf('\u7814\u53d1\u7ecf\u8d39\u9884\u7b97') >= 0
        || tableText.indexOf('\u5ba1\u6838\u610f\u89c1') >= 0);
    if (!looksLikeBodyTable) return tableXml;
    return tableXml
      .replace(/<w:pageBreakBefore\/>/g, '')
      .replace(/<w:br\s+w:type="page"\/>/g, '');
  });
}
function rptLockBodyTableToNextPage(xml, generatedContent) {
  const compactMarkers = rptGeneratedMarkers(generatedContent);
  if (!compactMarkers.length) return xml;
  const tableRe = /<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>/g;
  let m;
  while ((m = tableRe.exec(xml))) {
    const tableXml = m[0];
    const tableText = docxLib.textOf(tableXml).replace(/\s+/g, '');
    const hasGeneratedText = compactMarkers.some(marker => tableText.indexOf(marker) >= 0);
    const looksLikeBodyTable = tableText.indexOf('项目计划周期') >= 0
      || tableText.indexOf('研发经费预算') >= 0
      || tableText.indexOf('审核意见') >= 0;
    if (!hasGeneratedText || !looksLikeBodyTable) continue;
    const before = xml.slice(Math.max(0, m.index - 2000), m.index);
    if (before.indexOf('w:type="page"') >= 0) return xml;
    return xml.slice(0, m.index) + rptPageBreakParaXml() + xml.slice(m.index);
  }
  return xml;
}

function rptFillWholeGeneratedArticle(structure, anchors, values, generatedContent) {
  const text = String(generatedContent || '').trim();
  if (!text) return 0;
  const compact = n => String((n && n.text) || '').replace(/\s+/g, '');  for (const n of structure) {
    if (n.type !== 'tbl') continue;
    const rows = n.rows || [];
    for (let ri = 0; ri < rows.length; ri++) {
      const row = rows[ri];
      for (let ci = 0; ci < row.length; ci++) {
        const cell = row[ci];
        const t = String(cell.text || '').replace(/\s+/g, '');
        if ((t.indexOf('项目立项背景及目的') >= 0 ||
          t.indexOf('立项背景及目的') >= 0 ||
          t.indexOf('立项目的') >= 0) && cell.ref) {
          rptPushReplace(anchors, values, cell.ref, '__generated_article_table', text);
          return 1;
        }
      }
    }
  }
  let startIdx = structure.findIndex(n => n.type === 'p' && (
    compact(n).indexOf('立项目的') >= 0 ||
    compact(n).indexOf('项目立项背景及目的') >= 0 ||
    compact(n).indexOf('项目立项背景') >= 0
  ));
  if (startIdx < 0) {
    startIdx = structure.findIndex(n => n.type === 'p' && (
      compact(n).indexOf('项目名称') >= 0 ||
      compact(n).indexOf('研发项目立项报告') >= 0 ||
      compact(n).indexOf('立项报告') >= 0
    ));
  }
  return rptFillParaRange(structure, anchors, values, startIdx, n => {
    const t = compact(n);
    return t.indexOf('项目批准') >= 0 ||
      t.indexOf('审核意见') >= 0 ||
      t.indexOf('研发经费预算') >= 0 ||
      t.indexOf('项目验收报告') >= 0 ||
      t.indexOf('研发项目验收报告') >= 0;
  }, '__generated_article', text);
}
async function rptGenerateDocx(template, templateId, body, outPrefix) {
  const filePath = rptFileOf(templateId);
  if (!fs.existsSync(filePath)) throw new Error('模板文件缺失，请重新上传模板');
  const sections = rptSections(template);
  let logoBuf = null;
  if (body.logoBase64) {
    try { logoBuf = Buffer.from(body.logoBase64, 'base64'); } catch (e) { logoBuf = null; }
    if (logoBuf && logoBuf.length > 4 * 1024 * 1024) throw new Error('logo 图片过大（>4MB）');
  }
  let { xml } = await rptParseTemplate(filePath, templateId);
  xml = rptCleanTablePageBreaksXml(xml);
  const anchors = [];
  const values = {};
  const home = sections[0] || {};
  const homeValues = (body.homeValues && typeof body.homeValues === 'object') ? body.homeValues : {};
  const bodyPlaceholder = rptBodyPlaceholder(template);
  const onlyBodyInsert = !!bodyPlaceholder;
  const reportValues = rptReportValues(homeValues);
  const structure = (template.structure && template.structure.nodes) || [];
  if (!onlyBodyInsert) {
  (home.fields || []).forEach(f => {
    if (homeValues[f.label] !== undefined && homeValues[f.label] !== '') {
      anchors.push({ ref: f.ref, field: f.label });
      values[f.label] = homeValues[f.label];
    }
  });
  structure.forEach(n => {
    if (n.type === 'tbl') {
      (n.rows || []).forEach(row => {
        for (let i = 0; i + 1 < row.length; i++) {
          const label = String(row[i].text || '').replace(/\s+/g, '');
          const hit = Object.keys(reportValues).find(k => label.indexOf(k) >= 0);
          if (hit && reportValues[hit] && row[i + 1].ref) {
            anchors.push({ ref: row[i + 1].ref, field: '__rv_' + hit });
            values['__rv_' + hit] = reportValues[hit];
          }
        }
      });
    } else {
      const compact = String(n.text || '').replace(/\s+/g, '');
      if (reportValues['公司名称'] && compact.indexOf('公司') >= 0 && compact.length <= 40) {
        anchors.push({ ref: n.ref, field: '__cover_company' });
        values.__cover_company = reportValues['公司名称'];
      }
      if (reportValues['立项报告名称'] && compact.indexOf('立项报告') >= 0 && compact.length <= 40) {
        anchors.push({ ref: n.ref, field: '__cover_report_title' });
        values.__cover_report_title = reportValues['立项报告名称'];
      }
      ['项目名称', '项目负责人'].forEach(label => {
        if (compact.indexOf(label) >= 0 && reportValues[label]) {
          anchors.push({ ref: n.ref, field: '__line_' + label });
          values['__line_' + label] = rptLabelLine(label, reportValues[label]);
        }
      });
    }
  });
  }
  const secContents = Array.isArray(body.sectionContents) ? body.sectionContents : [];
  const generatedContent = homeValues.__generatedContent || '';
  let wholeArticleCount = 0;
  if (generatedContent && bodyPlaceholder) {
    values.__bodyPlaceholder = bodyPlaceholder;
    // 优先把 {{生成正文}} 绑定到具体单元格/段落锚点 → fill 走文章模式（多段独立 + 继承模板格式）；
    // 找不到锚点则退回纯文本占位符替换（兼容旧模板）
    if (!rptBindPlaceholderAnchor(structure, anchors, values, bodyPlaceholder, generatedContent)) {
      values[bodyPlaceholder] = generatedContent;
      wholeArticleCount = 0;
    } else {
      wholeArticleCount = 1;
    }
  } else {
    wholeArticleCount = rptFillWholeGeneratedArticle(structure, anchors, values, generatedContent);
  }
  if (!wholeArticleCount) {
    for (let i = 0; i < sections.length; i++) {
      const s = sections[i];
      if (s.kind === 'home' || !s.anchor) continue;
      const content = secContents[i] || (i === 1 ? generatedContent : '');
      if (typeof content === 'string' && content.trim() !== '') {
        anchors.push({ ref: s.anchor, field: '__s' + i });
        values['__s' + i] = content;
      }
    }
  }
  let outXml = docxLib.fill(xml, values, anchors);
  if (generatedContent && wholeArticleCount) outXml = rptCleanBodyPlaceholderGaps(outXml);
  outXml = rptStripBodyTablePrefaceRows(outXml, generatedContent);
  outXml = rptPruneEmptyCellParagraphs(outXml);
  outXml = rptNormalizeGeneratedBodyTableSpacing(outXml);
  outXml = rptLockBodyTableToNextPage(outXml, generatedContent);
  outXml = rptShrinkRequiredTailParagraph(outXml);
  const ts = Date.now();
  const outName = rptSafeName(outPrefix) + '-' + ts + '.docx';
  const tmp = path.join(store.DATA_DIR, 'reports-gen-tmp', templateId + '-' + ts);
  await docxLib.extract(filePath, tmp);
  fs.writeFileSync(path.join(tmp, 'word', 'document.xml'), outXml, 'utf8');
  let logoApplied = false;
  if (logoBuf) {
    logoApplied = rptReplaceLogo(tmp, logoBuf);
    if (!logoApplied) throw new Error('模板中未找到可替换的图片（logo）');
  }
  fs.mkdirSync(RPT_GEN_DIR, { recursive: true });
  await docxLib.pack(tmp, path.join(RPT_GEN_DIR, outName));
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  return { fileId: ts, fileName: outName, ts, logoApplied };
}
function rptWordExe() {
  const paths = [
    process.env.WINWORD_EXE || '',
    'C:\\Program Files\\Microsoft Office\\root\\Office16\\WINWORD.EXE',
    'C:\\Program Files (x86)\\Microsoft Office\\root\\Office16\\WINWORD.EXE',
  ].filter(Boolean);
  return paths.find(p => fs.existsSync(p)) || '';
}
function rptSofficeExe() {
  if (process.platform === 'win32') return '';
  const paths = (process.env.SOFFICE_EXE || 'soffice,libreoffice').split(',').map(s => s.trim()).filter(Boolean);
  return paths[0] || '';
}
function rptExportPdf(docxPath, pdfPath) {
  return new Promise((resolve, reject) => {
    const sofficeExe = rptSofficeExe();
    if (sofficeExe) {
      const outDir = path.dirname(pdfPath);
      fs.mkdirSync(outDir, { recursive: true });
      const jobDir = path.join(store.DATA_DIR, 'pdf-export', Date.now() + '-' + Math.random().toString(36).slice(2, 8));
      const inputPath = path.join(jobDir, 'input.docx');
      const expected = path.join(jobDir, 'input.pdf');
      const profilePath = path.join(jobDir, 'profile').replace(/\\/g, '/');
      fs.mkdirSync(jobDir, { recursive: true });
      fs.copyFileSync(docxPath, inputPath);
      execFile(sofficeExe, [
        '-env:UserInstallation=file://' + (profilePath.startsWith('/') ? '' : '/') + profilePath,
        '--headless',
        '--convert-to', 'pdf:writer_pdf_Export',
        '--outdir', jobDir,
        inputPath,
      ], {
        timeout: 120000,
        env: Object.assign({}, process.env, {
          HOME: process.env.HOME || '/tmp',
          LANG: process.env.LANG || 'C.UTF-8',
          LC_ALL: process.env.LC_ALL || 'C.UTF-8',
          SAL_USE_VCLPLUGIN: process.env.SAL_USE_VCLPLUGIN || 'svp',
        }),
        maxBuffer: 1024 * 1024,
      }, (err, stdout, stderr) => {
        if (err) {
          try { fs.rmSync(jobDir, { recursive: true, force: true }); } catch (e) {}
          return reject(new Error('LibreOffice 无法导出 PDF：' + String(stderr || stdout || err.message || '').trim().slice(0, 180)));
        }
        if (fs.existsSync(expected)) {
          try { fs.copyFileSync(expected, pdfPath); } catch (e) {}
        }
        try { fs.rmSync(jobDir, { recursive: true, force: true }); } catch (e) {}
        if (!fs.existsSync(pdfPath)) return reject(new Error('LibreOffice 未生成 PDF 文件：' + String(stdout || stderr || '').trim().slice(0, 180)));
        resolve(pdfPath);
      });
      return;
    }
    const wordExe = rptWordExe();
    if (!wordExe) return reject(new Error('本机未找到 Microsoft Word，无法生成真实预览 PDF'));
    const ps = [
      '$ErrorActionPreference = "Stop"',
      '$docx = ' + JSON.stringify(docxPath),
      '$pdf = ' + JSON.stringify(pdfPath),
      '$word = New-Object -ComObject Word.Application',
      '$word.Visible = $false',
      '$word.DisplayAlerts = 0',
      'try {',
      '  $doc = $word.Documents.Open($docx, $false, $true)',
      '  $doc.ExportAsFixedFormat($pdf, 17)',
      '  $doc.Close($false)',
      '} finally {',
      '  $word.Quit()',
      '  [System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) | Out-Null',
      '}',
    ].join('; ');
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], {
      timeout: 90000,
      windowsHide: true,
      env: Object.assign({}, process.env, { WINWORD_EXE: wordExe }),
      maxBuffer: 1024 * 1024,
    }, (err, stdout, stderr) => {
      if (err) return reject(new Error('Word 无法打开或导出该模板，可能是文档受保护、损坏，或正在被 WPS/Word 占用。请先点击“用 WPS 编辑模板”打开并另存/保存后，再同步模板预览。'));
      if (!fs.existsSync(pdfPath)) return reject(new Error('Word 未生成 PDF 文件'));
      resolve(pdfPath);
    });
  });
}
function rptPdftoppmExe() {
  if (process.platform === 'win32') return process.env.PDFTOPPM_EXE || '';
  return (process.env.PDFTOPPM_EXE || 'pdftoppm').trim();
}
function rptRenderPdfPages(pdfPath) {
  return new Promise((resolve) => {
    const exe = rptPdftoppmExe();
    if (!exe || !pdfPath || !fs.existsSync(pdfPath)) return resolve([]);
    const prefix = pdfPath + '.page';
    try {
      for (const name of fs.readdirSync(path.dirname(pdfPath))) {
        if (name.startsWith(path.basename(prefix) + '-') && (name.endsWith('.png') || name.endsWith('.jpg'))) {
          fs.rmSync(path.join(path.dirname(pdfPath), name), { force: true });
        }
      }
    } catch (e) {}
    execFile(exe, ['-jpeg', '-jpegopt', 'quality=85', '-r', '110', pdfPath, prefix], { timeout: 120000, maxBuffer: 1024 * 1024 }, () => {
      try {
        const names = fs.readdirSync(path.dirname(pdfPath))
          .filter(name => name.startsWith(path.basename(prefix) + '-') && name.endsWith('.jpg'))
          .sort((a, b) => Number(a.match(/-(\d+)\.jpg$/)?.[1] || 0) - Number(b.match(/-(\d+)\.jpg$/)?.[1] || 0));
        resolve(names);
      } catch (e) { resolve([]); }
    });
  });
}
async function rptEnsurePdfPages(pdfPath) {
  const prefix = path.basename(pdfPath) + '.page';
  try {
    const existing = fs.readdirSync(path.dirname(pdfPath))
      .filter(name => name.startsWith(prefix + '-') && name.endsWith('.jpg'))
      .sort((a, b) => Number(a.match(/-(\d+)\.jpg$/)?.[1] || 0) - Number(b.match(/-(\d+)\.jpg$/)?.[1] || 0));
    if (existing.length) return existing;
  } catch (e) {}
  const names = await rptRenderPdfPages(pdfPath);
  return names;
}
async function rptTemplatePreview(tid) {
  const t = store.getById('reports', tid);
  if (!t) throw new Error('未找到模板');
  const src = rptFileOf(tid);
  if (!fs.existsSync(src)) throw new Error('模板文件缺失，请重新上传模板');
  fs.mkdirSync(RPT_PREVIEW_DIR, { recursive: true });
  const pdfName = tid + '-' + (t.updatedAt || t.createdAt || Date.now()) + '.pdf';
  const pdfPath = path.join(RPT_PREVIEW_DIR, pdfName);
  if (!fs.existsSync(pdfPath)) await rptExportPdf(src, pdfPath);
  const imageNames = await rptEnsurePdfPages(pdfPath);
  return { fileId: String(t.updatedAt || t.createdAt || tid), pdfName, imageNames, templateName: t.name || '模板预览' };
}
// 解析模板文件：解压 → 读 document.xml → 结构树 + 占位符 + 是否有可替换图片(logo)
async function rptParseTemplate(filePath, id) {
  const tmp = path.join(store.DATA_DIR, 'reports-tmp', id);
  await docxLib.extract(filePath, tmp);
  try {
    const xml = fs.readFileSync(path.join(tmp, 'word', 'document.xml'), 'utf8');
    const structure = docxLib.parseStructure(xml);
    const placeholders = docxLib.extractPlaceholders(xml);
    const hasLogo = xml.indexOf('<w:drawing') >= 0;
    return { xml, structure, placeholders, hasLogo };
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }
}
// 替换文档中的第一张图片（logo）：document.xml 首个 drawing 的 r:embed → rels 找 Target → 写新图二进制（保持文件名/尺寸）
function rptReplaceLogo(tmp, logoBuf) {
  const docXml = fs.readFileSync(path.join(tmp, 'word', 'document.xml'), 'utf8');
  const blip = docXml.match(/<a:blip\b[^>]*\br:embed="([^"]+)"/);
  if (!blip) return false;
  const rid = blip[1];
  const relsPath = path.join(tmp, 'word', '_rels', 'document.xml.rels');
  if (!fs.existsSync(relsPath)) return false;
  const rels = fs.readFileSync(relsPath, 'utf8');
  const relRe = /<Relationship\b[^>]*>/g;
  let m, target = null;
  while ((m = relRe.exec(rels))) {
    const kv = {};
    const attrs = m[0].match(/([A-Za-z]+)="([^"]*)"/g) || [];
    attrs.forEach(a => { const i = a.indexOf('='); kv[a.slice(0, i).trim()] = a.slice(i + 2, -1); });
    if (kv.Id === rid) { target = kv.Target; break; }
  }
  if (!target) return false;
  const mediaPath = path.join(tmp, 'word', target.replace(/^\//, ''));
  if (!fs.existsSync(mediaPath)) return false;
  fs.writeFileSync(mediaPath, logoBuf);
  return true;
}

async function handleApi(req, res, pathname, method) {
  // 健康检查
  if (pathname === '/api/health' && method === 'GET') return sendJSON(res, 200, { ok: true });

  // 登录
  if (pathname === '/api/login' && method === 'POST') {
    const b = await readBody(req);
    const user = store.query('users', { username: b.username })[0];
    if (!user || !verifyPassword(b.password || '', user.passHash))
      return sendJSON(res, 401, { error: '账号或密码错误' });
    // 待审核 / 已禁用账号禁止登录
    if (user.disabled) {
      if (user.pending) return sendJSON(res, 403, { error: '账号待管理员审核，通过后即可登录' });
      return sendJSON(res, 403, { error: '账号已被管理员禁用' });
    }
    const token = signToken({ uid: user.userId, username: user.username, role: user.role || 'user' }, SECRET);
    const safe = publicUser(user);
    return sendJSON(res, 200, { token, user: safe });
  }

  // 注册（开放，无需登录）：新账号默认待管理员审核，不返回 token
  if (pathname === '/api/register' && method === 'POST') {
    const b = await readBody(req);
    const username = (b.username || '').trim();
    const displayName = (b.displayName || '').trim();
    const password = b.password || '';
    if (!username) return sendJSON(res, 400, { error: '账号不能为空' });
    if (!displayName) return sendJSON(res, 400, { error: '显示名称不能为空' });
    if (password.length < 6) return sendJSON(res, 400, { error: '密码至少 6 位' });
    if (store.query('users', { username })[0]) return sendJSON(res, 400, { error: '该账号已被注册' });
    const newUser = createUser(username, displayName, hashPassword(password));
    return sendJSON(res, 200, { pending: true, user: publicUser(newUser) });
  }

  // 定时自动爬专用：携带 CRON_SECRET 的请求可免登录触发 /api/sync-all（由 CloudBase 定时云函数调用）
  if (pathname === '/api/sync-all' && method === 'POST') {
    const secret = process.env.CRON_SECRET || '';
    const h = req.headers['x-cron-secret'] || '';
    if (secret && h === secret) {
      return runSyncAll(res);
    }
  }

  let wpsm = pathname.match(/^\/api\/wps\/files\/([^/]+)$/);
  if (wpsm && method === 'GET') {
    const fileId = wpsm[1];
    if (!rptVerifyWpsAccess(req, fileId)) return sendJSON(res, 403, { error: 'WPS 文件访问未授权' });
    const ref = rptResolveWpsFile(fileId);
    if (!ref || !fs.existsSync(ref.filePath)) return sendJSON(res, 404, { error: '文件不存在' });
    const st = fs.statSync(ref.filePath);
    return sendJSON(res, 200, {
      file: {
        id: fileId,
        name: ref.name,
        version: String(st.mtimeMs || Date.now()),
        size: st.size,
        download_url: rptPublicBaseUrl(req) + '/api/wps/files/' + encodeURIComponent(fileId) + '/download?token=' + encodeURIComponent(rptWpsToken(fileId)),
      },
      user: { id: 'wps-editor', name: 'WPS 在线编辑' },
      permission: { read: 1, update: 1, download: 1, print: 1 },
    });
  }
  wpsm = pathname.match(/^\/api\/wps\/files\/([^/]+)\/download$/);
  if (wpsm && method === 'GET') {
    const fileId = wpsm[1];
    if (!rptVerifyWpsAccess(req, fileId)) return sendJSON(res, 403, { error: 'WPS 文件访问未授权' });
    const ref = rptResolveWpsFile(fileId);
    if (!ref || !fs.existsSync(ref.filePath)) return sendJSON(res, 404, { error: '文件不存在' });
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(ref.name),
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(ref.filePath).pipe(res);
    return;
  }
  wpsm = pathname.match(/^\/api\/wps\/files\/([^/]+)\/save$/);
  if (wpsm && method === 'POST') {
    const fileId = wpsm[1];
    if (!rptVerifyWpsAccess(req, fileId)) return sendJSON(res, 403, { error: 'WPS 文件访问未授权' });
    const ref = rptResolveWpsFile(fileId);
    if (!ref) return sendJSON(res, 404, { error: '文件不存在' });
    const b = await readBody(req);
    const source = b.fileBase64 || b.content || '';
    try {
      let buf = null;
      if (source) buf = Buffer.from(String(source).replace(/^data:.*?;base64,/, ''), 'base64');
      if (!buf || buf.length < 4 || buf.toString('latin1', 0, 4) !== 'PK\u0003\u0004') return sendJSON(res, 400, { error: 'WPS 保存内容不是有效 .docx' });
      fs.mkdirSync(path.dirname(ref.filePath), { recursive: true });
      fs.writeFileSync(ref.filePath, buf);
      await rptAfterWpsSaved(ref);
      return sendJSON(res, 200, { ok: true });
    } catch (e) {
      return sendJSON(res, 422, { error: 'WPS 保存失败：' + e.message });
    }
  }

  // 以下均需登录
  const user = authUser(req);
  if (!user) return sendJSON(res, 401, { error: '未登录或登录已失效' });
  const uid = user.userId;

  if (pathname === '/api/me' && method === 'GET') {
    const { passHash, ...safe } = user;
    return sendJSON(res, 200, safe);
  }

  // 自我更新（displayName / avatar），字段白名单
  if (pathname === '/api/me' && method === 'PATCH') {
    const b = await readBody(req);
    const fields = {};
    if (typeof b.displayName === 'string') {
      const dn = b.displayName.trim();
      if (!dn) return sendJSON(res, 400, { error: '显示名称不能为空' });
      if (dn.length > 32) return sendJSON(res, 400, { error: '显示名称不超过 32 字' });
      fields.displayName = dn;
    }
    if (typeof b.avatar === 'string') {
      // 只接受 base64 dataURL 形式（data:image/<子类型>;base64, 前缀）—— 禁用 RegExp，改 startsWith 链
      const AVATAR_PREFIXES = [
        'data:image/png;base64,',
        'data:image/jpeg;base64,',
        'data:image/jpg;base64,',
        'data:image/gif;base64,',
        'data:image/webp;base64,',
      ];
      if (b.avatar && !AVATAR_PREFIXES.some(p => b.avatar.startsWith(p)))
        return sendJSON(res, 400, { error: 'avatar 必须是 data URL（image/png|jpeg|gif|webp + base64）' });
      if (b.avatar && b.avatar.length > 700 * 1024) // ~512KB 二进制 + base64 膨胀
        return sendJSON(res, 400, { error: 'avatar 过大（>512KB）' });
      fields.avatar = b.avatar || '';
    }
    if (!Object.keys(fields).length) return sendJSON(res, 400, { error: '无可更新字段' });
    const updated = store.update('users', user.id, fields);
    if (!updated) return sendJSON(res, 404, { error: '未找到当前用户' });
    const { passHash, ...safe } = updated;
    return sendJSON(res, 200, safe);
  }

  // 自助修改密码
  if (pathname === '/api/change-password' && method === 'POST') {
    const b = await readBody(req);
    const oldP = b.oldPassword || '';
    const newP = b.newPassword || '';
    if (!oldP || !newP) return sendJSON(res, 400, { error: '旧密码和新密码不能为空' });
    if (newP.length < 6) return sendJSON(res, 400, { error: '新密码至少 6 位' });
    if (!verifyPassword(oldP, user.passHash)) return sendJSON(res, 401, { error: '当前密码不正确' });
    const updated = store.update('users', user.id, { passHash: hashPassword(newP) });
    if (!updated) return sendJSON(res, 404, { error: '未找到当前用户' });
    return sendJSON(res, 200, { ok: true });
  }

  // ---------- 管理员 · 账号审核 / 用户管理（仅 admin） ----------
  const requireAdmin = () => {
    if ((user.role || 'user') !== 'admin') return sendJSON(res, 403, { error: '仅管理员可操作' });
    return null; // 通过
  };
  // 目标用户定位（禁止操作管理员账号）
  const adminTarget = (targetId) => {
    const target = store.query('users', { userId: targetId })[0];
    if (!target) { sendJSON(res, 404, { error: '账号不存在' }); return null; }
    if (publicUser(target).role === 'admin') { sendJSON(res, 400, { error: '不能操作管理员账号' }); return null; }
    return target;
  };
  if (pathname === '/api/admin/users' && method === 'GET') {
    if (requireAdmin()) return;
    const items = store.query('users').map(publicUser).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return sendJSON(res, 200, { items });
  }
  let am = pathname.match(/^\/api\/admin\/users\/([^/]+)\/status$/);
  if (am && method === 'PUT') {
    if (requireAdmin()) return;
    const target = adminTarget(am[1]); if (!target) return;
    const b = await readBody(req);
    const disabled = b && b.disabled;
    if (typeof disabled !== 'boolean') return sendJSON(res, 400, { error: 'disabled 必须为 true 或 false' });
    // 批准（disabled=false）→ 清除 pending；禁用 → 保留原 pending（待审核账号被禁仍显示"已禁用"）
    store.update('users', target.id, { disabled, pending: disabled ? !!target.pending : false });
    return sendJSON(res, 200, { item: publicUser(store.getById('users', target.id)) });
  }
  am = pathname.match(/^\/api\/admin\/users\/([^/]+)\/reset-password$/);
  if (am && method === 'POST') {
    if (requireAdmin()) return;
    const target = adminTarget(am[1]); if (!target) return;
    const b = await readBody(req);
    const newP = (b && b.newPassword) || '';
    if (newP.length < 6) return sendJSON(res, 400, { error: '新密码至少 6 位' });
    store.update('users', target.id, { passHash: hashPassword(newP) });
    return sendJSON(res, 200, { ok: true });
  }
  am = pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
  if (am && method === 'DELETE') {
    if (requireAdmin()) return;
    const target = adminTarget(am[1]); if (!target) return;
    store.remove('users', target.id);
    return sendJSON(res, 200, { ok: true });
  }

  // 项目进度
  if (pathname === '/api/projects' && method === 'GET')
    return sendJSON(res, 200, { items: store.query('projects') });
  if (pathname === '/api/projects' && method === 'POST') {
    const b = await readBody(req);
    const id = store.insert('projects', Object.assign({ owner: uid }, b));
    return sendJSON(res, 200, { item: store.getById('projects', id) });
  }
  let m = pathname.match(/^\/api\/projects\/([^/]+)$/);
  if (m && (method === 'PUT' || method === 'DELETE')) {
    if (method === 'PUT') {
      const b = await readBody(req);
      const upd = {};
      ['title', 'client', 'category', 'name', 'batch', 'stage', 'owner', 'status', 'due', 'progress', 'note', 'materials', 'materialsByStage'].forEach(k => { if (k in b) upd[k] = b[k]; });
      const item = store.update('projects', m[1], upd);
      return item ? sendJSON(res, 200, { item }) : sendJSON(res, 404, { error: '未找到' });
    }
    // 删除保险：id 缺失/非法时绝不删除，防止误清空整张表
    if (method === 'DELETE') {
      const delId = m[1];
      if (!delId || delId === 'undefined' || delId === 'null') {
        return sendJSON(res, 400, { error: '删除失败：无效的记录 ID' });
      }
      return sendJSON(res, 200, { ok: store.remove('projects', delId) });
    }
  }

  // 每日新闻
  if (pathname === '/api/policies' && method === 'GET')
    return sendJSON(res, 200, { items: store.query('policies') });
  if (pathname === '/api/policies' && method === 'POST') {
    const b = await readBody(req);
    const id = store.insert('policies', b);
    return sendJSON(res, 200, { item: store.getById('policies', id) });
  }
  m = pathname.match(/^\/api\/policies\/([^/]+)$/);
  if (m && (method === 'PUT' || method === 'DELETE')) {
    if (method === 'PUT') {
      const b = await readBody(req);
      const upd = {};
      ['date', 'title', 'source', 'tags', 'summary', 'url'].forEach(k => { if (k in b) upd[k] = b[k]; });
      const item = store.update('policies', m[1], upd);
      return item ? sendJSON(res, 200, { item }) : sendJSON(res, 404, { error: '未找到' });
    }
    if (method === 'DELETE') {
      if (!m[1] || m[1] === 'undefined' || m[1] === 'null') return sendJSON(res, 400, { error: '删除失败：无效的记录 ID' });
      return sendJSON(res, 200, { ok: store.remove('policies', m[1]) });
    }
  }

  // 常用网站
  if (pathname === '/api/links' && method === 'GET')
    return sendJSON(res, 200, { items: store.query('links') });
  if (pathname === '/api/links' && method === 'POST') {
    const b = await readBody(req);
    if (!b.name || !b.url) return sendJSON(res, 400, { error: '名称和链接不能为空' });
    const id = store.insert('links', Object.assign({ builtin: false }, b));
    return sendJSON(res, 200, { item: store.getById('links', id) });
  }
  m = pathname.match(/^\/api\/links\/([^/]+)$/);
  if (m && method === 'DELETE') {
    if (!m[1] || m[1] === 'undefined' || m[1] === 'null') return sendJSON(res, 400, { error: '删除失败：无效的记录 ID' });
    return sendJSON(res, 200, { ok: store.remove('links', m[1]) });
  }

  // 立项报告：项目库 + 报告实例（第一版先在本模块内部维护项目，不联动项目进度）
  if (pathname === '/api/report-projects' && method === 'GET')
    return sendJSON(res, 200, { items: store.query('reportProjects').map(rptProjectSummary).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)) });
  if (pathname === '/api/report-projects' && method === 'POST') {
    const b = await readBody(req);
    const company = (b.company || '').trim();
    const name = (b.name || '').trim();
    if (!company) return sendJSON(res, 400, { error: '公司名称不能为空' });
    if (!name) return sendJSON(res, 400, { error: '项目名称不能为空' });
    const now = Date.now();
    const id = store.insert('reportProjects', { company, name, note: b.note || '', createdAt: now, updatedAt: now, owner: uid });
    return sendJSON(res, 200, { item: rptProjectDetail(store.getById('reportProjects', id)) });
  }
  let rpm = pathname.match(/^\/api\/report-projects\/([^/]+)$/);
  if (rpm && (method === 'GET' || method === 'PUT' || method === 'DELETE')) {
    const p = store.getById('reportProjects', rpm[1]);
    if (!p) return sendJSON(res, 404, { error: '未找到项目' });
    if (method === 'GET') return sendJSON(res, 200, { item: rptProjectDetail(p) });
    if (method === 'PUT') {
      const b = await readBody(req);
      const upd = { updatedAt: Date.now() };
      if (typeof b.company === 'string' && b.company.trim()) upd.company = b.company.trim();
      if (typeof b.name === 'string' && b.name.trim()) upd.name = b.name.trim();
      if (typeof b.note === 'string') upd.note = b.note;
      const item = store.update('reportProjects', rpm[1], upd);
      return item ? sendJSON(res, 200, { item: rptProjectDetail(item) }) : sendJSON(res, 404, { error: '未找到项目' });
    }
    if (method === 'DELETE') {
      const instances = store.query('reportInstances', { projectId: rpm[1] });
      instances.forEach(inst => store.remove('reportInstances', inst.id));
      return sendJSON(res, 200, { ok: store.remove('reportProjects', rpm[1]) });
    }
  }

  if (pathname === '/api/report-instances' && method === 'POST') {
    const b = await readBody(req);
    const project = store.getById('reportProjects', b.projectId);
    const template = store.getById('reports', b.templateId);
    const name = (b.name || '').trim();
    if (!project) return sendJSON(res, 404, { error: '请选择有效项目' });
    if (!template) return sendJSON(res, 404, { error: '请选择有效模板' });
    if (!name) return sendJSON(res, 400, { error: '报告实例名称不能为空' });
    const now = Date.now();
    const id = store.insert('reportInstances', {
      projectId: project.id, templateId: template.id, name,
      status: '草稿', homeValues: {}, sectionContents: [], history: [],
      createdAt: now, updatedAt: now, owner: uid,
    });
    store.update('reportProjects', project.id, { updatedAt: now });
    return sendJSON(res, 200, { item: rptInstanceDetail(store.getById('reportInstances', id)) });
  }
  let rim = pathname.match(/^\/api\/report-instances\/([^/]+)\/copy$/);
  if (rim && method === 'POST') {
    const inst = store.getById('reportInstances', rim[1]);
    if (!inst) return sendJSON(res, 404, { error: '未找到立项实例' });
    const now = Date.now();
    const id = store.insert('reportInstances', {
      projectId: inst.projectId,
      templateId: inst.templateId,
      name: (inst.name || '未命名立项') + '-副本',
      status: '草稿',
      homeValues: Object.assign({}, inst.homeValues || {}),
      sectionContents: Array.isArray(inst.sectionContents) ? inst.sectionContents.slice() : [],
      logoBase64: inst.logoBase64 || '',
      history: [],
      sourceInstanceId: inst.id,
      createdAt: now,
      updatedAt: now,
      owner: uid,
    });
    store.update('reportProjects', inst.projectId, { updatedAt: now });
    return sendJSON(res, 200, { item: rptInstanceDetail(store.getById('reportInstances', id)) });
  }
  rim = pathname.match(/^\/api\/report-instances\/([^/]+)\/compose$/);
  if (rim && method === 'POST') {
    const inst = store.getById('reportInstances', rim[1]);
    if (!inst) return sendJSON(res, 404, { error: '未找到立项实例' });
    const template = store.getById('reports', inst.templateId);
    if (!template) return sendJSON(res, 404, { error: '模板已删除，请重新选择模板创建实例' });
    const b = await readBody(req);
    const requestError = rptValidateInstanceRequest(inst, template, b, 'compose');
    if (requestError) return sendJSON(res, 400, { error: requestError });
    const homeValues = (b.homeValues && typeof b.homeValues === 'object') ? b.homeValues : (inst.homeValues || {});
    const input = String(homeValues.__inputContent || b.inputContent || '').trim();
    if (!input) return sendJSON(res, 400, { error: '请先填写右侧输入内容' });
    const rv = rptReportValues(homeValues);
    const skillText = rptLoadSkillText();
    const prompt = [
      '你正在为“小鱼崽工作台”生成《研发立项报告》正文。',
      '以下【RD新2026 skill】是最高优先级生成规则；若与旧模板结构或旧提示冲突，以该 skill 为准。',
      '输出中文纯文本，不要使用 Markdown，不要解释生成过程，内容要能直接填入 Word 模板正文占位符。',
      '只输出报告正文，不要输出封面、表头、签字、日期、审批意见，也不要输出 JSON。',
      '',
      '基础信息：',
      '项目名称：' + (rv['项目名称'] || inst.name || ''),
      '项目负责人：' + (rv['项目负责人'] || ''),
      '项目类别：' + (rv['项目类别'] || ''),
      '项目计划周期：' + (rv['项目计划周期'] || ''),
      '报告编号：' + (rv['报告编号'] || rv['报告编写'] || ''),
      '',
      '【RD新2026 skill】',
      skillText || '未读取到 skill 文件时，按五部分结构生成：一、项目立项背景及组织实施方式；二、研究内容；三、项目实施方案；四、项目计划进度；五、项目成果情况。',
      '',
      '【本次用户提供的专利/技术交底书内容】',
      input,
    ].join('\n');
    try {
      const generated = await callAgnes(prompt);
      const sectionContents = Array.isArray(inst.sectionContents) ? inst.sectionContents.slice() : [];
      sectionContents[1] = generated;
      const item = store.update('reportInstances', inst.id, {
        homeValues: Object.assign({}, homeValues, { __inputContent: input, __generatedContent: generated }),
        sectionContents,
        status: '待确认',
        updatedAt: Date.now(),
      });
      store.update('reportProjects', inst.projectId, { updatedAt: Date.now() });
      return sendJSON(res, 200, { item: rptInstanceDetail(item), generated });
    } catch (e) {
      return sendJSON(res, 502, { error: '生成失败：' + e.message });
    }
  }
  rim = pathname.match(/^\/api\/report-instances\/([^/]+)\/generate$/);
  if (rim && method === 'POST') {
    const inst = store.getById('reportInstances', rim[1]);
    if (!inst) return sendJSON(res, 404, { error: '未找到立项实例' });
    const template = store.getById('reports', inst.templateId);
    if (!template) return sendJSON(res, 404, { error: '模板已删除，请重新选择模板创建实例' });
    const project = store.getById('reportProjects', inst.projectId);
    const b = await readBody(req);
    const requestError = rptValidateInstanceRequest(inst, template, b, 'preview');
    if (requestError) return sendJSON(res, 400, { error: requestError });
    const homeValues = (b.homeValues && typeof b.homeValues === 'object') ? b.homeValues : (inst.homeValues || {});
    const sectionContents = Array.isArray(b.sectionContents) ? b.sectionContents : (inst.sectionContents || []);
    const logoBase64 = typeof b.logoBase64 === 'string' ? b.logoBase64 : (inst.logoBase64 || '');
    try {
      const out = await rptGenerateDocx(template, inst.templateId, { homeValues, sectionContents, logoBase64 },
        [project && project.company, project && project.name, inst.name].filter(Boolean).join('-'));
      const hist = (inst.history || []).concat([{ fileId: out.fileId, ts: out.ts, fileName: out.fileName, values: { homeValues, sectionContents } }]).slice(-50);
      const item = store.update('reportInstances', inst.id, {
        homeValues, sectionContents, logoBase64,
        history: hist, status: '待确认', updatedAt: Date.now(),
      });
      store.update('reportProjects', inst.projectId, { updatedAt: Date.now() });
      return sendJSON(res, 200, Object.assign({}, out, { item: rptInstanceDetail(item) }));
    } catch (e) {
      return sendJSON(res, 422, { error: '生成失败：' + e.message });
    }
  }
  rim = pathname.match(/^\/api\/report-instances\/([^/]+)\/preview$/);
  if (rim && method === 'POST') {
    const inst = store.getById('reportInstances', rim[1]);
    if (!inst) return sendJSON(res, 404, { error: '未找到立项实例' });
    const template = store.getById('reports', inst.templateId);
    if (!template) return sendJSON(res, 404, { error: '模板已删除，请重新选择模板创建实例' });
    const project = store.getById('reportProjects', inst.projectId);
    const b = await readBody(req);
    const homeValues = (b.homeValues && typeof b.homeValues === 'object') ? b.homeValues : (inst.homeValues || {});
    const sectionContents = Array.isArray(b.sectionContents) ? b.sectionContents : (inst.sectionContents || []);
    const logoBase64 = typeof b.logoBase64 === 'string' ? b.logoBase64 : (inst.logoBase64 || '');
    try {
      const out = await rptGenerateDocx(template, inst.templateId, { homeValues, sectionContents, logoBase64 },
        [project && project.company, project && project.name, inst.name, '预览稿'].filter(Boolean).join('-'));
      const docxPath = path.join(RPT_GEN_DIR, out.fileName);
      const pdfName = out.fileName.replace(/\.docx$/i, '') + '.pdf';
      const pdfPath = path.join(RPT_GEN_DIR, pdfName);
      let pdfError = '';
      let imageNames = [];
      try {
        await rptExportPdf(docxPath, pdfPath);
        imageNames = await rptEnsurePdfPages(pdfPath);
      } catch (e) {
        pdfError = e.message || 'PDF 预览生成失败';
      }
      const latestPreview = {
        fileId: out.fileId,
        ts: out.ts,
        fileName: out.fileName,
        fileBase64: rptReadDocxBase64(docxPath),
        pdfName: pdfError ? '' : pdfName,
        imageNames,
        pdfError,
        values: { homeValues, sectionContents },
      };
      const item = store.update('reportInstances', inst.id, {
        homeValues, sectionContents, logoBase64,
        latestPreview, status: '待确认', updatedAt: Date.now(),
      });
      store.update('reportProjects', inst.projectId, { updatedAt: Date.now() });
      return sendJSON(res, 200, { item: rptInstanceDetail(item), preview: latestPreview });
    } catch (e) {
      return sendJSON(res, 422, { error: '生成真实预览失败：' + e.message });
    }
  }
  rim = pathname.match(/^\/api\/report-instances\/([^/]+)\/file$/);
  if (rim && method === 'GET') {
    const u = new URL(req.url, 'http://localhost');
    const fileId = u.searchParams.get('fileId') || '';
    const inst = store.getById('reportInstances', rim[1]);
    const h = inst && (inst.history || []).find(x => String(x.fileId) === String(fileId));
    if (!h) return sendJSON(res, 404, { error: '文件不存在' });
    const fp = rptHistoryDocxPath(inst, h);
    if (!fs.existsSync(fp)) return sendJSON(res, 404, { error: '文件已过期，请重新生成' });
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(h.fileName),
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(fp).pipe(res);
    return;
  }
  rim = pathname.match(/^\/api\/report-instances\/([^/]+)\/open-preview-edit$/);
  if (rim && method === 'POST') {
    try {
      const inst = store.getById('reportInstances', rim[1]);
      const preview = inst && inst.latestPreview;
      if (!inst || !preview || !preview.fileName) return sendJSON(res, 404, { error: '还没有可编辑的预览稿' });
      const fp = rptEnsurePreviewDocxFile(inst);
      await rptOpenLocalDocx(fp);
      return sendJSON(res, 200, { ok: true });
    } catch (e) {
      return sendJSON(res, 422, { error: e.message || '打开预览稿失败' });
    }
  }
  rim = pathname.match(/^\/api\/report-instances\/([^/]+)\/preview-docx$/);
  if (rim && method === 'GET') {
    const u = new URL(req.url, 'http://localhost');
    const fileId = u.searchParams.get('fileId') || '';
    const inst = store.getById('reportInstances', rim[1]);
    const preview = inst && inst.latestPreview && String(inst.latestPreview.fileId) === String(fileId) ? inst.latestPreview : null;
    if (!inst || !preview || !preview.fileName) return sendJSON(res, 404, { error: '还没有可编辑的预览稿，请重新生成预览' });
    const fp = rptEnsurePreviewDocxFile(inst);
    if (!fp || !fs.existsSync(fp)) return sendJSON(res, 404, { error: '预览稿文件不存在，请重新生成预览' });
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(preview.fileName),
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(fp).pipe(res);
    return;
  }
  rim = pathname.match(/^\/api\/report-instances\/([^/]+)\/wps-url$/);
  if (rim && method === 'POST') {
    if (!WPS_APP_ID || !WPS_APP_SECRET) return sendJSON(res, 422, { error: 'WPS 在线编辑未配置 AppID/AppSecret' });
    const inst = store.getById('reportInstances', rim[1]);
    const preview = inst && inst.latestPreview;
    if (!inst || !preview || !preview.fileName) return sendJSON(res, 404, { error: '还没有可编辑的预览稿' });
    const fp = rptPreviewDocxFileOf(inst);
    if (!fp || !rptEnsurePreviewDocxFile(inst)) return sendJSON(res, 404, { error: '预览稿文件不存在，请重新生成预览' });
    const fileId = 'pre_' + rim[1];
    return sendJSON(res, 200, { url: rptWpsEditUrl(req, fileId, preview.fileName || '预览稿.docx'), fileId });
  }
  rim = pathname.match(/^\/api\/report-instances\/([^/]+)\/sync-preview$/);
  if (rim && method === 'POST') {
    try {
      const inst = store.getById('reportInstances', rim[1]);
      const preview = inst && inst.latestPreview;
      if (!inst || !preview || !preview.fileName) return sendJSON(res, 404, { error: '还没有可同步的预览稿' });
      const docxPath = rptEnsurePreviewDocxFile(inst);
      if (!docxPath) return sendJSON(res, 404, { error: '预览稿文件不存在，请重新生成预览' });
      let pdfName = preview.pdfName || preview.fileName.replace(/\.docx$/i, '') + '.pdf';
      let pdfError = '';
      let imageNames = [];
      try {
        await rptExportPdf(docxPath, path.join(RPT_GEN_DIR, pdfName));
        imageNames = await rptEnsurePdfPages(path.join(RPT_GEN_DIR, pdfName));
      } catch (e) {
        pdfName = '';
        pdfError = e.message || 'PDF 预览生成失败';
      }
      const latestPreview = Object.assign({}, preview, { ts: Date.now(), fileBase64: rptReadDocxBase64(docxPath), pdfName, imageNames, pdfError });
      const item = store.update('reportInstances', inst.id, { latestPreview, updatedAt: Date.now() });
      store.update('reportProjects', inst.projectId, { updatedAt: Date.now() });
      return sendJSON(res, 200, { item: rptInstanceDetail(item) });
    } catch (e) {
      return sendJSON(res, 422, { error: e.message || '同步预览失败' });
    }
  }
  rim = pathname.match(/^\/api\/report-instances\/([^/]+)\/finalize-preview$/);
  if (rim && method === 'POST') {
    const inst = store.getById('reportInstances', rim[1]);
    const preview = inst && inst.latestPreview;
    if (!inst || !preview || !preview.fileName || !preview.fileId) return sendJSON(res, 404, { error: '还没有可定稿的预览稿' });
    const fp = rptEnsurePreviewDocxFile(inst);
    if (!fs.existsSync(fp)) return sendJSON(res, 404, { error: '预览稿文件不存在，请重新生成预览' });
    const hist = (inst.history || []).concat([{
      fileId: preview.fileId,
      ts: Date.now(),
      fileName: preview.fileName,
      fileBase64: preview.fileBase64 || rptReadDocxBase64(fp),
      values: preview.values || { homeValues: inst.homeValues || {}, sectionContents: inst.sectionContents || [] },
    }]).slice(-50);
    const item = store.update('reportInstances', inst.id, { history: hist, status: '已定稿', updatedAt: Date.now() });
    store.update('reportProjects', inst.projectId, { updatedAt: Date.now() });
    return sendJSON(res, 200, { item: rptInstanceDetail(item), fileId: preview.fileId, fileName: preview.fileName });
  }
  rim = pathname.match(/^\/api\/report-instances\/([^/]+)\/preview-images$/);
  if (rim && method === 'GET') {
    const inst = store.getById('reportInstances', rim[1]);
    const preview = inst && inst.latestPreview;
    const fp = preview && preview.pdfName ? path.join(RPT_GEN_DIR, preview.pdfName) : '';
    if (!fp) return sendJSON(res, 404, { error: '预览文件不存在，请重新生成预览' });
    if (!fs.existsSync(fp)) {
      const docxPath = rptEnsurePreviewDocxFile(inst);
      if (!docxPath || !fs.existsSync(docxPath)) return sendJSON(res, 404, { error: '预览稿源文件不存在，请重新生成预览' });
      try { await rptExportPdf(docxPath, fp); }
      catch (e) { return sendJSON(res, 422, { error: '页面预览重建失败：' + e.message }); }
    }
    const imageNames = await rptEnsurePdfPages(fp);
    const images = imageNames.map(name => 'data:image/jpeg;base64,' + fs.readFileSync(path.join(RPT_GEN_DIR, name)).toString('base64'));
    return sendJSON(res, 200, { pages: images.length, images });
  }
  rim = pathname.match(/^\/api\/report-instances\/([^/]+)\/preview-image$/);
  if (rim && method === 'GET') {
    const u = new URL(req.url, 'http://localhost');
    const page = Math.max(1, Number(u.searchParams.get('page') || 1));
    const inst = store.getById('reportInstances', rim[1]);
    const preview = inst && inst.latestPreview;
    const fp = preview && preview.pdfName ? path.join(RPT_GEN_DIR, preview.pdfName) : '';
    if (!fp || !fs.existsSync(fp)) return sendJSON(res, 404, { error: '预览文件不存在，请重新生成预览' });
    const imageNames = await rptEnsurePdfPages(fp);
    const imageName = imageNames[page - 1];
    if (!imageName) return sendJSON(res, 404, { error: '预览页不存在' });
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-cache' });
    fs.createReadStream(path.join(RPT_GEN_DIR, imageName)).pipe(res);
    return;
  }
  rim = pathname.match(/^\/api\/report-instances\/([^/]+)\/preview-file$/);
  if (rim && method === 'POST') {
    const inst = store.getById('reportInstances', rim[1]);
    const preview = inst && inst.latestPreview;
    if (!inst || !preview || !preview.fileName || !preview.fileId) return sendJSON(res, 404, { error: '还没有可同步的预览稿' });
    const b = await readBody(req);
    const b64 = b.fileBase64 || '';
    if (!b64) return sendJSON(res, 400, { error: '请选择修改后的 .docx 预览稿' });
    if (b64.length > 12 * 1024 * 1024) return sendJSON(res, 400, { error: '预览稿文件过大（>9MB）' });
    let buf;
    try { buf = Buffer.from(b64, 'base64'); } catch (e) { return sendJSON(res, 400, { error: '文件数据非法' }); }
    if (buf.length < 4 || buf.toString('latin1', 0, 4) !== 'PK\u0003\u0004')
      return sendJSON(res, 400, { error: '不是有效的 .docx 文件（需 Word/WPS 文档）' });
    fs.mkdirSync(RPT_GEN_DIR, { recursive: true });
    const fileName = preview.fileName;
    const docxPath = path.join(RPT_GEN_DIR, fileName);
    const tmpPath = docxPath + '.uploading-' + Date.now();
    fs.writeFileSync(tmpPath, buf);
    fs.copyFileSync(tmpPath, docxPath);
    try { fs.rmSync(tmpPath, { force: true }); } catch (e) {}
    let pdfName = preview.pdfName || fileName.replace(/\.docx$/i, '') + '.pdf';
    let pdfError = '';
    let imageNames = [];
    try {
      await rptExportPdf(docxPath, path.join(RPT_GEN_DIR, pdfName));
      imageNames = await rptEnsurePdfPages(path.join(RPT_GEN_DIR, pdfName));
    } catch (e) {
      pdfName = '';
      pdfError = e.message || 'PDF 预览生成失败';
    }
    const latestPreview = Object.assign({}, preview, {
      fileBase64: b64,
      pdfName,
      imageNames,
      pdfError,
      editedAt: Date.now(),
      uploadedName: (typeof b.name === 'string' && b.name.trim()) ? b.name.trim() : '',
    });
    const item = store.update('reportInstances', inst.id, { latestPreview, updatedAt: Date.now() });
    store.update('reportProjects', inst.projectId, { updatedAt: Date.now() });
    return sendJSON(res, 200, { item: rptInstanceDetail(item), preview: latestPreview });
  }
  if (rim && method === 'GET') {
    const u = new URL(req.url, 'http://localhost');
    const fileId = u.searchParams.get('fileId') || '';
    const inst = store.getById('reportInstances', rim[1]);
    const p = inst && inst.latestPreview && String(inst.latestPreview.fileId) === String(fileId) ? inst.latestPreview : null;
    if (!p || !p.pdfName) return sendJSON(res, 404, { error: '预览文件不存在，请重新生成预览' });
    const fp = path.join(RPT_GEN_DIR, p.pdfName);
    if (!fs.existsSync(fp)) return sendJSON(res, 404, { error: '预览文件已过期，请重新生成预览' });
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': "inline; filename*=UTF-8''" + encodeURIComponent(p.pdfName),
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(fp).pipe(res);
    return;
  }
  rim = pathname.match(/^\/api\/report-instances\/([^/]+)$/);
  if (rim && (method === 'GET' || method === 'PUT' || method === 'DELETE')) {
    const inst = store.getById('reportInstances', rim[1]);
    if (!inst) return sendJSON(res, 404, { error: '未找到立项实例' });
    if (method === 'GET') return sendJSON(res, 200, { item: rptInstanceDetail(inst) });
    if (method === 'PUT') {
      const b = await readBody(req);
      const upd = { updatedAt: Date.now() };
      if (typeof b.name === 'string' && b.name.trim()) upd.name = b.name.trim();
      if (b.homeValues && typeof b.homeValues === 'object') upd.homeValues = b.homeValues;
      if (Array.isArray(b.sectionContents)) upd.sectionContents = b.sectionContents;
      if (typeof b.logoBase64 === 'string') upd.logoBase64 = b.logoBase64;
      if (typeof b.status === 'string' && ['草稿', '编排中', '待确认', '已定稿'].includes(b.status)) upd.status = b.status;
      if (upd.status !== '已定稿' && ((upd.homeValues && Object.keys(upd.homeValues).length) || (upd.sectionContents || []).some(Boolean))) upd.status = '编排中';
      const item = store.update('reportInstances', rim[1], upd);
      store.update('reportProjects', inst.projectId, { updatedAt: upd.updatedAt });
      return item ? sendJSON(res, 200, { item: rptInstanceDetail(item) }) : sendJSON(res, 404, { error: '未找到立项实例' });
    }
    if (method === 'DELETE') {
      store.update('reportProjects', inst.projectId, { updatedAt: Date.now() });
      return sendJSON(res, 200, { ok: store.remove('reportInstances', rim[1]) });
    }
  }

  // 立项报告：模板库（上传 docx → 解析占位符 → 填内容 → 一键生成旧模式仍保留兼容）
  if (pathname === '/api/reports' && method === 'GET')
    return sendJSON(res, 200, { items: rptList() });
  if (pathname === '/api/reports' && method === 'POST') {
    const b = await readBody(req);
    const name = (b.name || '').trim();
    const b64 = b.fileBase64 || '';
    if (!name) return sendJSON(res, 400, { error: '模板名称不能为空' });
    if (!b64) return sendJSON(res, 400, { error: '请选择要上传的 .docx 模板文件' });
    if (b64.length > 10 * 1024 * 1024) return sendJSON(res, 400, { error: '模板文件过大（>7MB）' });
    let buf;
    try { buf = Buffer.from(b64, 'base64'); } catch (e) { return sendJSON(res, 400, { error: '文件数据非法' }); }
    if (buf.length < 4 || buf.toString('latin1', 0, 4) !== 'PK\u0003\u0004')
      return sendJSON(res, 400, { error: '不是有效的 .docx 文件（需 zip 格式）' });
    fs.mkdirSync(RPT_DIR, { recursive: true });
    const id = store.insert('reports', { name });
    const filePath = rptFileOf(id);
    fs.writeFileSync(filePath, buf);
    try {
      const { structure, placeholders, hasLogo } = await rptParseTemplate(filePath, id);
      const now = Date.now();
      const updated = store.update('reports', id, {
        name, note: '', createdAt: now, updatedAt: now,
        placeholders, fieldLabels: {}, structure, history: [], anchors: [], hasLogo, templateFileBase64: b64,
      });
      if (!updated) return sendJSON(res, 404, { error: '写入失败' });
      return sendJSON(res, 200, { item: rptDetail(updated) });
    } catch (e) {
      try { fs.rmSync(filePath, { force: true }); } catch (e2) {}
      store.remove('reports', id);
      return sendJSON(res, 422, { error: '模板解析失败：' + e.message });
    }
  }
  let rm = pathname.match(/^\/api\/reports\/([^/]+)\/open-edit$/);
  if (rm && method === 'POST') {
    try {
      const t = store.getById('reports', rm[1]);
      if (!t) return sendJSON(res, 404, { error: '未找到模板' });
      await rptOpenLocalDocx(rptFileOf(rm[1]));
      return sendJSON(res, 200, { ok: true });
    } catch (e) {
      return sendJSON(res, 422, { error: e.message || '打开模板失败' });
    }
  }
  rm = pathname.match(/^\/api\/reports\/([^/]+)\/wps-url$/);
  if (rm && method === 'POST') {
    if (!WPS_APP_ID || !WPS_APP_SECRET) return sendJSON(res, 422, { error: 'WPS 在线编辑未配置 AppID/AppSecret' });
    const t = store.getById('reports', rm[1]);
    if (!t) return sendJSON(res, 404, { error: '未找到模板' });
    const fp = rptFileOf(rm[1]);
    if (!fs.existsSync(fp)) return sendJSON(res, 404, { error: '模板文件缺失，请重新上传模板' });
    const fileId = 'tpl_' + rm[1];
    return sendJSON(res, 200, { url: rptWpsEditUrl(req, fileId, (t.name || '立项报告模板') + '.docx'), fileId });
  }
  rm = pathname.match(/^\/api\/reports\/([^/]+)\/template-file$/);
  if (rm && method === 'POST') {
    const t = store.getById('reports', rm[1]);
    if (!t) return sendJSON(res, 404, { error: '未找到模板' });
    const b = await readBody(req);
    const b64 = b.fileBase64 || '';
    if (!b64) return sendJSON(res, 400, { error: '请选择要上传的 .docx 模板文件' });
    if (b64.length > 10 * 1024 * 1024) return sendJSON(res, 400, { error: '模板文件过大（>7MB）' });
    let buf;
    try { buf = Buffer.from(b64, 'base64'); } catch (e) { return sendJSON(res, 400, { error: '文件数据非法' }); }
    if (buf.length < 4 || buf.toString('latin1', 0, 4) !== 'PK\u0003\u0004')
      return sendJSON(res, 400, { error: '不是有效的 .docx 文件（需 zip 格式）' });
    fs.mkdirSync(RPT_DIR, { recursive: true });
    const filePath = rptFileOf(rm[1]);
    const tmpPath = filePath + '.uploading-' + Date.now();
    try {
      fs.writeFileSync(tmpPath, buf);
      const parsed = await rptParseTemplate(tmpPath, rm[1]);
      fs.copyFileSync(tmpPath, filePath);
      try { fs.rmSync(tmpPath, { force: true }); } catch (e2) {}
      const name = (typeof b.name === 'string' && b.name.trim()) ? b.name.trim().replace(/\.docx$/i, '') : t.name;
      const updated = store.update('reports', rm[1], {
        name,
        placeholders: parsed.placeholders,
        structure: parsed.structure,
        hasLogo: parsed.hasLogo,
        templateFileBase64: b64,
        updatedAt: Date.now(),
      });
      return updated ? sendJSON(res, 200, { item: rptDetail(updated) }) : sendJSON(res, 404, { error: '写入失败' });
    } catch (e) {
      try { fs.rmSync(tmpPath, { force: true }); } catch (e2) {}
      return sendJSON(res, 422, { error: '模板同步失败：' + e.message });
    }
  }
  if (rm && method === 'GET') {
    const t = store.getById('reports', rm[1]);
    if (!t) return sendJSON(res, 404, { error: '未找到模板' });
    const filePath = rptFileOf(rm[1]);
    if (!fs.existsSync(filePath)) return sendJSON(res, 404, { error: '模板文件缺失，请重新上传模板' });
    const name = rptSafeName((t.name || '立项报告模板').replace(/\.docx$/i, '')) + '.docx';
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(name),
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(filePath).pipe(res);
    return;
  }
  rm = pathname.match(/^\/api\/reports\/([^/]+)\/sync$/);
  if (rm && method === 'POST') {
    try {
      const item = await rptSyncTemplate(rm[1]);
      return sendJSON(res, 200, { item });
    } catch (e) {
      return sendJSON(res, 422, { error: e.message || '同步模板失败' });
    }
  }
  rm = pathname.match(/^\/api\/reports\/([^/]+)\/preview$/);
  if (rm && method === 'POST') {
    try {
      const p = await rptTemplatePreview(rm[1]);
      return sendJSON(res, 200, { preview: p });
    } catch (e) {
      return sendJSON(res, 422, { error: '模板预览生成失败：' + e.message });
    }
  }
  rm = pathname.match(/^\/api\/reports\/([^/]+)\/preview-images$/);
  if (rm && method === 'GET') {
    const t = store.getById('reports', rm[1]);
    if (!t) return sendJSON(res, 404, { error: '未找到模板' });
    const expected = String(t.updatedAt || t.createdAt || rm[1]);
    const fp = path.join(RPT_PREVIEW_DIR, rm[1] + '-' + expected + '.pdf');
    if (!fs.existsSync(fp)) {
      const docxPath = rptFileOf(rm[1]);
      if (!fs.existsSync(docxPath)) return sendJSON(res, 404, { error: '模板文件不存在，请重新上传模板' });
      try {
        fs.mkdirSync(RPT_PREVIEW_DIR, { recursive: true });
        await rptExportPdf(docxPath, fp);
      } catch (e) { return sendJSON(res, 422, { error: '模板页面预览重建失败：' + e.message }); }
    }
    const imageNames = await rptEnsurePdfPages(fp);
    const images = imageNames.map(name => 'data:image/jpeg;base64,' + fs.readFileSync(path.join(RPT_PREVIEW_DIR, name)).toString('base64'));
    return sendJSON(res, 200, { pages: images.length, images });
  }
  rm = pathname.match(/^\/api\/reports\/([^/]+)\/preview-image$/);
  if (rm && method === 'GET') {
    const t = store.getById('reports', rm[1]);
    if (!t) return sendJSON(res, 404, { error: '未找到模板' });
    const u = new URL(req.url, 'http://localhost');
    const page = Math.max(1, Number(u.searchParams.get('page') || 1));
    const expected = String(t.updatedAt || t.createdAt || rm[1]);
    const fp = path.join(RPT_PREVIEW_DIR, rm[1] + '-' + expected + '.pdf');
    if (!fs.existsSync(fp)) return sendJSON(res, 404, { error: '预览文件不存在，请重新生成模板预览' });
    const imageNames = await rptEnsurePdfPages(fp);
    const imageName = imageNames[page - 1];
    if (!imageName) return sendJSON(res, 404, { error: '预览页不存在' });
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-cache' });
    fs.createReadStream(path.join(RPT_PREVIEW_DIR, imageName)).pipe(res);
    return;
  }
  rm = pathname.match(/^\/api\/reports\/([^/]+)\/preview-file$/);
  if (rm && method === 'GET') {
    const t = store.getById('reports', rm[1]);
    if (!t) return sendJSON(res, 404, { error: '未找到模板' });
    const u = new URL(req.url, 'http://localhost');
    const fileId = u.searchParams.get('fileId') || '';
    const expected = String(t.updatedAt || t.createdAt || rm[1]);
    if (fileId !== expected) return sendJSON(res, 404, { error: '预览文件已过期，请重新生成模板预览' });
    const pdfName = rm[1] + '-' + expected + '.pdf';
    const fp = path.join(RPT_PREVIEW_DIR, pdfName);
    if (!fs.existsSync(fp)) return sendJSON(res, 404, { error: '预览文件不存在，请重新生成模板预览' });
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Disposition': "inline; filename*=UTF-8''" + encodeURIComponent(pdfName),
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(fp).pipe(res);
    return;
  }
  // 生成：锚点/占位符替换 + 可选 logo 替换 → 重打包 docx → 记录历史
  rm = pathname.match(/^\/api\/reports\/([^/]+)\/generate$/);
  if (rm && method === 'POST') {
    const t = store.getById('reports', rm[1]);
    if (!t) return sendJSON(res, 404, { error: '未找到模板' });
    const filePath = rptFileOf(rm[1]);
    if (!fs.existsSync(filePath)) return sendJSON(res, 404, { error: '模板文件缺失，请重新上传模板' });
    const b = await readBody(req);
    const sections = rptSections(t);
    const useSections = sections.length > 1 && (b.homeValues || b.sectionContents);
    let logoBuf = null;
    if (b.logoBase64) {
      try { logoBuf = Buffer.from(b.logoBase64, 'base64'); } catch (e) { logoBuf = null; }
      if (logoBuf && logoBuf.length > 4 * 1024 * 1024) return sendJSON(res, 400, { error: 'logo 图片过大（>4MB）' });
    }
    try {
      const { xml } = await rptParseTemplate(filePath, rm[1]);
      let values, anchors;
      if (useSections) {
        // 板块化生成：首页字段填表格值单元格 + 各板块主段落填 AI 内容
        anchors = [];
        values = {};
        const home = sections[0] || {};
        const homeValues = (b.homeValues && typeof b.homeValues === 'object') ? b.homeValues : {};
        (home.fields || []).forEach(f => {
          if (homeValues[f.label] !== undefined && homeValues[f.label] !== '') {
            anchors.push({ ref: f.ref, field: f.label });
            values[f.label] = homeValues[f.label];
          }
        });
        const secContents = Array.isArray(b.sectionContents) ? b.sectionContents : [];
        for (let i = 0; i < sections.length; i++) {
          const s = sections[i];
          if (s.kind === 'home') continue;
          if (s.disabled) continue; // 停用板块：保留模板原文，不填充
          if (!s.anchor) continue;
          const content = secContents[i];
          if (typeof content === 'string' && content.trim() !== '') {
            anchors.push({ ref: s.anchor, field: '__s' + i });
            values['__s' + i] = content;
          }
        }
      } else {
        // 旧模式（兼容）：{{}} 占位符 + 手动 anchors
        values = (b.values && typeof b.values === 'object') ? b.values : {};
        anchors = t.anchors || [];
      }
      const outXml = docxLib.fill(xml, values, anchors);
      const ts = Date.now();
      const outName = (t.name || '立项报告').replace(/\.docx$/i, '') + '-' + ts + '.docx';
      const tmp = path.join(store.DATA_DIR, 'reports-gen-tmp', rm[1] + '-' + ts);
      await docxLib.extract(filePath, tmp);
      fs.writeFileSync(path.join(tmp, 'word', 'document.xml'), outXml, 'utf8');
      let logoApplied = false;
      if (logoBuf) {
        logoApplied = rptReplaceLogo(tmp, logoBuf);
        if (!logoApplied) return sendJSON(res, 422, { error: '模板中未找到可替换的图片（logo）' });
      }
      fs.mkdirSync(RPT_GEN_DIR, { recursive: true });
      await docxLib.pack(tmp, path.join(RPT_GEN_DIR, outName));
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
      const histValues = useSections ? { homeValues: b.homeValues || {}, sectionContents: Array.isArray(b.sectionContents) ? b.sectionContents : [] } : values;
      const hist = (t.history || []).concat([{ fileId: ts, ts, values: histValues, fileName: outName }]).slice(-50);
      store.update('reports', rm[1], { updatedAt: Date.now(), history: hist });
      return sendJSON(res, 200, { fileId: ts, fileName: outName, ts, logoApplied });
    } catch (e) {
      return sendJSON(res, 422, { error: '生成失败：' + e.message });
    }
  }
  // 保存板块调整：sections: [{ index, title?, disabled? }] → sectionMeta（title 改名 / disabled 停用保留原文）
  rm = pathname.match(/^\/api\/reports\/([^/]+)\/sections$/);
  if (rm && method === 'PUT') {
    const t = store.getById('reports', rm[1]);
    if (!t) return sendJSON(res, 404, { error: '未找到模板' });
    const b = await readBody(req);
    const list = Array.isArray(b.sections) ? b.sections : [];
    const meta = {};
    for (const x of list) {
      if (!x || typeof x !== 'object') continue;
      const i = parseInt(x.index, 10);
      if (isNaN(i) || i < 0) continue;
      const m = {};
      if (typeof x.title === 'string' && x.title.trim()) m.title = x.title.trim();
      if (typeof x.disabled === 'boolean') m.disabled = x.disabled;
      if (Object.keys(m).length) meta[i] = m;
    }
    const updated = store.update('reports', rm[1], { sectionMeta: meta, updatedAt: Date.now() });
    return updated ? sendJSON(res, 200, { item: rptDetail(updated) }) : sendJSON(res, 404, { error: '未找到' });
  }
  // 下载生成的文件
  rm = pathname.match(/^\/api\/reports\/([^/]+)\/file$/);
  if (rm && method === 'GET') {
    const u = new URL(req.url, 'http://localhost');
    const fileId = u.searchParams.get('fileId') || '';
    const t = store.getById('reports', rm[1]);
    const h = t && (t.history || []).find(x => String(x.fileId) === String(fileId));
    if (!h) return sendJSON(res, 404, { error: '文件不存在' });
    const fp = path.join(RPT_GEN_DIR, h.fileName);
    if (!fs.existsSync(fp)) return sendJSON(res, 404, { error: '文件已过期，请重新生成' });
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(h.fileName),
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(fp).pipe(res);
    return;
  }
  rm = pathname.match(/^\/api\/reports\/([^/]+)$/);
  if (rm && (method === 'GET' || method === 'PUT' || method === 'DELETE')) {
    if (method === 'GET') {
      const t = store.getById('reports', rm[1]);
      return t ? sendJSON(res, 200, { item: rptDetail(t) }) : sendJSON(res, 404, { error: '未找到' });
    }
    if (method === 'PUT') {
      const b = await readBody(req);
      const upd = {};
      if (typeof b.name === 'string' && b.name.trim()) upd.name = b.name.trim();
      if (typeof b.note === 'string') upd.note = b.note;
      if (b.fieldLabels && typeof b.fieldLabels === 'object') {
        const fl = {};
        for (const [k, v] of Object.entries(b.fieldLabels)) if (typeof v === 'string' && v.trim()) fl[k] = v.trim();
        upd.fieldLabels = fl;
      }
      if (Array.isArray(b.anchors)) {
        upd.anchors = b.anchors
          .filter(x => x && typeof x.field === 'string' && x.field.trim() && typeof x.ref === 'string' && x.ref.trim())
          .map(x => ({ field: x.field.trim(), ref: x.ref.trim() }));
      }
      upd.updatedAt = Date.now();
      const item = store.update('reports', rm[1], upd);
      return item ? sendJSON(res, 200, { item: rptDetail(item) }) : sendJSON(res, 404, { error: '未找到' });
    }
    if (method === 'DELETE') {
      if (!rm[1] || rm[1] === 'undefined' || rm[1] === 'null') return sendJSON(res, 400, { error: '删除失败：无效的记录 ID' });
      try { fs.rmSync(rptFileOf(rm[1]), { force: true }); } catch (e) {}
      return sendJSON(res, 200, { ok: store.remove('reports', rm[1]) });
    }
  }

  // 知识产权 / 专利
  if (pathname === '/api/ip' && method === 'GET')
    return sendJSON(res, 200, { items: store.query('ip') });
  if (pathname === '/api/ip' && method === 'POST') {
    const b = await readBody(req);
    if (!b.client || !b.name) return sendJSON(res, 400, { error: '客户企业与知识产权名称不能为空' });
    const id = store.insert('ip', Object.assign({ owner: uid }, b));
    return sendJSON(res, 200, { item: store.getById('ip', id) });
  }
  m = pathname.match(/^\/api\/ip\/([^/]+)$/);
  if (m && (method === 'PUT' || method === 'DELETE')) {
    if (method === 'PUT') {
      const b = await readBody(req);
      const upd = {};
      ['client', 'type', 'name', 'applicationNo', 'stage', 'outcome', 'applicant', 'inventor', 'owner', 'filingDate', 'due', 'annuityDue', 'progress', 'note', 'documents'].forEach(k => { if (k in b) upd[k] = b[k]; });
      const item = store.update('ip', m[1], upd);
      return item ? sendJSON(res, 200, { item }) : sendJSON(res, 404, { error: '未找到' });
    }
    if (method === 'DELETE') {
      if (!m[1] || m[1] === 'undefined' || m[1] === 'null') return sendJSON(res, 400, { error: '删除失败：无效的记录 ID' });
      return sendJSON(res, 200, { ok: store.remove('ip', m[1]) });
    }
  }

  // 项目追踪（对标申报机会聚合：先 UI + 种子，数据闭环后续接入）
  if (pathname === '/api/tracking' && method === 'GET') {
    const items = store.query('tracking').map(item => {
      if (item.category === 'other') {
        const category = classifyTrackingCategory(item.title, item.dept, item.desc);
        if (category !== 'other') return store.update('tracking', item.id, { category, updatedAt: item.updatedAt || Date.now() });
      }
      return item;
    });
    return sendJSON(res, 200, { items });
  }
  if (pathname === '/api/tracking' && method === 'POST') {
    const b = await readBody(req);
    if (!b.title) return sendJSON(res, 400, { error: '标题不能为空' });
    const now = Date.now();
    const id = store.insert('tracking', Object.assign({ createdAt: now, updatedAt: now }, b));
    return sendJSON(res, 200, { item: store.getById('tracking', id) });
  }
  m = pathname.match(/^\/api\/tracking\/([^/]+)$/);
  if (m && (method === 'PUT' || method === 'DELETE')) {
    if (method === 'PUT') {
      const b = await readBody(req);
      const upd = {};
      ['title', 'category', 'dept', 'region', 'sourceName', 'sourceType', 'sourceUrl', 'due', 'desc', 'subscribed', 'remindDays'].forEach(k => { if (k in b) upd[k] = b[k]; });
      upd.updatedAt = Date.now();
      const item = store.update('tracking', m[1], upd);
      return item ? sendJSON(res, 200, { item }) : sendJSON(res, 404, { error: '未找到' });
    }
    if (method === 'DELETE') {
      if (!m[1] || m[1] === 'undefined' || m[1] === 'null') return sendJSON(res, 400, { error: '删除失败：无效的记录 ID' });
      return sendJSON(res, 200, { ok: store.remove('tracking', m[1]) });
    }
  }

  // 数据源管理（网站录入口：官网为主 + 公众号兜底）
  if (pathname === '/api/sources' && method === 'GET')
    return sendJSON(res, 200, { items: store.query('sources') });
  if (pathname === '/api/sources' && method === 'POST') {
    const b = await readBody(req);
    if (!b.name || !b.url) return sendJSON(res, 400, { error: '名称和链接不能为空' });
    const id = store.insert('sources', Object.assign({ type: 'gov', region: 'other', enabled: true, lastSync: 0, count: 0 }, b));
    return sendJSON(res, 200, { item: store.getById('sources', id) });
  }
  m = pathname.match(/^\/api\/sources\/([^/]+)$/);
  if (m && (method === 'PUT' || method === 'DELETE')) {
    if (method === 'PUT') {
      const b = await readBody(req);
      const upd = {};
      ['name', 'url', 'type', 'region', 'enabled', 'lastSync', 'count'].forEach(k => { if (k in b) upd[k] = b[k]; });
      const item = store.update('sources', m[1], upd);
      return item ? sendJSON(res, 200, { item }) : sendJSON(res, 404, { error: '未找到' });
    }
    if (method === 'DELETE') {
      if (!m[1] || m[1] === 'undefined' || m[1] === 'null') return sendJSON(res, 400, { error: '删除失败：无效的记录 ID' });
      return sendJSON(res, 200, { ok: store.remove('sources', m[1]) });
    }
  }
  // 单源同步：抓列表 → 抽通知 → 去重写入 tracking
  m = pathname.match(/^\/api\/sources\/([^/]+)\/sync$/);
  if (m && method === 'POST') {
    const src = store.getById('sources', m[1]);
    if (!src) return sendJSON(res, 404, { error: '未找到数据源' });
    try {
      const r = await syncSource(src);
      return sendJSON(res, 200, r);
    } catch (e) {
      return sendJSON(res, 502, { error: '同步失败：' + e.message });
    }
  }
  // 同步全部已启用数据源（供定时触发器 / 手动"同步全部"调用）
  if (pathname === '/api/sync-all' && method === 'POST') {
    return runSyncAll(res);
  }
  // 公众号兜底：粘贴文章链接 → 解析标题+截止日 → 写 tracking
  if (pathname === '/api/tracking/import' && method === 'POST') {
    const b = await readBody(req);
    if (!b.url) return sendJSON(res, 400, { error: '链接不能为空' });
    try {
      const html = await crawler.fetchText(b.url);
      const a = crawler.parseArticle(html);
      if (!a.title) return sendJSON(res, 422, { error: '未能解析出标题，请手动录入' });
      const id = store.insert('tracking', {
        title: a.title, category: b.category || 'other', dept: b.dept || '',
        region: b.region || 'other', sourceUrl: b.url,
        due: a.due ? a.due + 'T18:00:00' : '', desc: b.desc || '',
        subscribed: false, remindDays: 3,
      });
      return sendJSON(res, 200, { item: store.getById('tracking', id) });
    } catch (e) {
      return sendJSON(res, 502, { error: '抓取失败：' + e.message });
    }
  }

  // AI 助理（有 Agnes key 走真实大模型，否则规则兜底）
  if (pathname === '/api/ai' && method === 'POST') {
    const b = await readBody(req);
    const msg = (b.message || '').trim();
    if (!AGNES_API_KEY) {
      return sendJSON(res, 200, { reply: aiReply(msg), mode: 'rule', ts: Date.now() });
    }
    try {
      const reply = await callAgnes(msg);
      return sendJSON(res, 200, { reply, mode: 'agnes', ts: Date.now() });
    } catch (e) {
      const detail = (e && e.message) ? e.message : String(e);
      return sendJSON(res, 200, { reply: 'AI 调用失败：' + detail + '（请检查网络或密钥配置）', mode: 'error', ts: Date.now() });
    }
  }

  // 图片生成：POST /api/image {prompt,size} → {url,mode:'image'}
  if (pathname === '/api/image' && method === 'POST') {
    const b = await readBody(req);
    const prompt = (b.prompt || '').trim();
    if (!prompt) return sendJSON(res, 400, { error: 'prompt 不能为空' });
    if (!AGNES_API_KEY) return sendJSON(res, 200, { error: '未配置 AGNES_API_KEY', mode: 'error', ts: Date.now() });
    try {
      const url = await callAgnesImage(prompt, b.size);
      return sendJSON(res, 200, { url, mode: 'image', ts: Date.now() });
    } catch (e) {
      const detail = (e && e.message) ? e.message : String(e);
      return sendJSON(res, 200, { error: '图片生成失败：' + detail, mode: 'error', ts: Date.now() });
    }
  }

  // 视频创建：POST /api/video {prompt,width,height,frames,fps} → {videoId,status,mode:'video'}
  if (pathname === '/api/video' && method === 'POST') {
    const b = await readBody(req);
    const prompt = (b.prompt || '').trim();
    if (!prompt) return sendJSON(res, 400, { error: 'prompt 不能为空' });
    if (!AGNES_API_KEY) return sendJSON(res, 200, { error: '未配置 AGNES_API_KEY', mode: 'error', ts: Date.now() });
    try {
      const videoId = await createAgnesVideo(prompt, {
        width: b.width ? parseInt(b.width, 10) : undefined,
        height: b.height ? parseInt(b.height, 10) : undefined,
        frames: b.frames ? parseInt(b.frames, 10) : undefined,
        fps: b.fps ? parseInt(b.fps, 10) : undefined,
      });
      return sendJSON(res, 200, { videoId, status: 'queued', mode: 'video', ts: Date.now() });
    } catch (e) {
      const detail = (e && e.message) ? e.message : String(e);
      return sendJSON(res, 200, { error: '视频创建失败：' + detail, mode: 'error', ts: Date.now() });
    }
  }

  // 视频轮询：GET /api/video?videoId=xxx → {status,progress,url,mode:'video'}
  if (pathname === '/api/video' && method === 'GET') {
    const u = new URL(req.url, 'http://localhost');
    const videoId = u.searchParams.get('videoId');
    if (!videoId) return sendJSON(res, 400, { error: 'videoId required' });
    try {
      const st = await pollAgnesVideo(videoId);
      return sendJSON(res, 200, {
        status: st.status, progress: st.progress || 0, url: st.url || null,
        mode: 'video', ts: Date.now(),
      });
    } catch (e) {
      const detail = (e && e.message) ? e.message : String(e);
      return sendJSON(res, 200, { error: '视频查询失败：' + detail, mode: 'error', ts: Date.now() });
    }
  }

  return sendJSON(res, 404, { error: '接口不存在' });
}

// 所有业务集合（写入时镜像到 CloudBase 文档库 wb_mirror，重启自动恢复）
const BUSINESS_COLS = ['users', 'projects', 'policies', 'links', 'ip', 'tracking', 'sources', 'reports', 'reportProjects', 'reportInstances'];

const server = http.createServer((req, res) => {
  const parsed = new URL(req.url, 'http://localhost');
  const pathname = parsed.pathname;
  const method = req.method.toUpperCase();
  if (pathname.startsWith('/api/')) {
    handleApi(req, res, pathname, method).catch(e => {
      if (res.headersSent) { console.error('[workbench] 响应已发送后出错:', e && e.message); return; }
      sendJSON(res, 500, { error: e.message });
    });
  } else {
    serveStatic(req, res, pathname);
  }
});

(async function boot() {
  // 1. 尝试启用 CloudBase 文档库镜像（有 TCB 凭证才生效，本地自动跳过）
  await store.initCloud();
  // 2. 云端有数据 → 覆盖本地 JSON（容器重建后数据不丢）
  await store.restoreFromCloud(BUSINESS_COLS);
  // 2.5 模板文件本体从镜像记录恢复回本地文件目录（容器重建后模板不丢）
  rptRestoreTemplateFilesFromStore();
  // 3. 本地数据播种/迁移（种子数据 / 首次部署的真实数据 → 推送到云端镜像）
  seedIfEmpty();
  ensureAdminAccount(); // 管理员账号始终提权（不 disabled / 不 pending）
  await store.migrateLocalToCloud(BUSINESS_COLS);
  // 4. 启动
  server.listen(PORT, () => console.log('[workbench] server on http://127.0.0.1:' + PORT));
})();
