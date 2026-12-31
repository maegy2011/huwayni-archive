'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const {
  db, DATA_DIR, now, uid, getLecture, listLectures, getTextState, getSegments,
  getNotes, getSeries, search, searchSegments, getSetting, setSetting, rebuildSearchIndex,
} = require('./db');
const { normalizeArabic, sha256Text } = require('./crypto');
const nim = require('./nim');
const pipeline = require('./pipeline');
const jobQueue = require('./queue');
const exporters = require('./exporters');

const app = express();
const PORT = Number(process.env.PORT || 3780);
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const COVERS_DIR = path.join(DATA_DIR, 'covers');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(COVERS_DIR, { recursive: true });
app.use(express.json({ limit: '4mb' }));

/* ---------- cover image helpers ---------- */
const MAX_COVER_BYTES = 20 * 1024 * 1024;
function imageType(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) return null;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ['image/png', '.png'];
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return ['image/jpeg', '.jpg'];
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return ['image/webp', '.webp'];
  if (buf.subarray(0, 4).toString() === 'GIF8') return ['image/gif', '.gif'];
  return null;
}
function getSheikhCovers() {
  try { return JSON.parse(getSetting('sheikh_covers', '{}')); } catch { return {}; }
}
function saveSheikhCovers(map) { setSetting('sheikh_covers', JSON.stringify(map)); }
/** ASCII-only image key avoids percent-encoded Arabic path segments through proxies/CDN. */
function sheikhKey(entry) { return entry.key || path.basename(entry.file, path.extname(entry.file)); }
function sheikhUrl(entry) { return `/api/covers/sheikhs/${sheikhKey(entry)}/image`; }
function sendImage(res, file) {
  if (!file || !fs.existsSync(file)) return res.status(404).json({ error: 'image not found' });
  const ext = path.extname(file).toLowerCase();
  const mime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }[ext] || 'application/octet-stream';
  res.setHeader('Content-Type', mime);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  fs.createReadStream(file).pipe(res);
}

/** Rebuild a queued/paused task from its job row so pause survives a server restart. */
function makeTask(job) {
  return (control, resume) => {
    if (job.kind === 'retranscribe') {
      return pipeline.retranscribeBatches(job.lecture_id, resume?.startSec ?? 0, resume?.endSec ?? null, job.id, control, resume)
        .then(r => ({ message: `ok · ${r.segments.length} sentences · ${r.batches} batches` }));
    }
    return pipeline.processLecture(job.lecture_id, { jobId: job.id }, control, resume);
  };
}
function enqueueJob(jobId) {
  const job = db.prepare('SELECT * FROM jobs WHERE id=?').get(jobId);
  return jobQueue.enqueue(makeTask(job), { jobId });
}

/** Latest job + derived transcript state so cards and the lecture screen can show live progress. */
function lectureProgress(lectureId, segmentCount) {
  const job = db.prepare(`SELECT id, kind, status, progress, message, error, created_at, updated_at
    FROM jobs WHERE lecture_id=? ORDER BY created_at DESC LIMIT 1`).get(lectureId) || null;
  let transcript_status = 'no_text';
  if (job?.status === 'queued') transcript_status = 'queued';
  else if (job?.status === 'running') transcript_status = 'transcribing';
  else if (job?.status === 'paused') transcript_status = 'paused';
  else if (job?.status === 'cancelled') transcript_status = 'cancelled';
  else if (job?.status === 'error') transcript_status = 'error';
  else if (segmentCount > 0) transcript_status = 'ready';
  return { job, transcript_status };
}

function serializeLecture(lec, { full = false } = {}) {
  if (!lec) return null;
  const segmentCount = db.prepare('SELECT COUNT(*) AS c FROM sync_segments WHERE lecture_id=?').get(lec.id).c;
  const progress = lectureProgress(lec.id, segmentCount);
  const out = {
    ...lec,
    segment_count: segmentCount,
    job: progress.job,
    transcript_status: progress.transcript_status,
    ...lec,
    tags: JSON.parse(lec.tags_json || '[]'),
    playback_prefs: JSON.parse(lec.playback_prefs_json || '{}'),
    silence_gaps: JSON.parse(lec.silence_gaps_json || '[]'),
    has_audio: !!(lec.audio_path && fs.existsSync(lec.audio_path)),
    has_original: !!(lec.original_path && fs.existsSync(lec.original_path)),
    cover_sheikh: lec.cover_sheikh || '',
    has_manual_cover: !!(lec.cover_path && fs.existsSync(lec.cover_path)),
    cover_url: (() => {
      if (lec.cover_path && fs.existsSync(lec.cover_path)) {
        const mt = Math.floor(fs.statSync(lec.cover_path).mtimeMs);
        return `/api/lectures/${lec.id}/cover?v=${mt}`;
      }
      const sh = (lec.cover_sheikh || '').trim();
      if (sh && getSheikhCovers()[sh]) return sheikhUrl(getSheikhCovers()[sh]);
      return null;
    })(),
  };
  delete out.tags_json; delete out.playback_prefs_json; delete out.silence_gaps_json;
  if (full) {
    out.text = getTextState(lec.id);
    out.segments = getSegments(lec.id);
    out.notes = getNotes(lec.id);
    out.revisions = db.prepare('SELECT * FROM text_revisions WHERE lecture_id=? ORDER BY created_at DESC').all(lec.id);
    out.sync_revisions = db.prepare('SELECT * FROM sync_revisions WHERE lecture_id=? ORDER BY created_at DESC').all(lec.id);
    out.series = db.prepare('SELECT s.id, s.title FROM series s JOIN series_items si ON si.series_id=s.id WHERE si.lecture_id=?').all(lec.id);
    out.jobs = db.prepare('SELECT * FROM jobs WHERE lecture_id=? ORDER BY created_at DESC LIMIT 10').all(lec.id);
  }
  return out;
}
function serializeNote(n) {
  return { ...n, tags: JSON.parse(n.tags_json || '[]') };
}

/** Destructive endpoints require an explicit confirmation token from the UI. */
function confirmed(req, res) {
  const token = req.body?.confirm ?? req.query?.confirm;
  if (String(token) !== 'DELETE') {
    res.status(400).json({ error: 'تأكيد الحذف مطلوب (confirm=DELETE)' });
    return false;
  }
  return true;
}
/** Never touch anything outside DATA_DIR even if a DB path was tampered with. */
function removeWithinData(target, removed) {
  const abs = path.resolve(target);
  if (abs === DATA_DIR || !abs.startsWith(DATA_DIR + path.sep)) return;
  if (!fs.existsSync(abs)) return;
  const stat = fs.statSync(abs);
  if (stat.isDirectory()) {
    for (const name of fs.readdirSync(abs)) removeWithinData(path.join(abs, name), removed);
    fs.rmdirSync(abs);
  } else {
    fs.unlinkSync(abs);
    removed.push(path.relative(DATA_DIR, abs));
  }
}

/* ---------- health & settings ---------- */
app.get('/api/health', (_req, res) => res.json({ ok: true, app: 'huwayni-archive', time: now(), locked: !!getSetting('lock_hash') }));
function deriveLock(pass, salt) { return crypto.scryptSync(String(pass), salt, 32).toString('hex'); }
function lockMatches(stored, pass) {
  const [salt, hash] = String(stored || '').split(':');
  const expected = Buffer.from(hash || '', 'hex');
  if (!salt || expected.length !== 32) return false;
  const actual = Buffer.from(deriveLock(pass, salt), 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}
app.put('/api/settings/lock', (req, res) => {
  const pass = String(req.body?.passphrase || '');
  if (pass.length < 4) return res.status(400).json({ error: 'passphrase too short' });
  const salt = crypto.randomBytes(16).toString('hex');
  setSetting('lock_hash', `${salt}:${deriveLock(pass, salt)}`);
  res.json({ ok: true, locked: true });
});
app.post('/api/lock/verify', (req, res) => {
  res.json({ ok: lockMatches(getSetting('lock_hash'), req.body?.passphrase || '') });
});
app.delete('/api/settings/lock', (req, res) => {
  if (!lockMatches(getSetting('lock_hash'), req.body?.passphrase || ''))
    return res.status(403).json({ error: 'passphrase mismatch' });
  db.prepare("DELETE FROM settings WHERE key='lock_hash'").run();
  res.json({ ok: true, locked: false });
});
app.get('/api/stats', (_req, res) => {
  const lectures = db.prepare('SELECT count(*) n, coalesce(sum(duration_sec),0) sec FROM lectures').get();
  res.json({
    lectures: lectures.n, total_hours: +(lectures.sec / 3600).toFixed(2),
    notes: db.prepare('SELECT count(*) n FROM notes').get().n,
    series: db.prepare('SELECT count(*) n FROM series').get().n,
    disk_bytes: (() => { try { return fs.statSync(path.join(DATA_DIR, 'archive.sqlite')).size; } catch { return 0; } })(),
    environment: { tinyasr: 'ar INT4', nim: nim.keyStatus().configured },
  });
});
app.get('/api/settings', (_req, res) => res.json({
  theme: JSON.parse(getSetting('theme', '{}')),
  playback_defaults: JSON.parse(getSetting('playback_defaults', '{}')),
  nim: nim.keyStatus(),
}));
app.patch('/api/settings', (req, res) => {
  const { theme, playback_defaults } = req.body || {};
  if (theme) setSetting('theme', JSON.stringify(theme));
  if (playback_defaults) setSetting('playback_defaults', JSON.stringify(playback_defaults));
  res.json({ ok: true });
});

/* ---------- NIM ---------- */
app.get('/api/nim/status', (_req, res) => res.json(nim.keyStatus()));
app.put('/api/nim/key', (req, res) => {
  nim.setStoredKey(String(req.body?.api_key || '').trim());
  res.json(nim.keyStatus());
});
app.put('/api/nim/model', (req, res) => {
  nim.setStoredModel(String(req.body?.model || '').trim());
  res.json(nim.keyStatus());
});
app.get('/api/nim/models', async (req, res) => {
  try { res.json(await nim.getModels(req.query.refresh === '1')); }
  catch (e) { res.status(502).json({ error: e.message }); }
});
app.post('/api/nim/test', async (req, res) => {
  const apiKey = req.body?.api_key ? String(req.body.api_key).trim() : nim.getStoredKey();
  const model = req.body?.model ? String(req.body.model).trim() : nim.getStoredModel();
  res.json(await nim.testConnection(apiKey, model));
});

/* ---------- resumable upload ---------- */
app.post('/api/uploads/init', (req, res) => {
  const filename = String(req.body?.filename || 'مادة').slice(0, 255);
  const total_size = Number(req.body?.total_size) || 0;
  if (total_size <= 0) return res.status(400).json({ error: 'total_size required' });
  const id = uid();
  db.prepare('INSERT INTO uploads (id, filename, total_size, received, status, created_at, updated_at) VALUES (?,?,?,0,\'open\',?,?)')
    .run(id, filename, total_size, now(), now());
  fs.writeFileSync(path.join(UPLOAD_DIR, `${id}.part`), '');
  res.json({ id, filename, total_size, received: 0 });
});
app.get('/api/uploads/:id', (req, res) => {
  const up = db.prepare('SELECT * FROM uploads WHERE id=?').get(req.params.id);
  if (!up) return res.status(404).json({ error: 'upload not found' });
  res.json(up);
});
app.put('/api/uploads/:id/chunk', async (req, res) => {
  const up = db.prepare('SELECT * FROM uploads WHERE id=?').get(req.params.id);
  if (!up || up.status !== 'open') return res.status(404).json({ error: 'upload not open' });
  const offset = Number(req.query.offset);
  const partPath = path.join(UPLOAD_DIR, `${up.id}.part`);
  if (!Number.isInteger(offset) || offset < 0) return res.status(400).json({ error: 'bad offset' });
  const chunks = [];
  let received = 0;
  for await (const c of req) { chunks.push(c); received += c.length; }
  if (offset + received > up.total_size) return res.status(413).json({ error: 'chunk exceeds total_size' });
  const fd = fs.openSync(partPath, 'r+');
  try { fs.writeSync(fd, Buffer.concat(chunks), 0, received, offset); }
  finally { fs.closeSync(fd); }
  const newReceived = Math.max(up.received, offset + received);
  db.prepare('UPDATE uploads SET received=?, updated_at=? WHERE id=?').run(newReceived, now(), up.id);
  res.json({ id: up.id, received: newReceived, total_size: up.total_size });
});
app.post('/api/uploads/:id/complete', async (req, res) => {
  const up = db.prepare('SELECT * FROM uploads WHERE id=?').get(req.params.id);
  if (!up || up.status !== 'open') return res.status(404).json({ error: 'upload not open' });
  const partPath = path.join(UPLOAD_DIR, `${up.id}.part`);
  if (!fs.existsSync(partPath) || fs.statSync(partPath).size !== up.total_size)
    return res.status(409).json({ error: 'upload incomplete', received: fs.existsSync(partPath) ? fs.statSync(partPath).size : 0 });
  const lectureId = uid();
  const ext = path.extname(up.filename).toLowerCase() || '.bin';
  const mediaDir = path.join(DATA_DIR, 'media', lectureId);
  fs.mkdirSync(mediaDir, { recursive: true });
  const originalPath = path.join(mediaDir, `original${ext}`);
  fs.renameSync(partPath, originalPath);
  db.prepare('UPDATE uploads SET status=\'done\', updated_at=? WHERE id=?').run(now(), up.id);
  const title = String(req.body?.title || '').trim();
  const ts = now();
  db.prepare(`INSERT INTO lectures (id, title, description, category, tags_json, media_state,
    original_path, original_mime, duration_sec, last_position_sec, created_at, updated_at)
    VALUES (?, ?, '', '', '[]', 'full', ?, ?, 0, 0, ?, ?)`)
    .run(lectureId, title || path.basename(up.filename, ext), originalPath, req.body?.mime || '', ts, ts);
  const jobId = pipeline.makeJob(lectureId, 'transcribe');
  res.json({ lectureId, jobId, status: 'processing' });
  enqueueJob(jobId)
    .then(() => rebuildSearchIndex())
    .catch(err => console.error('pipeline error', lectureId, err.message));
});
app.delete('/api/uploads/:id', (req, res) => {
  const up = db.prepare('SELECT * FROM uploads WHERE id=?').get(req.params.id);
  if (!up) return res.status(404).json({ error: 'not found' });
  try { fs.unlinkSync(path.join(UPLOAD_DIR, `${up.id}.part`)); } catch {}
  db.prepare("UPDATE uploads SET status='cancelled', updated_at=? WHERE id=?").run(now(), up.id);
  res.json({ ok: true });
});

/* ---------- lectures ---------- */
app.get('/api/lectures', (req, res) => {
  let rows = listLectures();
  if (req.query.series) {
    const ids = new Set(db.prepare('SELECT lecture_id FROM series_items WHERE series_id=?').all(req.query.series).map(r => r.lecture_id));
    rows = rows.filter(l => ids.has(l.id));
  }
  if (req.query.category) rows = rows.filter(l => l.category === req.query.category);
  if (req.query.media_state) rows = rows.filter(l => l.media_state === req.query.media_state);
  if (req.query.continue) rows = rows.filter(l => l.last_position_sec > 5 && l.last_position_sec < l.duration_sec - 5);
  const noteStmt = db.prepare('SELECT id, title, start_sec, end_sec FROM notes WHERE lecture_id=? ORDER BY start_sec LIMIT 8');
  res.json(rows.map(l => ({ ...serializeLecture(l), notes_preview: noteStmt.all(l.id) })));
});
app.get('/api/lectures/:id', (req, res) => {
  const lec = getLecture(req.params.id);
  if (!lec) return res.status(404).json({ error: 'not found' });
  res.json(serializeLecture(lec, { full: true }));
});
app.patch('/api/lectures/:id', (req, res) => {
  const lec = getLecture(req.params.id);
  if (!lec) return res.status(404).json({ error: 'not found' });
  const { title, description, category, tags, cover_sheikh } = req.body || {};
  const sheikh = cover_sheikh === undefined ? (lec.cover_sheikh || '') : String(cover_sheikh).trim();
  db.prepare('UPDATE lectures SET title=?, description=?, category=?, tags_json=?, cover_sheikh=?, updated_at=? WHERE id=?')
    .run(title ?? lec.title, description ?? lec.description, category ?? lec.category,
      JSON.stringify(tags ?? JSON.parse(lec.tags_json || '[]')), sheikh, now(), lec.id);
  rebuildSearchIndex();
  res.json(serializeLecture(getLecture(lec.id)));
});

/* ---------- cover images: manual per lecture + named sheikh defaults ---------- */
app.get('/api/covers/sheikhs', (_req, res) => {
  const map = getSheikhCovers();
  res.json({ sheikhs: Object.keys(map).sort((a, b) => a.localeCompare(b, 'ar')).map(name => ({
    name, key: sheikhKey(map[name]), url: sheikhUrl(map[name]),
  })) });
});
app.post('/api/covers/sheikhs', express.raw({ type: '*/*', limit: String(MAX_COVER_BYTES) }), (req, res) => {
  const name = String(req.query.name || '').trim();
  const type = imageType(req.body);
  if (!name) return res.status(400).json({ error: 'اسم الشيخ مطلوب' });
  if (!type) return res.status(400).json({ error: 'صيغة الصورة غير مدعومة (PNG/JPEG/WebP/GIF)' });
  if (req.body.length > MAX_COVER_BYTES) return res.status(413).json({ error: 'حجم الصورة كبير جداً' });
  const map = getSheikhCovers();
  /* Never delete a sheikh image just because no lecture references it (or after replacement);
     its file is removed only when the sheikh record itself is deleted. */
  const file = `sheikh-${uid()}${type[1]}`;
  fs.writeFileSync(path.join(COVERS_DIR, file), req.body);
  const key = path.basename(file, path.extname(file));
  map[name] = { file, key, mime: type[0] };
  saveSheikhCovers(map);
  res.json({ name, key, url: sheikhUrl(map[name]) });
});
app.get('/api/covers/sheikhs/:key/image', (req, res) => {
  const key = String(req.params.key || '');
  const entry = Object.values(getSheikhCovers()).find(e => sheikhKey(e) === key);
  if (!entry?.file) return res.status(404).json({ error: 'not found' });
  sendImage(res, path.join(COVERS_DIR, path.basename(entry.file)));
});
app.delete('/api/covers/sheikhs/:key', (req, res) => {
  if (!confirmed(req, res)) return;
  const key = String(req.params.key || '');
  const map = getSheikhCovers();
  const name = Object.keys(map).find(n => sheikhKey(map[n]) === key);
  if (!name) return res.status(404).json({ error: 'not found' });
  const file = map[name].file;
  delete map[name];
  saveSheikhCovers(map);
  try { fs.unlinkSync(path.join(COVERS_DIR, path.basename(file))); } catch {}
  db.prepare("UPDATE lectures SET cover_sheikh='' WHERE cover_sheikh=?").run(name);
  res.json({ ok: true });
});
app.get('/api/lectures/:id/cover', (req, res) => {
  const lec = getLecture(req.params.id);
  if (!lec) return res.status(404).json({ error: 'not found' });
  if (lec.cover_path && fs.existsSync(lec.cover_path)) return sendImage(res, lec.cover_path);
  const sh = (lec.cover_sheikh || '').trim();
  const entry = sh && getSheikhCovers()[sh];
  if (entry?.file) return sendImage(res, path.join(COVERS_DIR, path.basename(entry.file)));
  res.status(404).json({ error: 'no cover' });
});
app.put('/api/lectures/:id/cover', express.raw({ type: '*/*', limit: String(MAX_COVER_BYTES) }), (req, res) => {
  const lec = getLecture(req.params.id);
  if (!lec) return res.status(404).json({ error: 'not found' });
  const type = imageType(req.body);
  if (!type) return res.status(400).json({ error: 'صيغة الصورة غير مدعومة (PNG/JPEG/WebP/GIF)' });
  if (req.body.length > MAX_COVER_BYTES) return res.status(413).json({ error: 'حجم الصورة كبير جداً' });
  if (lec.cover_path) { try { fs.unlinkSync(lec.cover_path); } catch {} }
  const file = path.join(COVERS_DIR, `lec-${lec.id}-${uid()}${type[1]}`);
  fs.writeFileSync(file, req.body);
  db.prepare('UPDATE lectures SET cover_path=?, updated_at=? WHERE id=?').run(file, now(), lec.id);
  res.json(serializeLecture(getLecture(lec.id)));
});
app.delete('/api/lectures/:id/cover', (req, res) => {
  if (!confirmed(req, res)) return;
  const lec = getLecture(req.params.id);
  if (!lec) return res.status(404).json({ error: 'not found' });
  if (lec.cover_path) { try { fs.unlinkSync(lec.cover_path); } catch {} }
  db.prepare('UPDATE lectures SET cover_path=NULL, updated_at=? WHERE id=?').run(now(), lec.id);
  res.json(serializeLecture(getLecture(lec.id)));
});
app.delete('/api/lectures/:id', (req, res) => {
  if (!confirmed(req, res)) return;
  const lec = getLecture(req.params.id);
  if (!lec) return res.status(404).json({ error: 'not found' });
  /* Cancel a queued/running ASR job for this lecture before removing its files. */
  db.prepare("UPDATE jobs SET status='error', error='lecture deleted', updated_at=? WHERE lecture_id=? AND status IN ('queued','running')")
    .run(now(), lec.id);
  const removed = [];
  try {
    /* ON DELETE CASCADE clears text_state, text_revisions, sync_segments,
       sync_revisions, notes and series_items; jobs + FTS are cleaned below. */
    db.exec('BEGIN');
    db.prepare('DELETE FROM jobs WHERE lecture_id=?').run(lec.id);
    db.prepare('DELETE FROM lectures WHERE id=?').run(lec.id);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); return res.status(500).json({ error: e.message }); }
  for (const target of [
    path.join(DATA_DIR, 'media', lec.id),
    path.join(DATA_DIR, 'exports', lec.id),
    lec.original_path, lec.audio_path, lec.cover_path,
  ]) {
    if (target) { try { removeWithinData(target, removed); } catch (err) { console.error('delete file error', err.message); } }
  }
  rebuildSearchIndex();
  res.json({ ok: true, deleted_id: lec.id, removed_files: removed.length, paths: removed });
});
app.post('/api/lectures/:id/progress', (req, res) => {
  const lec = getLecture(req.params.id);
  if (!lec) return res.status(404).json({ error: 'not found' });
  const pos = Math.max(0, Number(req.body?.position_sec) || 0);
  const prefs = req.body?.playback_prefs
    ? JSON.stringify({ ...JSON.parse(lec.playback_prefs_json || '{}'), ...req.body.playback_prefs })
    : lec.playback_prefs_json;
  db.prepare('UPDATE lectures SET last_position_sec=?, playback_prefs_json=? WHERE id=?').run(pos, prefs, lec.id);
  res.json({ ok: true, last_position_sec: pos });
});
app.post('/api/lectures/:id/media-state', (req, res) => {
  const lec = getLecture(req.params.id);
  if (!lec) return res.status(404).json({ error: 'not found' });
  const state = String(req.body?.media_state || '');
  if (!['full', 'audio_only', 'text_only'].includes(state)) return res.status(400).json({ error: 'bad media_state' });
  const mediaDir = path.join(DATA_DIR, 'media', lec.id);
  let original = lec.original_path, audio = lec.audio_path;
  if (state === 'audio_only' && lec.original_path && fs.existsSync(lec.original_path)) {
    fs.unlinkSync(lec.original_path); original = null;
  }
  if (state === 'text_only') {
    if (lec.original_path && fs.existsSync(lec.original_path)) fs.unlinkSync(lec.original_path);
    if (lec.audio_path && fs.existsSync(lec.audio_path)) fs.unlinkSync(lec.audio_path);
    original = null; audio = null;
  }
  db.prepare('UPDATE lectures SET media_state=?, original_path=?, audio_path=?, updated_at=? WHERE id=?')
    .run(state, original, audio, now(), lec.id);
  res.json(serializeLecture(getLecture(lec.id)));
});
app.get('/api/lectures/:id/media', (req, res) => {
  const lec = getLecture(req.params.id);
  if (!lec) return res.status(404).json({ error: 'not found' });
  const wantAudio = req.query.kind === 'audio' || lec.media_state === 'audio_only';
  const file = lec.media_state === 'text_only' ? null : (wantAudio ? lec.audio_path : (lec.original_path || lec.audio_path));
  if (!file || !fs.existsSync(file)) return res.status(404).json({ error: 'media unavailable' });
  const size = fs.statSync(file).size;
  const mime = file.endsWith('.opus') ? 'audio/ogg' :
    (req.headers.range ? 'application/octet-stream' : (lec.original_mime || 'application/octet-stream'));
  const range = req.headers.range;
  if (range) {
    const m = /bytes=(\d+)-(\d*)/.exec(range);
    const start = Number(m?.[1] || 0), end = m?.[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${size}`,
      'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Content-Type': mime });
    fs.createReadStream(file, { start, end }).pipe(res);
  } else {
    res.writeHead(200, { 'Content-Length': size, 'Accept-Ranges': 'bytes', 'Content-Type': mime });
    fs.createReadStream(file).pipe(res);
  }
});
app.get('/api/lectures/:id/export/:format', async (req, res) => {
  try {
    const out = await exporters.exportLecture(req.params.id, req.params.format);
    const mime = req.params.format === 'pdf' ? 'application/pdf'
      : req.params.format === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      : 'application/octet-stream';
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(out))}`);
    fs.createReadStream(out).pipe(res);
  } catch (e) { res.status(400).json({ error: e.message }); }
});

/* ---------- text, revisions, sync review, range re-ASR ---------- */
app.put('/api/lectures/:id/approved', (req, res) => {
  try {
    const text = String(req.body?.text ?? '');
    const r = pipeline.applyApprovedText(req.params.id, text, req.body?.kind || 'manual', req.body?.note || {});
    res.json({ ok: true, ...r });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.get('/api/lectures/:id/revisions', (req, res) => {
  res.json(db.prepare('SELECT * FROM text_revisions WHERE lecture_id=? ORDER BY created_at DESC').all(req.params.id));
});
app.put('/api/lectures/:id/segments', (req, res) => {
  try { res.json(pipeline.updateSegments(req.params.id, req.body?.segments || [])); }
  catch (e) { res.status(400).json({ error: e.message }); }
});
app.get('/api/lectures/:id/sync/:format', (req, res) => {
  try {
    const f = req.params.format;
    const lec = getLecture(req.params.id);
    const body = f === 'json' ? JSON.stringify(exporters.buildSyncDocument(req.params.id), null, 2)
      : f === 'srt' ? exporters.buildSrt(req.params.id)
      : f === 'vtt' ? exporters.buildVtt(req.params.id) : null;
    if (body === null) return res.status(400).json({ error: 'unknown format' });
    res.setHeader('Content-Type', f === 'json' ? 'application/json' : 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent((lec?.title || 'transcript') + '.' + f)}`);
    res.send(body);
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.post('/api/lectures/:id/retranscribe', (req, res) => {
  try {
    const lec = getLecture(req.params.id);
    if (!lec) return res.status(404).json({ error: 'not found' });
    const rawEnd = req.body?.end_sec;
    const endSec = rawEnd === undefined || rawEnd === null || rawEnd === '' ? null : Number(rawEnd);
    const startSec = Number(req.body?.start_sec);
    const jobId = pipeline.makeJob(lec.id, 'retranscribe');
    /* Batched work runs on the multi-session queue; client polls GET /api/jobs/:id. */
    db.prepare('UPDATE jobs SET message=? WHERE id=?').run(`نطاق ${startSec}ث – ${endSec == null ? 'النهاية' : endSec + 'ث'}`, jobId);
    enqueueJob(jobId)
      .catch(err => console.error('retranscribe error', jobId, err.message));
    res.status(202).json({ jobId });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
app.post('/api/lectures/:id/ai/format', async (req, res) => {
  try {
    const ts = getTextState(req.params.id);
    const r = await nim.suggestFormat(ts.raw_text);
    if (r.ok) {
      db.prepare('UPDATE text_state SET formatted_text=? WHERE lecture_id=?').run(r.text, req.params.id);
      rebuildSearchIndex();
    }
    res.json(r);
  } catch (e) { res.status(502).json({ error: e.message }); }
});
app.post('/api/lectures/:id/ai/metadata', async (req, res) => {
  try {
    const lec = getLecture(req.params.id);
    const r = await nim.suggestMetadata({ filename: path.basename(lec.original_path || ''), text: getTextState(lec.id).raw_text.slice(0, 4000) });
    res.json(r);
  } catch (e) { res.status(502).json({ error: e.message }); }
});

/* ---------- notes ---------- */
app.get('/api/notes', (req, res) => {
  const notes = (req.query.lecture_id ? getNotes(req.query.lecture_id) : getNotes()).map(serializeNote);
  res.json(notes);
});
app.post('/api/notes', (req, res) => {
  const lec = getLecture(req.body?.lecture_id);
  if (!lec) return res.status(404).json({ error: 'lecture not found' });
  const start = Math.max(0, Number(req.body?.start_sec) || 0);
  const end = Math.max(start + 0.2, Number(req.body?.end_sec) || start + 1);
  const id = uid(), ts = now();
  db.prepare(`INSERT INTO notes (id, lecture_id, start_sec, end_sec, title, description, tags_json, category, origin, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(id, lec.id, start, end,
    String(req.body?.title || '').trim(), String(req.body?.description || '').trim(),
    JSON.stringify(req.body?.tags || []), String(req.body?.category || ''),
    req.body?.origin || 'manual', ts, ts);
  rebuildSearchIndex();
  exporters.writeSyncFiles(lec.id);
  res.status(201).json(serializeNote(db.prepare('SELECT * FROM notes WHERE id=?').get(id)));
});
app.patch('/api/notes/:id', (req, res) => {
  const n = db.prepare('SELECT * FROM notes WHERE id=?').get(req.params.id);
  if (!n) return res.status(404).json({ error: 'not found' });
  const start = req.body?.start_sec !== undefined ? Math.max(0, Number(req.body.start_sec)) : n.start_sec;
  const end = req.body?.end_sec !== undefined ? Math.max(start + 0.2, Number(req.body.end_sec)) : n.end_sec;
  db.prepare(`UPDATE notes SET start_sec=?, end_sec=?, title=?, description=?, tags_json=?, category=?, origin=?, updated_at=? WHERE id=?`)
    .run(start, end, req.body?.title ?? n.title, req.body?.description ?? n.description,
      JSON.stringify(req.body?.tags ?? JSON.parse(n.tags_json || '[]')),
      req.body?.category ?? n.category, req.body?.origin ?? n.origin, now(), n.id);
  rebuildSearchIndex();
  exporters.writeSyncFiles(n.lecture_id);
  res.json(serializeNote(db.prepare('SELECT * FROM notes WHERE id=?').get(n.id)));
});
app.delete('/api/notes/:id', (req, res) => {
  if (!confirmed(req, res)) return;
  const n = db.prepare('SELECT * FROM notes WHERE id=?').get(req.params.id);
  if (!n) return res.status(404).json({ error: 'not found' });
  db.prepare('DELETE FROM notes WHERE id=?').run(n.id);
  rebuildSearchIndex();
  exporters.writeSyncFiles(n.lecture_id);
  res.json({ ok: true });
});
app.post('/api/notes/:id/suggest', async (req, res) => {
  try {
    const n = db.prepare('SELECT * FROM notes WHERE id=?').get(req.params.id);
    if (!n) return res.status(404).json({ error: 'not found' });
    const segs = getSegments(n.lecture_id).filter(s =>
      s.start_ms < n.end_sec * 1000 && s.end_ms > n.start_sec * 1000);
    const r = await nim.suggestMetadata({ title: n.title, text: segs.map(s => s.text).join(' '), kind: 'note' });
    if (r.ok) {
      db.prepare('UPDATE notes SET title=?, description=?, tags_json=?, category=?, origin=\'ai\', updated_at=? WHERE id=?')
        .run(r.title || n.title, r.description || n.description, JSON.stringify(r.tags || JSON.parse(n.tags_json || '[]')),
          r.category || n.category, now(), n.id);
      rebuildSearchIndex(); exporters.writeSyncFiles(n.lecture_id);
    }
    res.json(r);
  } catch (e) { res.status(502).json({ error: e.message }); }
});

/* ---------- series ---------- */
app.get('/api/series', (_req, res) => {
  const rows = getSeries().map(s => ({ ...s, items: db.prepare(
    'SELECT lecture_id, sort_order FROM series_items WHERE series_id=? ORDER BY sort_order').all(s.id) }));
  res.json(rows);
});
app.post('/api/series', (req, res) => {
  const id = uid(), ts = now();
  const order = db.prepare('SELECT coalesce(max(sort_order), -1) + 1 n FROM series').get().n;
  db.prepare('INSERT INTO series (id, title, description, sort_order, created_at, updated_at) VALUES (?,?,?,?,?,?)')
    .run(id, String(req.body?.title || 'سلسلة جديدة'), String(req.body?.description || ''), order, ts, ts);
  res.status(201).json(db.prepare('SELECT * FROM series WHERE id=?').get(id));
});
app.patch('/api/series/:id', (req, res) => {
  const s = db.prepare('SELECT * FROM series WHERE id=?').get(req.params.id);
  if (!s) return res.status(404).json({ error: 'not found' });
  db.prepare('UPDATE series SET title=?, description=?, sort_order=?, updated_at=? WHERE id=?')
    .run(req.body?.title ?? s.title, req.body?.description ?? s.description,
      req.body?.sort_order ?? s.sort_order, now(), s.id);
  res.json(db.prepare('SELECT * FROM series WHERE id=?').get(s.id));
});
app.delete('/api/series/:id', (req, res) => {
  if (!confirmed(req, res)) return;
  db.prepare('DELETE FROM series WHERE id=?').run(req.params.id); /* ON DELETE CASCADE removes links only */
  res.json({ ok: true });
});
app.put('/api/series/:id/items', (req, res) => {
  const series = db.prepare('SELECT id FROM series WHERE id=?').get(req.params.id);
  if (!series) return res.status(404).json({ error: 'series not found' });
  const raw = Array.isArray(req.body?.lecture_ids) ? req.body.lecture_ids : [];
  const ids = [...new Set(raw.map(String))];
  const exists = db.prepare('SELECT id FROM lectures WHERE id=?');
  for (const lid of ids) if (!exists.get(lid)) return res.status(400).json({ error: `مادة غير موجودة: ${lid}` });
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM series_items WHERE series_id=?').run(req.params.id);
    const ins = db.prepare('INSERT OR IGNORE INTO series_items (series_id, lecture_id, sort_order) VALUES (?,?,?)');
    ids.forEach((lid, i) => ins.run(req.params.id, lid, i));
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); return res.status(500).json({ error: e.message }); }
  res.json({ ok: true, count: ids.length });
});

/* ---------- global search ---------- */
/* Group adjacent ranked segments into coherent time windows (<=5s gap or <=5 cues). */
function buildWindows(segs, maxGapMs = 5000, maxCues = 5) {
  const byLecture = new Map();
  for (const s of segs) {
    if (!byLecture.has(s.lecture_id)) byLecture.set(s.lecture_id, []);
    byLecture.get(s.lecture_id).push(s);
  }
  const windows = [];
  for (const [lecture_id, list] of byLecture) {
    list.sort((a, b) => a.start_ms - b.start_ms);
    let cur = null;
    for (const s of list) {
      const adjacent = cur && (s.start_ms - cur.end_ms <= maxGapMs) && cur.segment_idxs.length < maxCues;
      if (adjacent) {
        cur.end_ms = Math.max(cur.end_ms, s.end_ms);
        cur.segment_idxs.push(s.segment_ref);
        cur.text += '\n' + s.text;
        cur.rank = Math.min(cur.rank, s.rank);
      } else {
        if (cur) windows.push(cur);
        cur = {
          lecture_id, lecture_title: s.lecture_title,
          start_ms: s.start_ms, end_ms: s.end_ms,
          start_sec: s.start_sec, end_sec: s.end_sec,
          segment_idxs: [s.segment_ref], text: s.text,
          rank: s.rank, score: s.rank, source_type: 'window',
        };
      }
    }
    if (cur) windows.push(cur);
  }
  return windows.sort((a, b) => a.rank - b.rank);
}
app.get('/api/search', (req, res) => {
  const result = search(req.query.q, { type: req.query.type || 'all' });
  const segs = searchSegments(req.query.q, { limit: 40 });
  const bestByLecture = new Map();
  for (const s of segs) if (!bestByLecture.has(s.lecture_id)) bestByLecture.set(s.lecture_id, s);
  const enrich = result.lectures.map(l => {
    const hit = bestByLecture.get(l.id);
    return { ...serializeLecture(l), hit_sec: hit ? hit.start_sec : null, hit_text: hit?.text || l.snippet || '' };
  });
  res.json({
    lectures: enrich,
    notes: result.notes.map(serializeNote),
    segments: segs.map(s => ({ ...s, start_sec: +s.start_sec.toFixed(3), end_sec: +s.end_sec.toFixed(3) })),
  });
});
app.get('/api/search/windows', (req, res) => {
  const segs = searchSegments(req.query.q, { limit: Number(req.query.limit) || 40 });
  const windows = buildWindows(segs).slice(0, Number(req.query.top) || 12).map(w => ({
    ...w, start_sec: +(w.start_ms / 1000).toFixed(3), end_sec: +(w.end_ms / 1000).toFixed(3),
  }));
  res.json({ windows });
});

/* ---------- jobs & archive portability ---------- */
app.get('/api/queue', (_req, res) => res.json(jobQueue.summary()));
app.get('/api/jobs', (req, res) => {
  const { status, kind, q, sort } = req.query;
  const lim = Math.min(200, Math.max(1, Number(req.query.limit) || 200));
  let rows = db.prepare(`SELECT j.*, l.title AS lecture_title
    FROM jobs j LEFT JOIN lectures l ON l.id=j.lecture_id
    ORDER BY j.created_at DESC LIMIT 200`).all();
  if (status && status !== 'all') {
    rows = rows.filter(j => status === 'active'
      ? ['queued', 'running', 'paused'].includes(j.status) : j.status === status);
  }
  if (kind && kind !== 'all') rows = rows.filter(j => j.kind === kind);
  if (q) {
    const needle = String(q).trim().toLowerCase();
    rows = rows.filter(j => [j.lecture_title, j.message, j.error, j.kind, j.status, j.id]
      .some(v => String(v || '').toLowerCase().includes(needle)));
  }
  if (sort === 'oldest') rows.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  else if (sort === 'progress') rows.sort((a, b) => (b.progress || 0) - (a.progress || 0));
  else if (sort === 'title') rows.sort((a, b) => String(a.lecture_title || '').localeCompare(String(b.lecture_title || ''), 'ar'));
  else rows.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  res.json(rows.slice(0, lim));
});
app.post('/api/jobs/:id/pause', (req, res) => {
  const ok = jobQueue.pause(req.params.id);
  if (!ok) return res.status(409).json({ error: 'لا يمكن إيقاف هذه المهمة مؤقتاً' });
  res.json({ ok: true, status: 'paused' });
});
app.post('/api/jobs/:id/resume', (req, res) => {
  const ok = jobQueue.resume(req.params.id, makeTask);
  if (!ok) return res.status(409).json({ error: 'لا يمكن استئناف هذه المهمة' });
  res.json({ ok: true, status: 'queued' });
});
app.post('/api/jobs/:id/stop', (req, res) => {
  const ok = jobQueue.stop(req.params.id);
  if (!ok) return res.status(404).json({ error: 'المهمة غير موجودة' });
  res.json({ ok: true, status: 'cancelled' });
});
app.delete('/api/jobs/:id', (req, res) => {
  if (!confirmed(req, res)) return;
  const ok = jobQueue.remove(req.params.id);
  if (!ok) return res.status(404).json({ error: 'المهمة غير موجودة' });
  res.json({ ok: true, removed: req.params.id });
});
app.get('/api/jobs/:id', (req, res) => {
  const job = db.prepare(`SELECT j.*, l.title AS lecture_title FROM jobs j LEFT JOIN lectures l ON l.id=j.lecture_id WHERE j.id=?`).get(req.params.id);
  if (!job) return res.status(404).json({ error: 'job not found' });
  let result_json = null;
  try { result_json = job.result_json ? JSON.parse(job.result_json) : null; } catch {}
  res.json({ ...job, result_json });
});
app.get('/api/archive/export', async (_req, res) => {
  try {
    const out = path.join(exporters.BACKUPS_DIR, `huwayni-archive-${new Date().toISOString().slice(0, 10)}.zip`);
    await exporters.exportArchiveZip(out);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(out))}`);
    fs.createReadStream(out).pipe(res);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/archive/import', async (req, res) => {
  const tmp = path.join(DATA_DIR, `import-${Date.now()}.zip`);
  try {
    await new Promise((resolve, reject) => {
      const out = fs.createWriteStream(tmp);
      req.pipe(out);
      out.on('finish', resolve); out.on('error', reject); req.on('error', reject);
    });
    const result = await exporters.importArchiveZip(tmp, req.query.mode === 'replace' ? 'replace' : 'merge');
    res.json(result);
  } catch (e) { res.status(400).json({ error: e.message }); }
  finally { try { fs.unlinkSync(tmp); } catch {} }
});

/* static client */
const CLIENT_DIST = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(CLIENT_DIST)) app.use(express.static(CLIENT_DIST));
app.use((err, _req, res, _next) => {
  console.error('API error:', err.message);
  res.status(500).json({ error: err.message || 'internal error' });
});

/* Boot recovery (async, non-blocking): clear stale jobs, repair media metadata, rebuild FTS5. */
(async () => {
  const ts = now();
  db.prepare("UPDATE jobs SET status='error', message='interrupted by restart', error='interrupted by restart', updated_at=? WHERE status IN ('queued','running')")
    .run(ts);
  const missingAudio = db.prepare("SELECT id FROM lectures WHERE media_state='full' AND (audio_path IS NULL OR audio_path='')").all();
  for (const { id } of missingAudio) {
    const audioPath = path.join(DATA_DIR, 'media', id, 'audio.opus');
    if (fs.existsSync(audioPath)) {
      db.prepare('UPDATE lectures SET audio_path=?, updated_at=? WHERE id=?').run(audioPath, ts, id);
    }
  }
  const missingDuration = db.prepare('SELECT * FROM lectures WHERE duration_sec = 0 OR duration_sec IS NULL').all();
  for (const lec of missingDuration) {
    const src = (lec.audio_path && fs.existsSync(lec.audio_path)) ? lec.audio_path : lec.original_path;
    if (!src || !fs.existsSync(src)) continue;
    const dur = await pipeline.ffprobeDuration(src);
    if (dur > 0) db.prepare('UPDATE lectures SET duration_sec=?, updated_at=? WHERE id=?').run(dur, ts, lec.id);
  }
  rebuildSearchIndex();
})().catch(e => console.error('boot recovery failed:', e.message));

app.listen(PORT, '127.0.0.1', () => console.log(`أرشيف الشيخ أبو إسحاق الحويني – رحمه الله API on http://127.0.0.1:${PORT}`));
