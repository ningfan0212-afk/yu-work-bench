// 存储：本地 JSON 文件集合（示例数据层，沿用 amazon-workbench 的 store 形态）
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.DATA_DIR || path.resolve(__dirname, 'data');

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}
function fileOf(col) { return path.join(DATA_DIR, col + '.json'); }

function read(col) {
  ensureDir();
  try { return JSON.parse(fs.readFileSync(fileOf(col), 'utf8')); }
  catch (e) { return []; }
}
function write(col, arr) {
  ensureDir();
  fs.writeFileSync(fileOf(col), JSON.stringify(arr, null, 2), 'utf8');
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
module.exports = { read, write, query, getById, insert, update, remove, upsertWhere, ensureDir };
