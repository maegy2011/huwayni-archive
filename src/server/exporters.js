'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
/* Lazy-loaded heavy deps (archiver/docx/adm-zip) to keep server RSS low during ASR jobs. */
let _archiver, _AdmZip, _docx;
const getArchiver = () => (_archiver ||= require('archiver'));
const getAdmZip = () => (_AdmZip ||= require('adm-zip'));
const getDocx = () => (_docx ||= require('docx'));
const { db, DATA_DIR, DB_PATH, now, uid, getSetting, getLecture, getTextState, getSegments, getNotes, getSeries, rebuildSearchIndex } = require('./db');
const { sha256File, sha256Text } = require('./crypto');

const EXPORTS_DIR = path.join(DATA_DIR, 'exports');
const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
const DATA_REAL = fs.realpathSync(DATA_DIR);
const MAX_ZIP_ENTRY_BYTES = 512 * 1024 * 1024;
const MAX_ZIP_TOTAL_BYTES = 4 * 1024 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 8 * 1024 * 1024;
fs.mkdirSync(EXPORTS_DIR, { recursive: true });
fs.mkdirSync(BACKUPS_DIR, { recursive: true });

/** Resolve a manifest-relative path strictly inside DATA_DIR (zip-slip guard). */
function resolveArchiveRel(rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\0')) throw new Error('unsafe archive path');
  const normalized = rel.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized) ||
      normalized.split('/').some(p => p === '..')) throw new Error('unsafe archive path');
  const abs = path.resolve(DATA_DIR, normalized);
  const relOut = path.relative(DATA_REAL, abs);
  if (relOut === '' || relOut === '..' || relOut.startsWith('..' + path.sep) || path.isAbsolute(relOut))
    throw new Error('unsafe archive path');
  return abs;
}

/** Never write through an existing symlink (including symlinked ancestor directories). */
function assertNoSymlinkEscape(abs) {
  let cur = abs;
  while (true) {
    try { if (fs.lstatSync(cur).isSymbolicLink()) throw new Error('unsafe archive path (symlink)'); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
}
function isSymlinkEntry(entry) {
  return (((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000);
}

/** Re-anchor imported DB media paths to the target DATA_DIR (archives carry source absolute paths). */
function remapImportedMediaPath(p) {
  if (!p || typeof p !== 'string') return p;
  const m = /(?:^|\/)(media|covers|exports)\/(.+)$/.exec(p.replace(/\\/g, '/'));
  if (!m) return p;
  let candidate;
  try { candidate = resolveArchiveRel(`${m[1]}/${m[2]}`); } catch { return p; }
  if (fs.existsSync(candidate) || (path.isAbsolute(p) && !p.startsWith(DATA_REAL + path.sep))) return candidate;
  return p;
}

function toSrtTime(ms) {
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000),
    s = Math.floor((ms % 60000) / 1000), x = Math.floor(ms % 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(x).padStart(3, '0')}`;
}
function toVttTime(ms) { return toSrtTime(ms).replace(',', '.'); }
function toHms(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
const toHindiDigits = (s) => String(s).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[+d]);

/** Canonical sync document: source of truth for SRT/VTT and player review. */
function buildSyncDocument(lectureId) {
  const lec = getLecture(lectureId);
  if (!lec) throw new Error('lecture not found');
  const segments = getSegments(lectureId);
  const notes = getNotes(lectureId).map(n => ({
    id: n.id, start_sec: n.start_sec, end_sec: n.end_sec,
    title: n.title, description: n.description, tags: JSON.parse(n.tags_json || '[]'), category: n.category,
  }));
  const silence_gaps = JSON.parse(lec.silence_gaps_json || '[]');
  return {
    schema: 'huwayni-archive/sync/v1',
    lecture_id: lec.id, title: lec.title, duration_sec: lec.duration_sec,
    language: 'ar', segments, chapters: notes, silence_gaps,
    generated_at: now(),
  };
}
function buildSrt(lectureId) {
  const doc = buildSyncDocument(lectureId);
  return doc.segments.map((s, i) =>
    `${i + 1}\n${toSrtTime(s.start_ms)} --> ${toSrtTime(s.end_ms)}\n${s.text}\n`).join('\n');
}
function buildVtt(lectureId) {
  const doc = buildSyncDocument(lectureId);
  return `WEBVTT\n\n` + doc.segments.map((s, i) =>
    `${i + 1}\n${toVttTime(s.start_ms)} --> ${toVttTime(s.end_ms)}\n${s.text}\n`).join('\n');
}
function writeSyncFiles(lectureId) {
  const dir = path.join(DATA_DIR, 'media', lectureId);
  fs.mkdirSync(dir, { recursive: true });
  const doc = buildSyncDocument(lectureId);
  const json = JSON.stringify(doc, null, 2);
  const srt = buildSrt(lectureId);
  fs.writeFileSync(path.join(dir, 'transcript.json'), json, 'utf8');
  fs.writeFileSync(path.join(dir, 'transcript.srt'), srt, 'utf8');
  fs.writeFileSync(path.join(dir, 'transcript.vtt'), buildVtt(lectureId), 'utf8');
  return { json, srt, doc };
}

function esc(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function htmlBodyText(approved, formatted, raw) {
  const text = approved || formatted || raw || '';
  return text.split(/\n{2,}/).map(p => `<p>${esc(p).replace(/\n/g, '<br/>')}</p>`).join('\n');
}
function buildPrintHtml(lecture, ts, notes, theme) {
  const title = lecture.title || 'مادة بدون عنوان';
  const tags = JSON.parse(lecture.tags_json || '[]');
  const accent = theme?.accent || '#4f7d5b';
  const chapters = notes.filter(n => n.title || n.description).slice(0, 60);
  const toc = chapters.length ? `<section class="toc"><h2>فهرس الملاحظات</h2><ul>${chapters.map(n =>
    `<li><span class="t">${esc(toHindiDigits(toHms(n.start_sec)))}</span> ${esc(n.title || n.description.slice(0, 60))}</li>`).join('')}</ul></section>` : '';
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"/>
<title>${esc(title)}</title>
<style>
@font-face{font-family:'NotoNaskh';src:url('file://${path.join(DATA_DIR, 'fonts', 'NotoNaskhArabic-Regular.ttf')}') format('truetype');font-weight:400}
@font-face{font-family:'NotoNaskh';src:url('file://${path.join(DATA_DIR, 'fonts', 'NotoNaskhArabic-Bold.ttf')}') format('truetype');font-weight:700}
@page{size:A4;margin:20mm 18mm 22mm;
  @bottom-center{content:"صفحة " counter(page, arabic-indic) " من " counter(pages, arabic-indic);
    font-family:'NotoNaskh',serif;font-size:10pt;color:#555}}
*{box-sizing:border-box}
body{font-family:'NotoNaskh',serif;font-size:13pt;line-height:1.9;color:#1a1a1a;margin:0}
.cover{text-align:center;padding:38mm 12mm 20mm;border-bottom:2px solid ${accent};margin-bottom:14mm}
.brand{font-size:10pt;color:${accent};letter-spacing:.04em;margin-bottom:10mm}
h1{font-size:24pt;line-height:1.4;margin:0 0 6mm;font-weight:700}
.desc{font-size:12pt;color:#444;line-height:1.8;margin:0 0 8mm}
.meta{font-size:10pt;color:#666;margin-bottom:8mm}
.seal{display:inline-block;border:1px solid ${accent};color:${accent};padding:3mm 6mm;border-radius:4px;font-size:10pt}
.toc{margin:10mm 0 14mm;padding:6mm;background:#f7f7f4;border-right:3px solid ${accent}}
.toc h2{font-size:14pt;margin:0 0 4mm;color:${accent}}
.toc ul{list-style:none;padding:0;margin:0;font-size:11pt}
.toc li{margin:2mm 0}.toc .t{color:${accent};font-variant-numeric:tabular-nums}
.body p{margin:0 0 5mm;text-align:justify;orphans:2;widows:2}
.footer-note{margin-top:16mm;padding-top:4mm;border-top:1px solid #ddd;font-size:9pt;color:#777;text-align:center}
h1,h2,h3{break-after:avoid}p{break-inside:avoid}
</style></head><body>
<header class="cover">
  <div class="brand">أرشيف الشيخ أبو إسحاق الحويني – رحمه الله — للمحاضرات والخطب · أرشيف شخصي</div>
  <h1>${esc(title)}</h1>
  ${lecture.description ? `<p class="desc">${esc(lecture.description)}</p>` : ''}
  <div class="meta">${esc(lecture.category || '')} ${tags.length ? '· ' + esc(tags.join(' · ')) : ''} · المدة ${esc(toHindiDigits(toHms(lecture.duration_sec)))}</div>
  <div class="seal">✓ النص منسّق دون تعديل الكلمات · ${esc(toHindiDigits(toHms(lecture.duration_sec)))}</div>
</header>
${toc}
<main class="body">${htmlBodyText(ts.approved_text, ts.formatted_text, ts.raw_text)}</main>
<div class="footer-note">أرشيف الشيخ أبو إسحاق الحويني – رحمه الله — للمحاضرات والخطب · أرشيف شخصي غير رسمي</div>
</body></html>`;
}

let _arabic;
function arabic() {
  if (!_arabic) {
    const reshape = require('arabic-persian-reshaper');
    const bidi = require('bidi-js')();
    _arabic = (s) => {
      const shaped = reshape.ArabicShaper.convertArabic(String(s || ''));
      return bidi.getReorderedString(shaped, bidi.getEmbeddingLevels(shaped, 'RL'));
    };
  }
  return _arabic;
}

/** Pure-JS Arabic PDF (no headless browser), with Hindi-Indic footer page numbers. */
function exportPdf(lectureId, outPath) {
  const PDFDocument = require('pdfkit');
  const ar = arabic();
  const lec = getLecture(lectureId);
  if (!lec) throw new Error('lecture not found');
  const ts = getTextState(lectureId);
  const notes = getNotes(lectureId);
  const accent = getSetting('theme_accent', '#4F7D5B');
  const regular = path.join(DATA_DIR, 'fonts', 'NotoNaskhArabic-Regular.ttf');
  const bold = path.join(DATA_DIR, 'fonts', 'NotoNaskhArabic-Bold.ttf');
  const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true, info: { Title: lec.title } });
  doc.registerFont('Naskh', regular);
  doc.registerFont('NaskhBold', bold);
  doc.pipe(fs.createWriteStream(outPath));

  const W = doc.page.width, H = doc.page.height, M = 52, CW = W - 2 * M;
  const drawRtl = (text, y, size = 13, opts = {}) => {
    doc.font(opts.bold ? 'NaskhBold' : 'Naskh').fontSize(size)
      .fillColor(opts.color || '#1A1A1A');
    doc.text(ar(text), M, y, { width: CW, align: 'right', lineBreak: false });
  };
  const footer = () => {
    const range = doc.bufferedPageRange();
    const total = range.count;
    for (let i = 0; i < total; i++) {
      doc.switchToPage(i);
      doc.moveTo(M, H - 58).lineTo(W - M, H - 58).strokeColor('#DDDDDD').lineWidth(0.5).stroke();
      doc.font('Naskh').fontSize(9).fillColor('#666666');
      doc.text(ar(`صفحة ${toHindiDigits(i + 1)} من ${toHindiDigits(total)} · أرشيف الشيخ أبو إسحاق الحويني – رحمه الله — للمحاضرات والخطب · أرشيف شخصي`),
        M, H - 48, { width: CW, align: 'center', lineBreak: false });
    }
  };

  /* Cover */
  doc.font('Naskh').fontSize(10).fillColor(accent);
  doc.text(ar('أرشيف الشيخ أبو إسحاق الحويني – رحمه الله — للمحاضرات والخطب · أرشيف شخصي'), M, 140,
    { width: CW, align: 'center', lineBreak: false });
  doc.moveTo(M, 172).lineTo(W - M, 172).strokeColor(accent).lineWidth(1.2).stroke();
  const titleLines = wrap(doc, CW, lec.title || 'مادة بدون عنوان', 24);
  let y = 220;
  for (const ln of titleLines) { drawRtl(ln, y, 24, { bold: true }); y += 38; }
  y += 14;
  if (lec.description) for (const ln of wrap(doc, CW, lec.description, 13)) { drawRtl(ln, y, 13, { color: '#444444' }); y += 24; }
  y += 18;
  const tags = JSON.parse(lec.tags_json || '[]');
  drawRtl(`${lec.category || ''} ${tags.length ? '· ' + tags.join(' · ') : ''} · المدة ${toHindiDigits(toHms(lec.duration_sec))}`, y, 11, { color: '#666666' });
  drawRtl('✓ النص منسّق دون تعديل الكلمات', y + 34, 11, { color: accent });

  /* Notes index */
  const chapters = notes.filter(n => n.title || n.description).slice(0, 60);
  if (chapters.length) {
    doc.addPage();
    drawRtl('فهرس الملاحظات', 64, 17, { bold: true, color: accent });
    y = 108;
    for (const n of chapters) {
      if (y > H - 90) { doc.addPage(); y = 64; }
      drawRtl(`${toHindiDigits(toHms(n.start_sec))}  ${n.title || n.description.slice(0, 60)}`, y, 11);
      y += 22;
    }
  }

  /* Body */
  doc.addPage();
  y = 64;
  const body = (ts.approved_text || ts.formatted_text || ts.raw_text || '').split(/\n{2,}/);
  for (const para of body) {
    for (const ln of wrap(doc, CW, para, 13)) {
      if (y > H - 84) { doc.addPage(); y = 64; }
      drawRtl(ln, y, 13);
      y += 25;
    }
    y += 12;
  }
  footer();
  doc.end();
  return outPath;
}

function wrap(doc, maxWidth, text, size) {
  doc.font('Naskh').fontSize(size);
  const ar = arabic();
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    const candidate = line ? line + ' ' + w : w;
    if (doc.widthOfString(ar(candidate)) > maxWidth && line) { lines.push(line); line = w; }
    else line = candidate;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

async function exportDocx(lectureId, outPath) {
  const { Document, Packer, Paragraph, TextRun, AlignmentType, Footer, PageNumber } = getDocx();
  const lec = getLecture(lectureId);
  if (!lec) throw new Error('lecture not found');
  const ts = getTextState(lectureId);
  const notes = getNotes(lectureId);
  const body = (ts.approved_text || ts.formatted_text || ts.raw_text || '').split(/\n{2,}/);
  const rtl = (text, opts = {}) => new Paragraph({
    bidirectional: true, alignment: opts.center ? AlignmentType.CENTER : AlignmentType.RIGHT,
    ...opts.para,
    children: [new TextRun({ text, font: 'Noto Naskh Arabic', size: opts.size || 26, bold: !!opts.bold,
      color: opts.color || '1A1A1A', rightToLeft: true })],
  });
  const children = [
    rtl('أرشيف الشيخ أبو إسحاق الحويني – رحمه الله — للمحاضرات والخطب · أرشيف شخصي', { center: true, size: 20, color: '4F7D5B' }),
    new Paragraph({ spacing: { before: 400 } }),
    rtl(lec.title || 'مادة بدون عنوان', { center: true, size: 44, bold: true }),
    ...(lec.description ? [rtl(lec.description, { center: true, size: 24, color: '444444' })] : []),
    rtl(`${lec.category || ''} · المدة ${toHindiDigits(toHms(lec.duration_sec))}`, { center: true, size: 20, color: '666666' }),
    rtl('✓ النص منسّق دون تعديل الكلمات', { center: true, size: 20, color: '4F7D5B' }),
    new Paragraph({ pageBreakBefore: true }),
  ];
  const chapters = notes.filter(n => n.title || n.description).slice(0, 60);
  if (chapters.length) {
    children.push(rtl('فهرس الملاحظات', { size: 30, bold: true, color: '4F7D5B' }));
    for (const n of chapters) children.push(rtl(`${toHindiDigits(toHms(n.start_sec))}  ${n.title || n.description.slice(0, 60)}`, { size: 22 }));
    children.push(new Paragraph({ pageBreakBefore: true }));
  }
  for (const p of body) children.push(rtl(p, { size: 26, para: { spacing: { after: 220 } } }));
  const doc = new Document({
    sections: [{
      properties: { page: { margin: { top: 1134, bottom: 1247, left: 1020, right: 1020 } } },
      footers: {
        default: new Footer({ children: [new Paragraph({
          bidirectional: true, alignment: AlignmentType.CENTER,
          children: [
            new TextRun({ text: 'صفحة ', font: 'Noto Naskh Arabic', rightToLeft: true, size: 20 }),
            new TextRun({ children: [PageNumber.CURRENT], font: 'Noto Naskh Arabic', size: 20 }),
            new TextRun({ text: ' من ', font: 'Noto Naskh Arabic', rightToLeft: true, size: 20 }),
            new TextRun({ children: [PageNumber.TOTAL_PAGES], font: 'Noto Naskh Arabic', size: 20 }),
          ],
        })] }),
      },
      children,
    }],
  });
  const buf = await Packer.toBuffer(doc);
  /* Set Arabic-Indic page numbering format in sectPr */
  const AdmZipLib = getAdmZip();
  const zip = new AdmZipLib(buf);
  const xml = zip.readAsText('word/document.xml').replace(
    /<w:sectPr([^>]*)>/, '<w:sectPr$1><w:pgNumType w:fmt="arabicIndic"/>');
  zip.updateFile('word/document.xml', Buffer.from(xml, 'utf8'));
  fs.writeFileSync(outPath, zip.toBuffer());
  return outPath;
}

async function exportLecture(lectureId, format = 'pdf') {
  const lec = getLecture(lectureId);
  if (!lec) throw new Error('lecture not found');
  const dir = path.join(EXPORTS_DIR, lec.id);
  fs.mkdirSync(dir, { recursive: true });
  const base = (lec.title || 'مادة').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
  const outPath = path.join(dir, `${base}.${format}`);
  if (format === 'pdf') return exportPdf(lectureId, outPath);
  if (format === 'docx') return await exportDocx(lectureId, outPath);
  if (format === 'json') {
    const out = path.join(dir, `${base}.json`);
    fs.writeFileSync(out, JSON.stringify(buildSyncDocument(lectureId), null, 2), 'utf8');
    return out;
  }
  if (format === 'srt') {
    const out = path.join(dir, `${base}.srt`);
    fs.writeFileSync(out, buildSrt(lectureId), 'utf8');
    return out;
  }
  if (format === 'txt') {
    const ts = getTextState(lectureId);
    const out = path.join(dir, `${base}.txt`);
    fs.writeFileSync(out, ts.approved_text || ts.formatted_text || ts.raw_text, 'utf8');
    return out;
  }
  throw new Error(`unknown export format: ${format}`);
}

/** One-click portable full archive: SQLite online snapshot + media + manifest + SHA-256. */
async function exportArchiveZip(outPath) {
  const snapshot = path.join(DATA_DIR, 'snapshot.sqlite');
  try { fs.unlinkSync(snapshot); } catch {}
  db.exec(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`);
  const files = [];
  const collect = (dir, rel) => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, ent.name), r = rel + '/' + ent.name;
      if (ent.isDirectory()) collect(abs, r);
      else if (ent.name !== 'snapshot.sqlite' && !ent.name.endsWith('.part') && ent.name !== '.master.key') {
        files.push({ path: r, abs, size: fs.statSync(abs).size, sha256: sha256File(abs) });
      }
    }
  };
  files.push({ path: 'archive.sqlite', abs: snapshot, size: fs.statSync(snapshot).size, sha256: sha256File(snapshot) });
  collect(path.join(DATA_DIR, 'media'), 'media');
  collect(path.join(DATA_DIR, 'fonts'), 'fonts');
  collect(path.join(DATA_DIR, 'covers'), 'covers');
  const manifest = {
    app: 'huwayni-archive', schema_version: 1, created_at: now(),
    counts: {
      lectures: db.prepare('SELECT count(*) AS n FROM lectures').get().n,
      notes: db.prepare('SELECT count(*) AS n FROM notes').get().n,
      series: db.prepare('SELECT count(*) AS n FROM series').get().n,
    },
    secrets_note: 'Encrypted NIM key is intentionally excluded (bound to local .master.key).',
    files,
  };
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(outPath);
    const arc = getArchiver()('zip', { zlib: { level: 1 } });
    out.on('close', resolve); arc.on('error', reject); out.on('error', reject);
    arc.pipe(out);
    arc.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' });
    for (const f of files) arc.file(f.abs, { name: f.path });
    arc.finalize();
  });
  try { fs.unlinkSync(snapshot); } catch {}
  return { outPath, manifest };
}

/** Streaming import with path containment, zip-bomb caps, SHA-256 verification, safety backup, and merge/replace mode. */
async function importArchiveZip(zipPath, mode = 'merge') {
  const yauzl = require('yauzl');
  const crypto = require('node:crypto');
  const openZip = () => new Promise((resolve, reject) =>
    yauzl.open(zipPath, { lazyEntries: true, autoClose: true }, (e, z) => e ? reject(e) : resolve(z)));
  const extractEntry = (zip, entry, outPath, maxBytes) => new Promise((resolve, reject) => {
    zip.openReadStream(entry, (e, stream) => {
      if (e) return reject(e);
      const h = crypto.createHash('sha256');
      if (outPath) fs.mkdirSync(path.dirname(outPath), { recursive: true });
      const out = outPath ? fs.createWriteStream(outPath) : null;
      let size = 0;
      const fail = (err) => { stream.destroy(); if (out) out.destroy(); reject(err); };
      stream.on('data', c => {
        h.update(c);
        size += c.length;
        if (size > maxBytes) fail(new Error('archive entry exceeds size cap'));
      });
      if (out) {
        stream.pipe(out);
        out.on('error', reject);
        out.on('finish', () => resolve({ sha256: h.digest('hex'), size }));
      } else {
        stream.on('end', () => resolve({ sha256: h.digest('hex'), size }));
      }
      stream.on('error', reject);
    });
  });

  const manifest = await (async () => {
    const zip = await openZip();
    return await new Promise((resolve, reject) => {
      let found = null;
      zip.on('entry', (entry) => {
        if (isSymlinkEntry(entry)) { zip.close(); return reject(new Error('symlink entries are not allowed')); }
        if (entry.fileName === 'manifest.json') {
          if (entry.uncompressedSize > MAX_MANIFEST_BYTES) { zip.close(); return reject(new Error('manifest too large')); }
          zip.openReadStream(entry, (e, s) => {
            if (e) return reject(e);
            let size = 0;
            const chunks = [];
            s.on('data', c => { size += c.length; if (size > MAX_MANIFEST_BYTES) s.destroy(new Error('manifest too large')); else chunks.push(c); });
            s.on('error', reject);
            s.on('end', () => {
              try { found = JSON.parse(Buffer.concat(chunks).toString('utf8')); zip.close(); resolve(found); }
              catch { zip.close(); reject(new Error('invalid manifest.json')); }
            });
          });
        } else zip.readEntry();
      });
      zip.on('error', reject);
      zip.on('end', () => found ? resolve(found) : reject(new Error('archive.zip missing manifest.json')));
      zip.readEntry();
    });
  })();
  if (manifest.app !== 'huwayni-archive') throw new Error('unrecognized archive');

  /* Validate EVERY manifest path and declared size BEFORE any extraction, backup, or DB change. */
  const expected = new Map();
  let declaredTotal = 0;
  for (const f of (Array.isArray(manifest.files) ? manifest.files : [])) {
    const abs = resolveArchiveRel(f.path);
    assertNoSymlinkEscape(abs);
    if (!Number.isSafeInteger(f.size) || f.size < 0 || f.size > MAX_ZIP_ENTRY_BYTES)
      throw new Error('archive entry exceeds size cap');
    declaredTotal += f.size;
    if (declaredTotal > MAX_ZIP_TOTAL_BYTES) throw new Error('archive exceeds total size cap');
    expected.set(f.path, f);
  }

  /* Verify every entry's checksum and actual streamed size before touching the live archive */
  await new Promise((resolve, reject) => {
    openZip().then(zip => {
      let totalUncompressed = 0;
      zip.on('entry', async (entry) => {
        if (isSymlinkEntry(entry)) { zip.close(); return reject(new Error('symlink entries are not allowed')); }
        if (entry.fileName === 'manifest.json') return zip.readEntry();
        const exp = expected.get(entry.fileName);
        if (!exp) return zip.readEntry();
        try {
          if (entry.uncompressedSize > MAX_ZIP_ENTRY_BYTES ||
              totalUncompressed + entry.uncompressedSize > MAX_ZIP_TOTAL_BYTES)
            throw new Error('archive exceeds size cap');
          totalUncompressed += entry.uncompressedSize;
          const { sha256, size } = await extractEntry(zip, entry, null, Math.min(MAX_ZIP_ENTRY_BYTES, exp.size));
          if (sha256 !== exp.sha256 || size !== exp.size) throw new Error(`checksum mismatch: ${entry.fileName}`);
          zip.readEntry();
        } catch (e) { zip.close(); reject(e); }
      });
      zip.on('error', reject);
      zip.on('end', resolve);
      zip.readEntry();
    }).catch(reject);
  });

  /* Safety copy before any destructive change */
  const safety = path.join(BACKUPS_DIR, `pre-import-${Date.now()}.zip`);
  await exportArchiveZip(safety);

  if (mode === 'replace') {
    db.exec('PRAGMA foreign_keys = OFF;');
    for (const t of ['uploads', 'jobs', 'series_items', 'notes', 'sync_revisions', 'sync_segments',
      'text_revisions', 'text_state', 'lectures', 'series', 'settings', 'fts_lectures', 'fts_notes']) {
      db.exec(`DELETE FROM ${t};`);
    }
    db.exec('PRAGMA foreign_keys = ON;');
  }

  /* Extract files to disk (streaming, containment-checked). archive.sqlite is staged as import.sqlite
     so the live SQLite file is never overwritten underneath the open DB connection. */
  await new Promise((resolve, reject) => {
    openZip().then(zip => {
      zip.on('entry', async (entry) => {
        if (entry.fileName === 'manifest.json' || !expected.has(entry.fileName)) return zip.readEntry();
        try {
          if (isSymlinkEntry(entry)) throw new Error('symlink entries are not allowed');
          const rel = entry.fileName === 'archive.sqlite' ? 'import.sqlite' : entry.fileName;
          const abs = resolveArchiveRel(rel);
          assertNoSymlinkEscape(abs);
          await extractEntry(zip, entry, abs, MAX_ZIP_ENTRY_BYTES);
          zip.readEntry();
        } catch (e) { zip.close(); reject(e); }
      });
      zip.on('error', reject);
      zip.on('end', resolve);
      zip.readEntry();
    }).catch(reject);
  });

  const tmpDb = resolveArchiveRel('import.sqlite');
  if (fs.existsSync(tmpDb)) {
    const { DatabaseSync } = require('node:sqlite');
    const src = new DatabaseSync(tmpDb);
    const tables = ['lectures', 'text_state', 'text_revisions', 'sync_segments', 'sync_revisions',
      'notes', 'series', 'series_items', 'settings'];
    for (const t of tables) {
      /* Never let an imported archive set or overwrite the local passphrase lock. */
      const rows = src.prepare(`SELECT * FROM ${t}`).all()
        .filter(r => !(t === 'settings' && r.key === 'lock_hash'));
      const cols = Object.keys(rows[0] || {});
      if (!cols.length) continue;
      const stmt = db.prepare(`INSERT OR ${mode === 'replace' ? 'REPLACE' : 'IGNORE'} INTO ${t} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
      for (const r of rows) {
        if (t === 'lectures') {
          for (const key of ['original_path', 'audio_path', 'cover_path']) {
            if (r[key]) r[key] = remapImportedMediaPath(r[key]);
          }
        }
        stmt.run(...cols.map(c => r[c]));
      }
    }
    src.close();
    fs.unlinkSync(tmpDb);
  }
  rebuildSearchIndex();
  return { ok: true, safety_backup: safety, manifest: { created_at: manifest.created_at, counts: manifest.counts } };
}

module.exports = {
  toHms, toHindiDigits, buildSyncDocument, buildSrt, buildVtt, writeSyncFiles,
  exportLecture, exportPdf, exportDocx, exportArchiveZip, importArchiveZip,
  resolveArchiveRel, EXPORTS_DIR, BACKUPS_DIR,
};
