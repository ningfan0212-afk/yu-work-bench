// 小鱼崽工作台 —— 后端（零依赖 Node http）
// 职责：托管前端静态资源（不含 .env / server 源码）、账号令牌鉴权、六大模块数据 CRUD。
// 架构沿用 amazon-workbench：ROOT 静态托管 + /api 路由 + Bearer token；数据层为本地 JSON 文件。
const http = require('http');
const fs = require('fs');
const path = require('path');
const { hashPassword, verifyPassword, signToken, verifyToken } = require('./auth');
const store = require('./store');
const crawler = require('./crawler');

const ROOT = path.resolve(__dirname, '..'); // 平台根目录（含 index.html / css / js）
const SECRET = process.env.SESSION_SECRET || 'dev-secret-change-me';
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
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
      passHash: hashPassword(ADMIN_PASSWORD), displayName: '少东家', role: 'admin',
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
  if (!store.read('docs').length) {
    const now = Date.now();
    const sample = [
      { name: '2026 高企认定申报书模板.docx', type: 'doc', size: 245760, owner: '少东家', note: '含研发项目、知识产权、成果转化三大章节', updatedAt: now - 86400000 * 3 },
      { name: '研发费用辅助账模板.xlsx', type: 'sheet', size: 102400, owner: '小李', note: '按项目+科目归集，对接专项审计', updatedAt: now - 86400000 },
      { name: '专利交底书撰写规范.pdf', type: 'pdf', size: 512000, owner: '小王', note: '发明/实用新型通用模板', updatedAt: now - 86400000 * 5 },
    ];
    sample.forEach(d => store.insert('docs', d));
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
      { title: '南山区关于延长第三批应用场景揭榜支持行动申报截止时间的通知', category: 'fund', dept: '深圳市南山区科技创新局', region: 'nanshan', sourceUrl: 'https://mp.weixin.qq.com', due: '2026-08-15T18:00:00', desc: '原截止 7/31，延长至 8/15 18:00，登录"Ai南山"平台提交材料。', subscribed: false, remindDays: 3 },
      { title: '2026 年深圳市龙岗区场景应用揭榜项目扶持申报指南', category: 'fund', dept: '深圳市龙岗区科技创新局', region: 'longgang', sourceUrl: 'https://mp.weixin.qq.com', due: '2026-09-04T18:00:00', desc: '场景应用揭榜扶持，线上申报通道开放中。', subscribed: false, remindDays: 3 },
      { title: '宝安区软件产品测试奖励项目申报时间延期通知', category: 'fund', dept: '深圳市宝安区工业和信息化局', region: 'baoan', sourceUrl: 'https://mp.weixin.qq.com', due: '2026-08-05T18:00:00', desc: '软件产品测试奖励，延期至 8/5 18:00，临近截止。', subscribed: false, remindDays: 3 },
      { title: '市工业和信息化局关于开展 2026 年深圳市企业技术中心认定工作的通知', category: 'honor', dept: '深圳市工业和信息化局', region: 'futian', sourceUrl: 'https://mp.weixin.qq.com', due: '2026-08-20T18:00:00', desc: '市级企业技术中心认定，需提交专项材料与审计报告。', subscribed: false, remindDays: 3 },
      { title: '工业和信息化部办公厅关于开展 2026 年科技型企业孵化器申报工作的通知', category: 'honor', dept: '工业和信息化部', region: 'other', sourceUrl: 'https://mp.weixin.qq.com', due: '2026-08-30T16:00:00', desc: '国家级科技型企业孵化器认定申报。', subscribed: false, remindDays: 3 },
      { title: '深圳市交通运输局城市工程运输车辆盲区风险防控技术"揭榜挂帅"需求榜单', category: 'other', dept: '深圳市交通运输局', region: 'futian', sourceUrl: 'https://mp.weixin.qq.com', due: '2026-08-21T18:00:00', desc: '揭榜挂帅需求榜单，征集技术解决方案。', subscribed: false, remindDays: 3 },
      { title: '深圳市发展和改革委员会 2026 年第一批战略性新兴产业专项资金项目申报指南', category: 'fund', dept: '深圳市发展和改革委员会', region: 'futian', sourceUrl: 'https://mp.weixin.qq.com', due: '2026-08-31T18:00:00', desc: '半导体与集成电路、生物医药、高端医疗器械等领域。', subscribed: false, remindDays: 3 },
      { title: '深圳市商务局关于延长 2026 年会展业发展扶持计划受理时间的通知', category: 'fund', dept: '深圳市商务局', region: 'futian', sourceUrl: 'https://mp.weixin.qq.com', due: '2026-08-04T18:00:00', desc: '会展业发展扶持（市外国内参展支持），今日截止。', subscribed: false, remindDays: 3 },
      { title: '深圳市民政局 2026 年度"雏鹰展翅计划"项目通告', category: 'fund', dept: '深圳市民政局', region: 'futian', sourceUrl: 'https://mp.weixin.qq.com', due: '2026-10-31T18:00:00', desc: '雏鹰展翅计划，周期较长可提前储备。', subscribed: false, remindDays: 3 },
      { title: '【示例·已逾期】某区 2026 年第二季度研发投入补贴申报', category: 'fund', dept: '示例部门', region: 'longhua', sourceUrl: '', due: '2026-08-01T18:00:00', desc: '此条用于演示逾期置灰效果，可删除。', subscribed: false, remindDays: 3 },
    ];
    sample.forEach(p => store.insert('tracking', p));
  }
  if (!store.read('sources').length) {
    const sample = [
      { name: '深圳市政府通知公告', url: 'https://www.sz.gov.cn/cn/xxgk/zfxxgj/tzgg/', type: 'gov', region: 'other', enabled: true, lastSync: 0, count: 0 },
      { name: '深圳市商务局', url: 'https://commerce.sz.gov.cn/', type: 'gov', region: 'futian', enabled: true, lastSync: 0, count: 0 },
      { name: '深圳市科技创新局', url: 'https://kjj.sz.gov.cn/', type: 'gov', region: 'futian', enabled: true, lastSync: 0, count: 0 },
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
  return user || null;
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

// ---------- AI 助理（规则示例，预留真实 LLM 接口） ----------
function aiReply(message) {
  const m = (message || '').toLowerCase();
  if (m.includes('你好') || m.includes('hi') || m.includes('hello')) return '你好，我是你的 AI 助理。可以帮你查项目、整理政策、起草文档。';
  if (m.includes('项目')) return '你可以在「项目进度」看板查看当前任务；需要我帮你新建或催办某个任务吗？';
  if (m.includes('政策')) return '「每日新闻」已按日期整理最新平台政策，建议重点看标题合规与 FBA 费用变动。';
  if (m.includes('广告') || m.includes('acos')) return '广告优化建议：先按 ACoS 分层，收割高转化词、否定无效词，再调竞价。需要我生成清单吗？';
  return '收到。当前为示例模式（规则回复），后续可接入真实大模型以获得更强的理解与生成能力。';
}

// ---------- 路由 ----------
async function handleApi(req, res, pathname, method) {
  // 健康检查
  if (pathname === '/api/health' && method === 'GET') return sendJSON(res, 200, { ok: true });

  // 登录
  if (pathname === '/api/login' && method === 'POST') {
    const b = await readBody(req);
    const user = store.query('users', { username: b.username })[0];
    if (!user || !verifyPassword(b.password || '', user.passHash))
      return sendJSON(res, 401, { error: '账号或密码错误' });
    const token = signToken({ uid: user.userId, username: user.username, role: user.role || 'user' }, SECRET);
    const { passHash, ...safe } = user;
    return sendJSON(res, 200, { token, user: safe });
  }

  // 以下均需登录
  const user = authUser(req);
  if (!user) return sendJSON(res, 401, { error: '未登录或登录已失效' });
  const uid = user.userId;

  if (pathname === '/api/me' && method === 'GET') {
    const { passHash, ...safe } = user;
    return sendJSON(res, 200, safe);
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
      ['title', 'client', 'category', 'name', 'batch', 'stage', 'owner', 'status', 'due', 'progress', 'note', 'materials'].forEach(k => { if (k in b) upd[k] = b[k]; });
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

  // 文档管理
  if (pathname === '/api/docs' && method === 'GET')
    return sendJSON(res, 200, { items: store.query('docs') });
  if (pathname === '/api/docs' && method === 'POST') {
    const b = await readBody(req);
    if (!b.name) return sendJSON(res, 400, { error: '文档名称不能为空' });
    const id = store.insert('docs', Object.assign({ owner: uid, updatedAt: Date.now() }, b));
    return sendJSON(res, 200, { item: store.getById('docs', id) });
  }
  m = pathname.match(/^\/api\/docs\/([^/]+)$/);
  if (m && (method === 'PUT' || method === 'DELETE')) {
    if (method === 'PUT') {
      const b = await readBody(req);
      const upd = {};
      ['name', 'type', 'size', 'owner', 'note', 'updatedAt'].forEach(k => { if (k in b) upd[k] = b[k]; });
      if (!upd.updatedAt) upd.updatedAt = Date.now();
      const item = store.update('docs', m[1], upd);
      return item ? sendJSON(res, 200, { item }) : sendJSON(res, 404, { error: '未找到' });
    }
    if (method === 'DELETE') {
      if (!m[1] || m[1] === 'undefined' || m[1] === 'null') return sendJSON(res, 400, { error: '删除失败：无效的记录 ID' });
      return sendJSON(res, 200, { ok: store.remove('docs', m[1]) });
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
  if (pathname === '/api/tracking' && method === 'GET')
    return sendJSON(res, 200, { items: store.query('tracking') });
  if (pathname === '/api/tracking' && method === 'POST') {
    const b = await readBody(req);
    if (!b.title) return sendJSON(res, 400, { error: '标题不能为空' });
    const id = store.insert('tracking', b);
    return sendJSON(res, 200, { item: store.getById('tracking', id) });
  }
  m = pathname.match(/^\/api\/tracking\/([^/]+)$/);
  if (m && (method === 'PUT' || method === 'DELETE')) {
    if (method === 'PUT') {
      const b = await readBody(req);
      const upd = {};
      ['title', 'category', 'dept', 'region', 'sourceUrl', 'due', 'desc', 'subscribed', 'remindDays'].forEach(k => { if (k in b) upd[k] = b[k]; });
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
      const html = await crawler.fetchText(src.url);
      const notices = crawler.parseNotices(html, src.url);
      const have = new Set(store.query('tracking').map(t => crawler.normUrl(t.sourceUrl)));
      let added = 0, skipped = 0;
      for (const n of notices) {
        const key = crawler.normUrl(n.url);
        if (have.has(key)) { skipped++; continue; }
        store.insert('tracking', {
          title: n.title, category: 'other', dept: src.name || '',
          region: src.region || 'other', sourceUrl: n.url,
          due: n.date ? n.date + 'T18:00:00' : '', desc: '',
          subscribed: false, remindDays: 3,
        });
        have.add(key); added++;
      }
      store.update('sources', m[1], { lastSync: Date.now(), count: (src.count || 0) + added });
      return sendJSON(res, 200, { added, skipped, total: notices.length });
    } catch (e) {
      return sendJSON(res, 502, { error: '同步失败：' + e.message });
    }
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

  // AI 助理
  if (pathname === '/api/ai' && method === 'POST') {
    const b = await readBody(req);
    return sendJSON(res, 200, { reply: aiReply(b.message), ts: Date.now() });
  }

  return sendJSON(res, 404, { error: '接口不存在' });
}

const server = http.createServer((req, res) => {
  const parsed = new URL(req.url, 'http://localhost');
  const pathname = parsed.pathname;
  const method = req.method.toUpperCase();
  if (pathname.startsWith('/api/')) {
    handleApi(req, res, pathname, method).catch(e => sendJSON(res, 500, { error: e.message }));
  } else {
    serveStatic(req, res, pathname);
  }
});

seedIfEmpty();
server.listen(PORT, () => console.log('[workbench] server on http://127.0.0.1:' + PORT));
