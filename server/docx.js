// 零依赖 docx 处理：解压（zip）→ 解析结构/占位符 → 占位符替换 → 重打包（zip）
// docx = OOXML zip 包。zip 解/压用系统 tar（Windows: System32\bsdtar；Linux: bsdtar/libarchive）。
// 占位符约定：{{字段名}}。Word 可能把占位符拆进多个 run(w:t)，替换前先合并段落文本，
// 替换后写回首个 w:t（保留其属性），其余 w:t 清空 —— 只动文本节点，样式/字体/表格 100% 保留。
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

function tarBin() {
  if (process.env.TAR_EXE) return process.env.TAR_EXE;
  if (process.platform === 'win32') return (process.env.SystemRoot || 'C:\\Windows') + '\\System32\\tar.exe';
  return 'bsdtar'; // 云端 alpine 需 apk add libarchive-tools
}

function runTar(args, cwd) {
  return new Promise((resolve, reject) => {
    execFile(tarBin(), args, { cwd, timeout: 30000, maxBuffer: 64 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) reject(new Error('tar ' + (stderr || err.message || '').toString().trim().slice(0, 200)));
        else resolve(stdout);
      });
  });
}

// 安全删除（清理临时目录失败不致命，仅残留垃圾）
function rmrf(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
}

// 解压 docx 到临时目录
async function extract(docxPath, dir) {
  if (!fs.existsSync(docxPath)) throw new Error('模板文件不存在');
  fs.mkdirSync(dir, { recursive: true });
  await runTar(['-xf', docxPath, '-C', dir], null);
  return dir;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(d) {
  const year = Math.max(1980, d.getFullYear());
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

function walkFiles(dir, rel) {
  const base = path.join(dir, rel || '');
  const out = [];
  for (const name of fs.readdirSync(base)) {
    if (!name || name === '.' || name === '..') continue;
    const r = rel ? rel + '/' + name : name;
    const p = path.join(base, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) out.push(...walkFiles(dir, r));
    else if (st.isFile()) out.push(r.replace(/\\/g, '/'));
  }
  return out;
}

function orderedZipFiles(dir) {
  const files = walkFiles(dir, '');
  const rank = (name) => {
    if (name === '[Content_Types].xml') return '0';
    if (name === '_rels/.rels') return '1';
    if (name.startsWith('docProps/')) return '2' + name;
    if (name === 'word/document.xml') return '3';
    if (name.startsWith('word/')) return '4' + name;
    return '9' + name;
  };
  return files.sort((a, b) => rank(a).localeCompare(rank(b)));
}

function writeUInt16(v) {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(v);
  return b;
}

function writeUInt32(v) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(v >>> 0);
  return b;
}

// 重打包目录为 zip（docx）。使用无压缩 ZIP，避免系统 tar 生成的 zip 在部分 WPS/Word 环境中被当作损坏文件。
async function pack(dir, outPath) {
  const files = orderedZipFiles(dir);
  if (!files.length) throw new Error('docx 临时目录为空，无法打包');
  const chunks = [];
  const central = [];
  let offset = 0;
  const now = dosDateTime(new Date());
  for (const rel of files) {
    const nameBuf = Buffer.from(rel, 'utf8');
    const data = fs.readFileSync(path.join(dir, ...rel.split('/')));
    const crc = crc32(data);
    const local = Buffer.concat([
      writeUInt32(0x04034b50),
      writeUInt16(20),
      writeUInt16(0x0800),
      writeUInt16(0),
      writeUInt16(now.time),
      writeUInt16(now.date),
      writeUInt32(crc),
      writeUInt32(data.length),
      writeUInt32(data.length),
      writeUInt16(nameBuf.length),
      writeUInt16(0),
      nameBuf,
    ]);
    chunks.push(local, data);
    central.push(Buffer.concat([
      writeUInt32(0x02014b50),
      writeUInt16(20),
      writeUInt16(20),
      writeUInt16(0x0800),
      writeUInt16(0),
      writeUInt16(now.time),
      writeUInt16(now.date),
      writeUInt32(crc),
      writeUInt32(data.length),
      writeUInt32(data.length),
      writeUInt16(nameBuf.length),
      writeUInt16(0),
      writeUInt16(0),
      writeUInt16(0),
      writeUInt16(0),
      writeUInt32(0),
      writeUInt32(offset),
      nameBuf,
    ]));
    offset += local.length + data.length;
  }
  const centralStart = offset;
  const centralBuf = Buffer.concat(central);
  const end = Buffer.concat([
    writeUInt32(0x06054b50),
    writeUInt16(0),
    writeUInt16(0),
    writeUInt16(files.length),
    writeUInt16(files.length),
    writeUInt32(centralBuf.length),
    writeUInt32(centralStart),
    writeUInt16(0),
  ]);
  fs.writeFileSync(outPath, Buffer.concat([...chunks, centralBuf, end]));
}

const XML_ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
function escXml(s) { return String(s).replace(/[&<>"']/g, c => XML_ESC[c]); }

function textContentOf(t) {
  const m = t.match(/^<w:t[^>]*>([\s\S]*?)<\/w:t>$/);
  if (!m) return '';
  return m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}

// 段落/表格块级文本（去标签、还原实体）
function textOf(block) {
  return block.replace(/<w:tab\/>/g, ' ')
    .replace(/<w:br\/>/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}

const PLACEHOLDER_RE = /\{\{([^{}]+)\}\}/g;

// 提取占位符（去重保序 + 计数）
function extractPlaceholders(xml) {
  const map = new Map();
  let m;
  PLACEHOLDER_RE.lastIndex = 0;
  while ((m = PLACEHOLDER_RE.exec(xml))) {
    const key = m[1].trim();
    map.set(key, (map.get(key) || 0) + 1);
  }
  return [...map].map(([key, count]) => ({ key, label: key, count }));
}

// 解析文档结构树 + 板块分组：返回 { nodes, sections }
// nodes: 顶层段落/表格（含 ref，给结构预览/调试用）
// sections: 按 h 级别自动分板块（首页 = 第一个 h 之前；之后每个 h 起新板块）
//           首页自动识别首张表格的「标签 | 值」字段；其他板块的 anchor = 板块标题后第一个正文段落
function parseStructure(xml) {
  const body = xml.indexOf('<w:body>') >= 0 ? xml.slice(xml.indexOf('<w:body>')) : xml;
  const blockRe = /<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>|<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  const nodes = [];
  const raw = []; // 同时保留原始节点信息用于 buildSections
  let m, bi = 0;
  while ((m = blockRe.exec(body))) {
    const block = m[0];
    const text = textOf(block).trim();
    if (block.indexOf('<w:tbl') === 0) {
      const rows = [];
      const trRe = /<w:tr\b[^>]*>[\s\S]*?<\/w:tr>/g;
      let tr, ri = 0;
      while ((tr = trRe.exec(block))) {
        const cells = [];
        const tcRe = /<w:tc\b[^>]*>[\s\S]*?<\/w:tc>/g;
        let tc, ci = 0;
        while ((tc = tcRe.exec(tr[0]))) {
          cells.push({ ref: 't' + bi + 'c' + ri + '-' + ci, text: textOf(tc[0]).trim().slice(0, 140) });
          ci++;
        }
        rows.push(cells);
        ri++;
      }
      const tableText = rows.map(r => r.map(c => c.text).join(' / ')).join(' ').slice(0, 220);
      nodes.push({ type: 'tbl', ref: 't' + bi, text: tableText, rows });
      raw.push({ kind: 'tbl', ref: 't' + bi, text: tableText, rows });
    } else {
      if (!text) { bi++; continue; }
      const fields = [];
      let f;
      PLACEHOLDER_RE.lastIndex = 0;
      while ((f = PLACEHOLDER_RE.exec(text))) fields.push(f[1].trim());
      const ps = block.match(/<w:pStyle w:val="([^"]+)"/);
      const lvl = block.match(/<w:outlineLvl w:val="(\d+)"/);
      let type = 'p', level = 0, heading = false;
      if (ps) {
        const v = ps[1];
        const n = /^heading\s*(\d+)$/i.exec(v) || /^(\d+)$/.exec(v);
        if (n) { type = 'h'; level = parseInt(n[1], 10); heading = true; }
      } else if (lvl) { type = 'h'; level = parseInt(lvl[1], 10) + 1; heading = true; }
      const node = { type, level, ref: 'p' + bi, text: text.slice(0, 200), fields };
      nodes.push(node);
      raw.push({ kind: 'p', ref: 'p' + bi, text: text.slice(0, 300), heading, level });
    }
    bi++;
  }
  const sections = buildSections(raw);
  return { nodes, sections };
}

// 按 heading 自动分板块：第一个 heading = 封面文档标题（归首页），
// 后续 heading = 章节板块分隔。首页识别首张表的「标签 | 值」字段。
function buildSections(raw) {
  const out = [];
  let cur = newSection('home', '首页信息');
  let sawFirstHeading = false;
  for (const n of raw) {
    if (n.heading) {
      if (!sawFirstHeading) { sawFirstHeading = true; cur.blocks.push(n.ref); cur.preview = n.text.slice(0, 80); continue; }
      if (cur.blocks.length) out.push(cur);
      cur = newSection('section', n.text);
      cur.blocks.push(n.ref);
      cur.titleRef = n.ref;
      continue;
    }
    cur.blocks.push(n.ref);
    if (n.kind === 'tbl') {
      if (cur.kind === 'home' && !cur.tableCount) {
        cur.tableCount = (cur.tableCount || 0) + 1;
        for (const row of n.rows || []) {
          if (row.length >= 2 && row[0].text && row[1].text && row[1].ref) {
            const label = row[0].text.trim().slice(0, 20);
            cur.fields.push({ label, ref: row[1].ref, hint: row[1].text.slice(0, 30) });
          } else if (row.length >= 4) {
            for (let i = 0; i + 1 < row.length; i += 2) {
              if (row[i].text && row[i + 1].text && row[i + 1].ref) {
                cur.fields.push({ label: row[i].text.trim().slice(0, 20), ref: row[i + 1].ref, hint: row[i + 1].text.slice(0, 30) });
              }
            }
          }
        }
      }
    } else {
      if (cur.kind === 'home') cur.preview = n.text.slice(0, 80);
      else if (!cur.anchor) cur.anchor = n.ref;
    }
  }
  if (cur.blocks.length || cur.kind === 'home') out.push(cur);
  for (const s of out) {
    if (s.kind === 'home') continue;
    const a = raw.find(n => n.ref === s.anchor);
    s.preview = a ? a.text.slice(0, 100) : '';
  }
  for (let i = 0; i < out.length; i++) {
    const s = out[i];
    if (s.kind !== 'section' || s.anchor) continue;
    const idx = raw.findIndex(n => n.ref === s.titleRef);
    if (idx >= 0) {
      for (let j = idx + 1; j < raw.length; j++) {
        if (raw[j].kind === 'p' && !raw[j].heading) { s.anchor = raw[j].ref; break; }
      }
    }
  }
  return out;
}

function newSection(kind, title) {
  return { kind, title: title || ' ', anchor: null, blocks: [], preview: '', fields: [] };
}

// 提取锚点字段（structure + anchors → 供表单/AI 用）：[{ field, ref, label, kind:'line'|'para'|'cell' }]
function extractAnchors(structure, anchors) {
  const map = new Map(); // ref -> field
  (anchors || []).forEach(a => { if (a && a.field && a.ref) map.set(a.ref, a.field); });
  const out = [];
  for (const n of structure || []) {
    if (n.type === 'tbl') {
      (n.rows || []).forEach((row, ri) => row.forEach((cell, ci) => {
        const f = map.get(cell.ref);
        if (f) out.push({ field: f, ref: cell.ref, label: f, kind: 'cell', hint: cell.text.slice(0, 30) });
      }));
    } else {
      const f = map.get(n.ref);
      if (f) out.push({ field: f, ref: n.ref, label: f, kind: 'para', hint: n.text.slice(0, 30) });
    }
  }
  return out;
}

// 把值写入文本节点片段：保留首个 w:t 的属性；\n → <w:br/> 分段；其余 w:t 清空
function buildTextFrag(firstTag, merged) {
  const attrs = firstTag ? firstTag[1] : ' xml:space="preserve"';
  const segs = String(merged).split('\n');
  let frag = '<w:t' + attrs + '>' + escXml(segs[0]) + '</w:t>';
  for (let i = 1; i < segs.length; i++) frag += '<w:br/><w:t' + attrs + '>' + escXml(segs[i]) + '</w:t>';
  return frag;
}

// ---------- 文章内容（多段正文）按独立段落写入，保留模板段落格式 ----------
// 问题：AI 生成正文用 <w:br/> 硬换行会挤在同一个 <w:p> 里，段间距/首行缩进等段落格式全部丢失。
// 方案：按 \n 拆段 → 每段生成独立 <w:p>，复制模板原段的 <w:pPr> 与首个 run 的 <w:rPr>（字体/字号/缩进/行距 100% 继承模板）。
function splitArticleLines(text) {
  return String(text == null ? '' : text).replace(/\r\n/g, '\n').split('\n');
}
// 提取段落骨架（pPr + 正文字体 rPr），供克隆段落使用。
// 如果占位符是从网页复制到 WPS 的，首个 run 可能带 Segoe UI/底纹/灰色；
// 文章正文优先继承段落默认 rPr，避免把占位符临时样式带进成稿。
function paraSkeleton(block) {
  const pPr = (block.match(/<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>/) || ['', ''])[0];
  const pDefaultRPr = (pPr.match(/<w:rPr\b[^>]*>[\s\S]*?<\/w:rPr>/) || ['', ''])[0];
  const r = block.match(/<w:r\b[^>]*>[\s\S]*?<\/w:r>/);
  let rPr = pDefaultRPr || '', rAttrs = '';
  if (r) {
    if (!rPr) {
      const rPrM = r[0].match(/<w:rPr\b[^>]*>[\s\S]*?<\/w:rPr>/);
      if (rPrM) rPr = rPrM[0];
    }
    const rTag = r[0].match(/^<w:r([^>]*)>/);
    if (rTag) rAttrs = rTag[1];
  }
  rPr = rPr.replace(/<w:shd\b[^>]*\/>/g, '').replace(/<w:color w:val="8B94A7"\/>/g, '<w:color w:val="auto"/>');
  const cleanPPr = pPr
    .replace(/<w:jc\b[^>]*\/>/g, '')
    .replace(/<w:ind\b[^>]*\/>/g, '');
  return { pPr: cleanPPr, rPr, rAttrs };
}
function boldRunPr(rPr) {
  let next = String(rPr || '');
  if (next.indexOf('<w:rPr') < 0) next = '<w:rPr></w:rPr>';
  next = next
    .replace(/<w:b\b[^>]*\/>/g, '')
    .replace(/<w:b\b[^>]*><\/w:b>/g, '')
    .replace(/<w:bCs\b[^>]*\/>/g, '')
    .replace(/<w:bCs\b[^>]*><\/w:bCs>/g, '');
  return next.replace(/<w:rPr\b([^>]*)>/, '<w:rPr$1><w:b/><w:bCs/>');
}
function isArticleHeadingLine(line) {
  const t = String(line || '').replace(/\s+/g, '').trim();
  if (!t) return false;
  if (/^[一二三四五六七八九十]+[、.．]/.test(t)) return true;
  if (/^[（(][一二三四五六七八九十0-9]+[）)]/.test(t)) return true;
  if (/^(核心技术|创新点|背景技术|技术领域|项目背景|组织实施方式|项目计划进度|研发经费预算安排|审核意见)[:：]?$/.test(t)) return true;
  return false;
}
// 按行生成独立段落（复制骨架格式）；标题行自动加粗，正文保留模板字体。
function buildArticleBlocks(skeleton, lines) {
  return lines.map(line => {
    const rPr = isArticleHeadingLine(line) ? boldRunPr(skeleton.rPr) : skeleton.rPr;
    const body = line
      ? '<w:r' + skeleton.rAttrs + '>' + rPr + '<w:t xml:space="preserve">' + escXml(line) + '</w:t></w:r>'
      : '';
    return '<w:p>' + skeleton.pPr + body + '</w:p>';
  }).join('');
}
// 文章模式替换：正文全部按段落骨架重建，避免第一段保留占位符 run 的临时样式。
function articleReplace(block, val) {
  const lines = splitArticleLines(val);
  const ts = block.match(/<w:t\b[^>]*>[\s\S]*?<\/w:t>|<w:t\b[^>]*\/>/g);
  if (!ts || !ts.length) return block;
  return buildArticleBlocks(paraSkeleton(block), lines);
}

// 在 block 内：把所有 w:t 文本替换为 frag（首个 w:t 保留属性写新内容，其余 w:t 清空）
function replaceAllText(block, frag) {
  const ts = block.match(/<w:t\b[^>]*>[\s\S]*?<\/w:t>|<w:t\b[^>]*\/>/g);
  if (!ts || !ts.length) return block;
  let nb = block;
  for (let i = ts.length - 1; i >= 0; i--) {
    const idx = nb.lastIndexOf(ts[i]);
    if (idx < 0) continue;
    nb = nb.slice(0, idx) + (i === 0 ? frag : '<w:t xml:space="preserve"></w:t>') + nb.slice(idx + ts[i].length);
  }
  return nb;
}

// 段落整段替换（文章模式：多段内容 → 独立段落，复制模板段落 pPr/rPr 格式）
function replacePara(block, val) {
  return articleReplace(block, val);
}

function withoutCellBorders(cell) {
  let nb = cell.replace(/<w:tcBorders>[\s\S]*?<\/w:tcBorders>/g, '');
  const borders = '<w:tcBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tcBorders>';
  if (nb.indexOf('<w:tcPr') >= 0) return nb.replace(/<w:tcPr\b[^>]*>/, m => m + borders);
  return nb.replace(/<w:tc\b[^>]*>/, m => m + '<w:tcPr>' + borders + '</w:tcPr>');
}

// 表格单元格整格替换：新内容写进单元格内首个 w:p 的首个 w:t，其余段落文本清空（保留行高结构）
function replaceCell(cell, val) {
  if (typeof val === 'string' && val.indexOf('__DOCX_ARTICLE_CELL__\n') === 0) {
    return withoutCellBorders(replaceCell(cell, val.slice('__DOCX_ARTICLE_CELL__\n'.length)));
  }
  if (val === '__DOCX_HIDE_CELL__' || val === '__DOCX_HIDE_CELL_ONLY__') return hideCell(cell);
  const ps = cell.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g);
  if (!ps || !ps.length) return cell;
  let nb = cell;
  for (let i = ps.length - 1; i >= 0; i--) {
    const ts = ps[i].match(/<w:t\b[^>]*>[\s\S]*?<\/w:t>|<w:t\b[^>]*\/>/g);
    if (!ts || !ts.length) continue;
    // 首段：文章模式（多段内容 → 独立段落，复制首段格式）；其余段落清空文本
    const replaced = i === 0 ? articleReplace(ps[i], val) : replaceAllText(ps[i], '<w:t xml:space="preserve"></w:t>');
    const idx = nb.lastIndexOf(ps[i]);
    if (idx >= 0) nb = nb.slice(0, idx) + replaced + nb.slice(idx + ps[i].length);
  }
  return nb;
}

function hideCell(cell) {
  const nb = withoutCellBorders(replaceCell(cell.replace(/__DOCX_HIDE_CELL(?:_ONLY)?__/g, ''), ''));
  return nb.replace(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g, '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="1" w:lineRule="exact"/></w:pPr></w:p>');
}

function spanCell(cell, span) {
  if (!span || span < 2) return cell;
  let nb = cell.replace(/<w:gridSpan\b[^>]*\/>/g, '');
  if (nb.indexOf('<w:tcPr') >= 0) {
    return nb.replace(/<w:tcPr\b[^>]*>/, m => m + '<w:gridSpan w:val="' + span + '"/>');
  }
  return nb.replace(/<w:tc\b[^>]*>/, m => m + '<w:tcPr><w:gridSpan w:val="' + span + '"/></w:tcPr>');
}

function articleParagraphs(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  return lines.map(line => {
    const body = line ? '<w:r><w:t xml:space="preserve">' + escXml(line) + '</w:t></w:r>' : '';
    return '<w:p>' + body + '</w:p>';
  }).join('');
}

// 段落内 {{}} 占位符替换（无占位符/无变化则原样返回）
function replaceParaPlaceholders(block, values) {
  const ts = block.match(/<w:t\b[^>]*>[\s\S]*?<\/w:t>|<w:t\b[^>]*\/>/g);
  if (!ts) return block;
  const full = ts.map(textContentOf).join('');
  if (full.indexOf('{{') < 0) return block;
  let changed = false;
  const merged = full.replace(PLACEHOLDER_RE, (raw, key) => {
    const v = values[key.trim()];
    if (v === undefined || v === null) return raw;
    changed = true;
    return String(v);
  });
  if (!changed) return block;
  return replaceAllText(block, buildTextFrag(ts[0].match(/^<w:t([^>]*)>/), merged));
}

// 单元格内每个段落的 {{}} 替换（未锚点的单元格也兼容占位符模板）。
// 正文占位符要走文章模式，否则多段正文会被普通文本替换挤在单元格里。
function replaceCellPlaceholders(cell, values) {
  const bodyKey = values && values.__bodyPlaceholder;
  if (bodyKey && textOf(cell).replace(/\s+/g, '').indexOf('{{' + bodyKey + '}}') >= 0) {
    const bodyVal = values[bodyKey];
    return cell.replace(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/, p => articleReplace(p, bodyVal == null ? '' : bodyVal))
      .replace(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g, p => textOf(p).replace(/\s+/g, '').indexOf('{{' + bodyKey + '}}') >= 0 ? articleReplace(p, bodyVal == null ? '' : bodyVal) : p);
  }
  return cell.replace(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g, p => replaceParaPlaceholders(p, values));
}

function stripEmptyCellBorders(cell) {
  const text = textOf(cell).replace(/\s+/g, '').trim();
  return text ? cell : withoutCellBorders(cell);
}

function pageBreakPara() {
  return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
}

// 锚点定位替换（walk 驱动，与 parseStructure 的 ref 序号严格一致）：
//   段落锚点 → 整段替换；单元格锚点 → 整格替换；未锚点的段落/单元格仍做 {{}} 占位符替换（两套机制共存）
function fill(xml, values, anchors) {
  const byRef = new Map();
  (anchors || []).forEach(a => { if (a && a.field && a.ref) byRef.set(a.ref, a.field); });
  const bodyIdx = xml.indexOf('<w:body>');
  const prefix = xml.slice(0, bodyIdx);
  const body = xml.slice(bodyIdx);
  const blockRe = /<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>|<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  const out = [];
  let last = 0, bi = 0, m;
  const flush = (end) => { out.push(body.slice(last, end)); last = end; };
  while ((m = blockRe.exec(body))) {
    flush(m.index);
    let block = m[0];
    const isTbl = block.indexOf('<w:tbl') === 0;
    if (isTbl) {
      const tableRef = 't' + bi;
      const bodyKey = values && values.__bodyPlaceholder;
      const bodyNeedle = bodyKey ? '{{' + bodyKey + '}}' : '';
      const compactBlockText = bodyKey ? textOf(block).replace(/\s+/g, '') : '';
      const hasBodyPlaceholder = !!(bodyKey && (block.indexOf(bodyNeedle) >= 0 || compactBlockText.indexOf(bodyNeedle) >= 0));
      if (hasBodyPlaceholder) {
        out.push(pageBreakPara());
      } else if ((values || {}).__pageBreakBeforeTableRef === tableRef) {
        const recent = out.join('').slice(-1200);
        if (recent.indexOf('w:type="page"') < 0) out.push(pageBreakPara());
      }

      const trRe = /<w:tr\b[^>]*>[\s\S]*?<\/w:tr>/g;
      let tr, ri = 0, nbTbl = '';
      let prevEnd = 0;
      while ((tr = trRe.exec(block))) {
        const rowPrefix = 't' + bi + 'c' + ri + '-';
        const rowAnchors = (anchors || []).filter(a => a && a.ref && a.ref.startsWith(rowPrefix));
        const trDeleted = rowAnchors.some(a => values[a.field] === '__DOCX_DELETE_ROW__');
        if (trDeleted) {
          nbTbl += block.slice(prevEnd, tr.index);
          prevEnd = tr.index + tr[0].length;
          ri++;
          continue;
        }
        const trHidden = rowAnchors.some(a => values[a.field] === '__DOCX_HIDE_CELL__');
        const dropRefs = new Set(rowAnchors.filter(a => values[a.field] === '__DOCX_DROP_CELL__').map(a => a.ref));
        const tcRe = /<w:tc\b[^>]*>[\s\S]*?<\/w:tc>/g;
        let tc, ci = 0, nbTr = '';
        let prevEnd2 = 0;
        const cellCount = (tr[0].match(/<w:tc\b[^>]*>[\s\S]*?<\/w:tc>/g) || []).length;
        let spanApplied = false;
        while ((tc = tcRe.exec(tr[0]))) {
          nbTr += tr[0].slice(prevEnd2, tc.index);
          const ref = 't' + bi + 'c' + ri + '-' + ci;
          if (dropRefs.has(ref)) {
            prevEnd2 = tc.index + tc[0].length;
            ci++;
            continue;
          }
          const f = byRef.get(ref);
          const v = f != null ? values[f] : undefined;
          let cellXml = (v !== undefined && v !== null) ? replaceCell(tc[0], v) : replaceCellPlaceholders(tc[0], values);
          if ((values || {}).__stripEmptyCellBorders === '1' && v === undefined) cellXml = stripEmptyCellBorders(cellXml);
          if (dropRefs.size && !spanApplied) {
            cellXml = spanCell(cellXml, cellCount);
            spanApplied = true;
          }
          nbTr += cellXml;
          prevEnd2 = tc.index + tc[0].length;
          ci++;
        }
        nbTr += tr[0].slice(prevEnd2);
        if (trHidden) {
          nbTr = nbTr.replace(/<w:trPr\b[^>]*>[\s\S]*?<\/w:trPr>/, '');
          nbTr = nbTr.replace(/<w:tr\b[^>]*>/, m => m + '<w:trPr><w:trHeight w:val="1" w:hRule="exact"/></w:trPr>');
        }
        nbTbl += block.slice(prevEnd, tr.index) + nbTr;
        prevEnd = tr.index + tr[0].length;
        ri++;
      }
      block = nbTbl + block.slice(prevEnd);
    } else {
      const f = byRef.get('p' + bi);
      const v = f != null ? values[f] : undefined;
      if (v !== undefined && v !== null) block = replacePara(block, v);
      else block = replaceParaPlaceholders(block, values);
    }
    out.push(block);
    last = m.index + m[0].length;
    bi++;
  }
  out.push(body.slice(last));
  return prefix + out.join('');
}

module.exports = { extract, pack, escXml, extractPlaceholders, parseStructure, extractAnchors, fill, textOf, buildSections };
