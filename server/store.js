// 存储：本地 JSON 文件集合 + CloudBase 文档库镜像（可选）
// 默认行为：本地 JSON 文件（零依赖，本地开发/沙箱可用）。
// 云端启用镜像：检测到 @cloudbase/node-sdk 且配置 TCB_ENV/TCB_SECRET_ID/TCB_SECRET_KEY 时，
//   启动时从 wb_mirror 集合恢复各集合数据到本地文件（云端优先），每次 write 后异步回写镜像。
//   这样容器重建后数据不丢（持久化在 CloudBase 文档库）。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.DATA_DIR || path.resolve(__dirname, 'data');
const MIRROR_COLLECTION = 'wb_mirror'; // 云镜像集合：{ _id: 集合名, items: [...] }

let cloudDb = null; // CloudBase 数据库句柄（未启用则为 null）

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}
function fileOf(col) { return path.join(DATA_DIR, col + '.json'); }
function readLocal(col) {
  ensureDir();
  try { return JSON.parse(fs.readFileSync(fileOf(col), 'utf8')); }
  catch (e) { return []; }
}
function writeLocal(col, arr) {
  ensureDir();
  fs.writeFileSync(fileOf(col), JSON.stringify(arr, null, 2), 'utf8');
}

// 业务同步接口（调用方不感知镜像层）
function read(col) { return readLocal(col); }
function write(col, arr) {
  writeLocal(col, arr);
  mirrorPush(col);
}
function query(col, filter) {
  const items = read(col);
  if (!filter) return items;
  return items.filter(it => Object.keys(filter).every(k => it[k] === filter[k]));
}
function getById(col, id) {
  return read(col).find(it => String(it.id) === String(id)) || null;
}
function insert(col, doc) {
  const items = read(col);
  const id = doc.id || crypto.randomUUID();
  doc.id = id;
  items.push(doc);
  write(col, items);
  return id;
}
function update(col, id, fields) {
  const items = read(col);
  const idx = items.findIndex(it => String(it.id) === String(id));
  if (idx < 0) return null;
  items[idx] = Object.assign({}, items[idx], fields, { id: items[idx].id });
  write(col, items);
  return items[idx];
}
function remove(col, id) {
  const items = read(col);
  const next = items.filter(it => String(it.id) !== String(id));
  write(col, next);
  return items.length !== next.length;
}
function upsertWhere(col, filter, doc) {
  const items = read(col);
  const idx = items.findIndex(it => Object.keys(filter).every(k => it[k] === filter[k]));
  if (idx < 0) { doc.id = doc.id || crypto.randomUUID(); items.push(doc); }
  else { items[idx] = Object.assign({}, items[idx], doc, { id: items[idx].id }); }
  write(col, items);
  return items[idx];
}

// ---------- CloudBase 镜像层（可选） ----------
async function initCloud() {
  try {
    const sdk = require('@cloudbase/node-sdk');
    const env = process.env.TCB_ENV;
    const secretId = process.env.TCB_SECRET_ID;
    const secretKey = process.env.TCB_SECRET_KEY;
    if (!env || !secretId || !secretKey) { cloudDb = null; return false; }
    const app = sdk.init({ env, secretId, secretKey });
    cloudDb = app.database();
    return true;
  } catch (e) {
    cloudDb = null; // 本地无 SDK → 纯本地模式
    return false;
  }
}

async function cloudGet(col) {
  if (!cloudDb) return null;
  try {
    const res = await cloudDb.collection(MIRROR_COLLECTION).doc(col).get();
    return res.data && res.data[0];
  } catch (e) { return null; }
}

// 启动恢复：合并策略（防数据丢失）——
// 云端为基准恢复（容器重建场景本地为空 → 结果=云端）；本地独有 id 保留（防 mirrorPush 失败窗口内
// 本地新数据被云端旧数据覆盖吞掉）；同 id 按 updatedAt 取新（无 updatedAt 默认云端）。
async function restoreFromCloud(cols) {
  if (!cloudDb) return;
  for (const col of cols) {
    const doc = await cloudGet(col);
    if (!doc || !Array.isArray(doc.items) || !doc.items.length) continue;
    const cloudItems = doc.items;
    const localItems = readLocal(col);
    const byId = new Map();
    for (const ci of cloudItems) byId.set(String(ci.id), ci);
    for (const li of localItems) {
      const key = String(li.id);
      const existing = byId.get(key);
      if (!existing) { byId.set(key, li); continue; }
      const lc = li.updatedAt || 0, ec = existing.updatedAt || 0;
      if (lc > ec) byId.set(key, li);
    }
    writeLocal(col, [...byId.values()]);
  }
}

// 首启迁移：本地有、云端无 → 推送到云端（一次性种子迁移）
async function migrateLocalToCloud(cols) {
  if (!cloudDb) return;
  for (const col of cols) {
    const doc = await cloudGet(col);
    if (doc && Array.isArray(doc.items) && doc.items.length) continue; // 云端已有
    const arr = readLocal(col);
    if (arr.length) {
      try { await cloudDb.collection(MIRROR_COLLECTION).doc(col).set({ items: arr }); }
      catch (e) { /* 忽略 */ }
    }
  }
}

// 每次 write 后异步回写镜像（fire-and-forget）
function mirrorPush(col) {
  if (!cloudDb) return;
  const arr = readLocal(col);
  cloudDb.collection(MIRROR_COLLECTION).doc(col).set({ items: arr }).catch(() => {});
}

module.exports = { read, write, query, getById, insert, update, remove, upsertWhere, ensureDir,
  initCloud, restoreFromCloud, migrateLocalToCloud, DATA_DIR };
