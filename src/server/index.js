'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const {
  db, DATA_DIR, now, uid, getLecture, listLectures, getTextState, getSegments,
  getNotes, getSeries, search, searchSegments, getSetting, setSetting, rebuildSearchIndex,
} = require('./db');
const {
  normalizeArabic, sha256Text, loadOrCreateMasterKey, signSession, verifySession, SESSION_TTL_MS,
} = require('./crypto');
const nim = require('./nim');
const pipeline = require('./pipeline');
const jobQueue = require('./queue');
const exporters = require('./exporters');

const app = express();
const PORT = Number(process.env.PORT || 3780);
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const COVERS_DIR = path.join(DATA_DIR, 'covers');
const CLIENT_DIST = path.join(__dirname, '..', 'client', 'dist');
const DATA_REAL = fs.realpathSync(DATA_DIR);
const MASTER_KEY = loadOrCreateMasterKey(DATA_DIR);
const SESSION_COOKIE = 'ha_session';
const MAX_CHUNK_BYTES = 8 * 1024 * 1024;
const MAX_IMPORT_BYTES = 2 * 1024 * 1024 * 1024;
const ALLOWED_ORIGIN_HOSTS = new Set(['127.0.0.1:3780', 'localhost:3780', 'mohamedadel.cfd']);
const MEDIA_MIME = {
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg', '.flac': 'audio/flac', '.aac': 'audio/aac',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime', '.avi': 'video/x-msvideo',
};
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(COVERS_DIR, { recursive: true });

/* ---------- path containment ---------- */
function isInsideData(abs) {
  const rel = path.relative(DATA_REAL, abs);
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}
/** Resolve + realpath containment check against DATA_DIR; throws 403 on escape or symlink out. */
function assertWithinData(target) {
  /* Anchor cwd-relative DB paths inside DATA_DIR so a tampered row cannot reach server cwd. */
  const abs = path.isAbsolute(String(target || '')) ? path.resolve(target) : path.resolve(DATA_DIR, String(target || ''));
  if (!isInsideData(abs)) throw Object.assign(new Error('path outside data directory'), { status: 403 });
  let cur = abs;
  while (!fs.existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  const realAncestor = fs.realpathSync(cur);
  if (realAncestor !== DATA_REAL && !isInsideData(realAncestor))
    throw Object.assign(new Error('path outside data directory'), { status: 403 });
  if (cur === abs) {
    if (!isInsideData(realAncestor)) throw Object.assign(new Error('path outside data directory'), { status: 403 });
    return realAncestor;
  }
  const rebuilt = path.join(realAncestor, path.relative(cur, abs));
  if (!isInsideData(rebuilt)) throw Object.assign(new Error('path outside data directory'), { status: 403 });
  return rebuilt;
}
function withinDataOrNull(target) {
  try { return assertWithinData(target); } catch { return null; }
}
function mediaMimeFor(file) {
  return MEDIA_MIME[path.extname(String(file || '')).toLowerCase()] || 'application/octet-stream';
}
function finiteNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}
function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

/* ---------- signed session cookie & CSRF ---------- */
function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
  }
  return out;
}
function lockEpoch() {
  /* Salt prefix from lock_hash rotates on every passphrase change/unlock/re-lock. */
  return String(getSetting('lock_hash', '') || '').slice(0, 32);
}
function hasValidSession(req) {
  return verifySession(parseCookies(req.headers.cookie)[SESSION_COOKIE], MASTER_KEY, lockEpoch());
}
function isHttpsReq(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return !!req.secure || proto === 'https';
}
function setSessionCookie(req, res) {
  const parts = [
    `${SESSION_COOKIE}=${signSession(MASTER_KEY, SESSION_TTL_MS, lockEpoch())}`,
    'Path=/', 'HttpOnly', 'SameSite=Strict',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (isHttpsReq(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}
function rotateSessionCookie(req, res) {
  /* Issue a cookie for the new lock epoch (or clear it when unlocking). */
  if (getSetting('lock_hash')) setSessionCookie(req, res);
  else clearSessionCookie(req, res);
}
function clearSessionCookie(req, res) {
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=0'];
  if (isHttpsReq(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

/* Conservative CSP: allows local bundle + exact hash of inline index.html script (PWA install), never inline eval. */
function inlineScriptHashes() {
  try {
    const html = fs.readFileSync(path.join(CLIENT_DIST, 'index.html'), 'utf8');
    return [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
      .map(m => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`);
  } catch { return []; }
}
let cspCache = { mtime: -1, value: '' };
function currentCsp() {
  let mtime = 0;
  try { mtime = fs.statSync(path.join(CLIENT_DIST, 'index.html')).mtimeMs; } catch {}
  if (mtime !== cspCache.mtime) {
    cspCache = {
      mtime,
      value: [
        "default-src 'self'",
        `script-src 'self' ${inlineScriptHashes().join(' ')}`.trim(),
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "media-src 'self' blob:",
        "font-src 'self' data:",
        "connect-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "frame-ancestors 'self'",
        "form-action 'self'",
      ].join('; '),
    };
  }
  return cspCache.value;
}
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', currentCsp());
  next();
});
app.use(express.json({ limit: '4mb' }));
app.use((req, res, next) => {
  if (!req.path.startsWith('/api/') || !['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (!origin) return next();
  let host;
  try { host = new URL(origin).host; } catch { return res.status(403).json({ error: 'forbidden origin' }); }
  const reqHost = String(req.headers.host || '');
  if (host === reqHost || ALLOWED_ORIGIN_HOSTS.has(host) || host === 'mohamedadel.cfd') return next();
  return res.status(403).json({ error: 'forbidden origin' });
});

/* In-memory per-IP sliding-window limiter (no new deps). */
const rateBuckets = new Map();
function rateLimit(key, max, windowMs) {
  return (req, res, next) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const k = `${key}:${ip}`;
    const nowMs = Date.now();
    let hits = (rateBuckets.get(k) || []).filter(t => nowMs - t < windowMs);
    if (hits.length >= max) {
      rateBuckets.set(k, hits);
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((windowMs - (nowMs - hits[0])) / 1000))));
      return res.status(429).json({ error: 'too many requests' });
    }
    hits.push(nowMs);
    rateBuckets.set(k, hits);
    if (rateBuckets.size > 5000) {
      for (const [bk, arr] of rateBuckets) if (!arr.length || nowMs - arr[arr.length - 1] > windowMs) rateBuckets.delete(bk);
    }
    next();
  };
}
const verifyRate = rateLimit('lock-verify', 10, 5 * 60 * 1000);
const lockRate = rateLimit('settings-lock', 5, 5 * 60 * 1000);
const aiRate = rateLimit('ai', 20, 60 * 1000);
const exportRate = rateLimit('archive-export', 5, 60 * 1000);
const uploadInitRate = rateLimit('upload-init', 60, 60 * 1000);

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
  const safe = withinDataOrNull(file);
  if (!safe || !fs.existsSync(safe)) return res.status(404).json({ error: 'image not found' });
  const ext = path.extname(safe).toLowerCase();
  const mime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }[ext] || 'application/octet-stream';
  res.setHeader('Content-Type', mime);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  fs.createReadStream(safe).pipe(res);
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
    tags: Array.isArray(JSON.parse(lec.tags_json || '[]')) ? JSON.parse(lec.tags_json || '[]') : [],
    playback_prefs: JSON.parse(lec.playback_prefs_json || '{}'),
    silence_gaps: JSON.parse(lec.silence_gaps_json || '[]'),
    has_audio: !!(withinDataOrNull(lec.audio_path) && fs.existsSync(withinDataOrNull(lec.audio_path))),
    has_original: !!(withinDataOrNull(lec.original_path) && fs.existsSync(withinDataOrNull(lec.original_path))),
    cover_sheikh: lec.cover_sheikh || '',
    has_manual_cover: !!(withinDataOrNull(lec.cover_path) && fs.existsSync(withinDataOrNull(lec.cover_path))),
    cover_url: (() => {
      const cp = withinDataOrNull(lec.cover_path);
      if (cp && fs.existsSync(cp)) {
        const mt = Math.floor(fs.statSync(cp).mtimeMs);
        return `/api/lectures/${lec.id}/cover?v=${mt}`;
      }
      const sh = (lec.cover_sheikh || '').trim();
      if (sh && getSheikhCovers()[sh]) return sheikhUrl(getSheikhCovers()[sh]);
      return null;
    })(),
  };
  delete out.tags_json; delete out.playback_prefs_json; delete out.silence_gaps_json;
  /* Never expose host filesystem layout in API responses. */
  delete out.original_path; delete out.audio_path; delete out.cover_path; delete out.original_mime;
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
  const parsed = JSON.parse(n.tags_json || '[]');
  const out = { ...n, tags: Array.isArray(parsed) ? parsed : [] };
  delete out.tags_json;
  return out;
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
/** Never follow symlinks or touch anything outside DATA_DIR even if a DB path was tampered with. */
function removeWithinData(target, removed) {
  let abs;
  try { abs = assertWithinData(target); } catch { return; }
  if (abs === DATA_REAL) return;
  let stat;
  try { stat = fs.lstatSync(abs); } catch { return; }
  if (stat.isSymbolicLink()) return;
  if (stat.isDirectory()) {
    for (const name of fs.readdirSync(abs)) removeWithinData(path.join(abs, name), removed);
    fs.rmdirSync(abs);
  } else {
    fs.unlinkSync(abs);
    removed.push(path.relative(DATA_REAL, abs));
  }
}

/* ---------- health & settings ---------- */
app.get('/api/health', (req, res) => res.json({
  ok: true, app: 'huwayni-archive', time: now(),
  locked: !!getSetting('lock_hash'), authenticated: hasValidSession(req),
}));
function deriveLock(pass, salt) { return crypto.scryptSync(String(pass), salt, 32).toString('hex'); }
function lockMatches(stored, pass) {
  const [salt, hash] = String(stored || '').split(':');
  const expected = Buffer.from(hash || '', 'hex');
  if (!salt || expected.length !== 32) return false;
  const actual = Buffer.from(deriveLock(pass, salt), 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}
app.post('/api/lock/verify', verifyRate, (req, res) => {
  if (!lockMatches(getSetting('lock_hash'), req.body?.passphrase || ''))
    return res.json({ ok: false });
  setSessionCookie(req, res);
  res.json({ ok: true });
});

/* Auth middleware on all /api/* except health and lock/verify (registered above). */
app.use('/api', (req, res, next) => {
  if (getSetting('lock_hash') && !hasValidSession(req))
    return res.status(401).json({ error: 'unauthorized' });
  next();
});

app.put('/api/settings/lock', lockRate, (req, res) => {
  if (getSetting('lock_hash') && !hasValidSession(req))
    return res.status(401).json({ error: 'unauthorized' });
  const pass = String(req.body?.passphrase || '');
  if (pass.length < 4 || pass.length > 256) return res.status(400).json({ error: 'passphrase length must be 4-256' });
  const salt = crypto.randomBytes(16).toString('hex');
  setSetting('lock_hash', `${salt}:${deriveLock(pass, salt)}`);
  rotateSessionCookie(req, res);
  res.json({ ok: true, locked: true });
});
app.delete('/api/settings/lock', lockRate, (req, res) => {
  if (!lockMatches(getSetting('lock_hash'), req.body?.passphrase || ''))
    return res.status(403).json({ error: 'passphrase mismatch' });
  db.prepare("DELETE FROM settings WHERE key='lock_hash'").run();
  clearSessionCookie(req, res);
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
  catch (e) { res.status(502).json({ error: nim.safeError(e) }); }
});
app.post('/api/nim/test', aiRate, async (req, res) => {
  const apiKey = req.body?.api_key ? String(req.body.api_key).trim() : nim.getStoredKey();
  const model = req.body?.model ? String(req.body.model).trim() : nim.getStoredModel();
  res.json(await nim.testConnection(apiKey, model));
});

/* ---------- resumable upload ---------- */
app.post('/api/uploads/init', uploadInitRate, (req, res) => {
  const filename = String(req.body?.filename || 'مادة').slice(0, 255);
  const total_size = Number(req.body?.total_size) || 0;
  if (total_size <= 0 || !Number.isSafeInteger(total_size)) return res.status(400).json({ error: 'total_size required' });
  const id = uid();
  db.prepare('INSERT INTO uploads (id, filename, total_size, received, status, created_at, updated_at) VALUES (?,?,?,0,\'open\',?,?)')
    .run(id, filename, total_size, now(), now());
  fs.writeFileSync(assertWithinData(path.join(UPLOAD_DIR, `${id}.part`)), '');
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
  if (!Number.isInteger(offset) || offset < 0) return res.status(400).json({ error: 'bad offset' });
  if (offset > up.received) return res.status(400).json({ error: 'offset ahead of received bytes' });
  if (offset > up.total_size) return res.status(400).json({ error: 'offset exceeds total_size' });
  let partPath;
  try { partPath = assertWithinData(path.join(UPLOAD_DIR, `${up.id}.part`)); }
  catch { return res.status(403).json({ error: 'forbidden path' }); }
  const chunks = [];
  let received = 0;
  let tooLarge = false;
  for await (const c of req) {
    received += c.length;
    /* Stop buffering immediately on cap breach, but drain the request so the 413 reaches the client. */
    if (received > MAX_CHUNK_BYTES) { tooLarge = true; continue; }
    chunks.push(c);
  }
  if (tooLarge) return res.status(413).json({ error: 'chunk too large' });
  if (offset + received > up.total_size) return res.status(413).json({ error: 'chunk exceeds total_size' });
  if (received > 0) {
    const fd = fs.openSync(partPath, 'r+');
    try { fs.writeSync(fd, Buffer.concat(chunks), 0, received, offset); }
    finally { fs.closeSync(fd); }
  }
  const newReceived = Math.max(up.received, offset + received);
  db.prepare('UPDATE uploads SET received=?, updated_at=? WHERE id=?').run(newReceived, now(), up.id);
  res.json({ id: up.id, received: newReceived, total_size: up.total_size });
});
app.post('/api/uploads/:id/complete', async (req, res) => {
  const up = db.prepare('SELECT * FROM uploads WHERE id=?').get(req.params.id);
  if (!up || up.status !== 'open') return res.status(404).json({ error: 'upload not open' });
  let partPath;
  try { partPath = assertWithinData(path.join(UPLOAD_DIR, `${up.id}.part`)); }
  catch { return res.status(403).json({ error: 'forbidden path' }); }
  if (!fs.existsSync(partPath) || fs.statSync(partPath).size !== up.total_size)
    return res.status(409).json({ error: 'upload incomplete', received: fs.existsSync(partPath) ? fs.statSync(partPath).size : 0 });
  /* Atomic claim: only one concurrent /complete may turn an open upload into a lecture. */
  const claim = db.prepare("UPDATE uploads SET status='done', updated_at=? WHERE id=? AND status='open'").run(now(), up.id);
  if (claim.changes !== 1) return res.status(409).json({ error: 'upload already completed' });
  const lectureId = uid();
  const rawExt = path.extname(up.filename).toLowerCase();
  const ext = MEDIA_MIME[rawExt] ? rawExt : '.bin';
  /* Derive MIME strictly from the whitelisted extension; never trust client-supplied req.body.mime. */
  const originalMime = MEDIA_MIME[ext] || '';
  const mediaDir = assertWithinData(path.join(DATA_DIR, 'media', lectureId));
  fs.mkdirSync(mediaDir, { recursive: true });
  const originalPath = assertWithinData(path.join(mediaDir, `original${ext}`));
  try {
    fs.renameSync(partPath, originalPath);
    const title = String(req.body?.title || '').trim();
    const ts = now();
    db.prepare(`INSERT INTO lectures (id, title, description, category, tags_json, media_state,
      original_path, original_mime, duration_sec, last_position_sec, created_at, updated_at)
      VALUES (?, ?, '', '', '[]', 'full', ?, ?, 0, 0, ?, ?)`)
      .run(lectureId, title || path.basename(up.filename, ext), originalPath, originalMime, ts, ts);
    const jobId = pipeline.makeJob(lectureId, 'transcribe');
    res.json({ lectureId, jobId, status: 'processing' });
    enqueueJob(jobId)
      .then(() => rebuildSearchIndex())
      .catch(err => console.error('pipeline error', lectureId, err.message));
  } catch (e) {
    db.prepare("UPDATE uploads SET status='open' WHERE id=?").run(up.id);
    throw e;
  }
});
app.delete('/api/uploads/:id', (req, res) => {
  const up = db.prepare('SELECT * FROM uploads WHERE id=?').get(req.params.id);
  if (!up) return res.status(404).json({ error: 'not found' });
  try { fs.unlinkSync(assertWithinData(path.join(UPLOAD_DIR, `${up.id}.part`))); } catch {}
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
      JSON.stringify(Array.isArray(tags) ? tags : JSON.parse(lec.tags_json || '[]')), sheikh, now(), lec.id);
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
  fs.writeFileSync(assertWithinData(path.join(COVERS_DIR, file)), req.body);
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
  removeWithinData(path.join(COVERS_DIR, path.basename(file)), []);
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
  const oldCover = lec.cover_path;
  const file = assertWithinData(path.join(COVERS_DIR, `lec-${lec.id}-${uid()}${type[1]}`));
  fs.writeFileSync(file, req.body);
  db.prepare('UPDATE lectures SET cover_path=?, updated_at=? WHERE id=?').run(file, now(), lec.id);
  if (oldCover) removeWithinData(oldCover, []);
  res.json(serializeLecture(getLecture(lec.id)));
});
app.delete('/api/lectures/:id/cover', (req, res) => {
  if (!confirmed(req, res)) return;
  const lec = getLecture(req.params.id);
  if (!lec) return res.status(404).json({ error: 'not found' });
  db.prepare('UPDATE lectures SET cover_path=NULL, updated_at=? WHERE id=?').run(now(), lec.id);
  if (lec.cover_path) removeWithinData(lec.cover_path, []);
  res.json(serializeLecture(getLecture(lec.id)));
});
app.delete('/api/lectures/:id', (req, res) => {
  if (!confirmed(req, res)) return;
  const lec = getLecture(req.params.id);
  if (!lec) return res.status(404).json({ error: 'not found' });
  /* Stop queued/running/paused ASR jobs for this lecture first so an in-flight pipeline
     cannot recreate media/transcript files after deletion. */
  for (const { id: jobId } of db.prepare("SELECT id FROM jobs WHERE lecture_id=? AND status IN ('queued','running','paused')").all(lec.id))
    jobQueue.stop(jobId);
  db.prepare("UPDATE jobs SET status='error', error='lecture deleted', updated_at=? WHERE lecture_id=? AND status IN ('queued','running')")
    .run(now(), lec.id);
  const removed = [];
  try {
    /* ON DELETE CASCADE clears text_state, text_revisions, sync_segments,
       sync_revisions, notes and series_items; jobs + FTS are cleaned below. */
    db.exec('BEGIN');
    db.prepare('DELETE FROM jobs WHERE lecture_id=?').run(lec.id);
    db.prepare('DELETE FROM lectures WHERE id=?').run(lec.id);
    /* ON DELETE CASCADE removes series_items links; re-sequence contiguous sort_order. */
    const updOrder = db.prepare('UPDATE series_items SET sort_order=? WHERE series_id=? AND lecture_id=?');
    for (const { series_id } of db.prepare('SELECT DISTINCT series_id FROM series_items').all()) {
      const items = db.prepare('SELECT lecture_id FROM series_items WHERE series_id=? ORDER BY sort_order, lecture_id').all(series_id);
      items.forEach((it, i) => updOrder.run(i, series_id, it.lecture_id));
    }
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
  const pos = Math.min(Math.max(0, Number(req.body?.position_sec) || 0),
    lec.duration_sec > 0 ? lec.duration_sec : Infinity);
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
  let original = lec.original_path, audio = lec.audio_path;
  const stale = [];
  if (state === 'audio_only' && original) { stale.push(original); original = null; }
  if (state === 'text_only') {
    if (original) stale.push(original);
    if (audio) stale.push(audio);
    original = null; audio = null;
  }
  /* Update DB first, then unlink old files best-effort with containment. */
  db.prepare('UPDATE lectures SET media_state=?, original_path=?, audio_path=?, updated_at=? WHERE id=?')
    .run(state, original, audio, now(), lec.id);
  for (const p of stale) removeWithinData(p, []);
  res.json(serializeLecture(getLecture(lec.id)));
});
app.get('/api/lectures/:id/media', (req, res) => {
  const lec = getLecture(req.params.id);
  if (!lec) return res.status(404).json({ error: 'not found' });
  const wantAudio = req.query.kind === 'audio' || lec.media_state === 'audio_only';
  const raw = lec.media_state === 'text_only' ? null : (wantAudio ? lec.audio_path : (lec.original_path || lec.audio_path));
  const file = withinDataOrNull(raw);
  if (!file || !fs.existsSync(file)) return res.status(404).json({ error: 'media unavailable' });
  const size = fs.statSync(file).size;
  /* Always derive Content-Type from the extension; never echo stored original_mime. */
  const mime = mediaMimeFor(file);
  const disposition = `attachment; filename="media${path.extname(file).toLowerCase()}"; filename*=UTF-8''${encodeURIComponent(path.basename(file))}`;
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
    let start, end;
    if (!m || (!m[1] && !m[2])) {
      return res.status(416).set({ 'Content-Range': `bytes */${size}`, 'Accept-Ranges': 'bytes' })
        .json({ error: 'range not satisfiable' });
    }
    if (!m[1]) {
      const suffix = Number(m[2]);
      if (!Number.isSafeInteger(suffix) || suffix <= 0 || size === 0)
        return res.status(416).set({ 'Content-Range': `bytes */${size}`, 'Accept-Ranges': 'bytes' })
          .json({ error: 'range not satisfiable' });
      start = Math.max(0, size - suffix);
      end = size - 1;
    } else {
      start = Number(m[1]);
      end = m[2] ? Number(m[2]) : size - 1;
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size || size === 0)
      return res.status(416).set({ 'Content-Range': `bytes */${size}`, 'Accept-Ranges': 'bytes' })
        .json({ error: 'range not satisfiable' });
    end = Math.min(end, size - 1);
    res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${size}`,
      'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Content-Type': mime,
      'Content-Disposition': disposition });
    fs.createReadStream(file, { start, end }).pipe(res);
  } else {
    res.writeHead(200, { 'Content-Length': size, 'Accept-Ranges': 'bytes', 'Content-Type': mime,
      'Content-Disposition': disposition });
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
    if (!['json', 'srt', 'vtt'].includes(f)) return res.status(400).json({ error: 'unknown format' });
    /* Serve the canonical generated file verbatim so generated_at never drifts from disk. */
    const canonical = path.join(DATA_DIR, 'media', req.params.id, `transcript.${f}`);
    const body = fs.existsSync(canonical) ? fs.readFileSync(canonical, 'utf8')
      : (f === 'json' ? JSON.stringify(exporters.buildSyncDocument(req.params.id), null, 2)
        : f === 'srt' ? exporters.buildSrt(req.params.id) : exporters.buildVtt(req.params.id));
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
app.post('/api/lectures/:id/ai/format', aiRate, async (req, res) => {
  try {
    const ts = getTextState(req.params.id);
    const r = await nim.suggestFormat(ts.raw_text);
    if (r.ok) {
      db.prepare('UPDATE text_state SET formatted_text=? WHERE lecture_id=?').run(r.text, req.params.id);
      rebuildSearchIndex();
    }
    res.json(r);
  } catch (e) { res.status(502).json({ error: nim.safeError(e) }); }
});
app.post('/api/lectures/:id/ai/metadata', aiRate, async (req, res) => {
  try {
    const lec = getLecture(req.params.id);
    const r = await nim.suggestMetadata({ filename: path.basename(lec.original_path || ''), text: getTextState(lec.id).raw_text.slice(0, 4000) });
    res.json(r);
  } catch (e) { res.status(502).json({ error: nim.safeError(e) }); }
});

/* ---------- notes ---------- */
app.get('/api/notes', (req, res) => {
  const notes = (req.query.lecture_id ? getNotes(req.query.lecture_id) : getNotes()).map(serializeNote);
  res.json(notes);
});
app.post('/api/notes', (req, res) => {
  const lec = req.body?.lecture_id != null ? getLecture(String(req.body.lecture_id)) : null;
  if (!lec) return res.status(404).json({ error: 'lecture not found' });
  const start = Math.max(0, finiteNumber(req.body?.start_sec, 0));
  const end = Math.max(start + 0.2, finiteNumber(req.body?.end_sec, start + 1));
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
  const start = req.body?.start_sec !== undefined
    ? Math.max(0, finiteNumber(req.body.start_sec, n.start_sec)) : n.start_sec;
  const end = req.body?.end_sec !== undefined
    ? Math.max(start + 0.2, finiteNumber(req.body.end_sec, n.end_sec)) : n.end_sec;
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
app.post('/api/notes/:id/suggest', aiRate, async (req, res) => {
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
  } catch (e) { res.status(502).json({ error: nim.safeError(e) }); }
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
  const limit = clampInt(req.query.limit, 40, 1, 100);
  const top = clampInt(req.query.top, 12, 1, 30);
  const segs = searchSegments(req.query.q, { limit });
  const windows = buildWindows(segs).slice(0, top).map(w => ({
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
app.get('/api/archive/export', exportRate, async (_req, res) => {
  try {
    const out = path.join(exporters.BACKUPS_DIR, `huwayni-archive-${new Date().toISOString().slice(0, 10)}.zip`);
    await exporters.exportArchiveZip(out);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(out))}`);
    fs.createReadStream(out).pipe(res);
  } catch (e) { console.error('archive export error:', e.message); res.status(500).json({ error: 'internal error' }); }
});
app.post('/api/archive/import', async (req, res) => {
  const mode = req.query.mode === 'replace' ? 'replace' : 'merge';
  if (mode === 'replace' && !confirmed(req, res)) return;
  const tmp = assertWithinData(path.join(DATA_DIR, `import-${Date.now()}-${uid()}.zip`));
  try {
    let total = 0;
    await new Promise((resolve, reject) => {
      let settled = false;
      const out = fs.createWriteStream(tmp);
      let tooLarge = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        out.destroy();
        reject(err);
      };
      req.on('data', c => {
        total += c.length;
        if (total > MAX_IMPORT_BYTES) { tooLarge = true; return; }
        if (!tooLarge && !out.write(c)) req.pause();
      });
      out.on('drain', () => req.resume());
      req.on('end', () => {
        if (settled) return;
        settled = true;
        out.end(() => tooLarge ? reject(Object.assign(new Error('archive too large'), { status: 413 })) : resolve());
      });
      out.on('error', fail);
      req.on('error', fail);
    });
    const fd = fs.openSync(tmp, 'r');
    const magic = Buffer.alloc(4);
    try { fs.readSync(fd, magic, 0, 4, 0); } finally { fs.closeSync(fd); }
    if (!magic.equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) && !magic.equals(Buffer.from([0x50, 0x4b, 0x05, 0x06])))
      return res.status(400).json({ error: 'invalid ZIP archive' });
    const result = await exporters.importArchiveZip(tmp, mode);
    res.json(result);
  } catch (e) { res.status(e.status || 400).json({ error: e.message }); }
  finally { try { fs.unlinkSync(tmp); } catch {} }
});

/* static client */
if (fs.existsSync(CLIENT_DIST)) app.use(express.static(CLIENT_DIST));
app.use((err, req, res, _next) => {
  const status = err.status || err.statusCode || (err.type === 'entity.too.large' ? 413 : 500);
  if (status >= 500) console.error('API error:', err.stack || err.message);
  else console.error('API request error:', req.method, req.path, err.message);
  const message = status === 413 ? 'payload too large'
    : status < 500 ? (err.message || 'bad request')
    : 'internal error';
  res.status(status).json({ error: message });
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
    const src = withinDataOrNull((lec.audio_path && withinDataOrNull(lec.audio_path)) ? lec.audio_path : lec.original_path);
    if (!src || !fs.existsSync(src)) continue;
    const dur = await pipeline.ffprobeDuration(src);
    if (dur > 0) db.prepare('UPDATE lectures SET duration_sec=?, updated_at=? WHERE id=?').run(dur, ts, lec.id);
  }
  rebuildSearchIndex();
})().catch(e => console.error('boot recovery failed:', e.message));

app.listen(PORT, '127.0.0.1', () => console.log(`أرشيف الشيخ أبو إسحاق الحويني – رحمه الله API on http://127.0.0.1:${PORT}`));
