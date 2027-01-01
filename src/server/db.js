'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { normalizeArabic } = require('./crypto');

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(__dirname, '..', '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'archive.sqlite');
fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS lectures (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  media_state TEXT NOT NULL DEFAULT 'full', -- full | audio_only | text_only
  original_path TEXT,
  audio_path TEXT,
  cover_path TEXT,
  cover_sheikh TEXT NOT NULL DEFAULT '',
  original_mime TEXT,
  duration_sec REAL NOT NULL DEFAULT 0,
  last_position_sec REAL NOT NULL DEFAULT 0,
  playback_prefs_json TEXT NOT NULL DEFAULT '{}',
  silence_gaps_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS text_state (
  lecture_id TEXT PRIMARY KEY REFERENCES lectures(id) ON DELETE CASCADE,
  raw_text TEXT NOT NULL DEFAULT '',
  formatted_text TEXT NOT NULL DEFAULT '',
  approved_text TEXT NOT NULL DEFAULT '',
  revision_no INTEGER NOT NULL DEFAULT 0,
  word_hash TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS text_revisions (
  id TEXT PRIMARY KEY,
  lecture_id TEXT NOT NULL REFERENCES lectures(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, -- raw | ai_format | manual | re_asr
  before_hash TEXT NOT NULL DEFAULT '',
  after_hash TEXT NOT NULL DEFAULT '',
  diff_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sync_segments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lecture_id TEXT NOT NULL REFERENCES lectures(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sync_lecture ON sync_segments(lecture_id, idx);
CREATE TABLE IF NOT EXISTS sync_revisions (
  id TEXT PRIMARY KEY,
  lecture_id TEXT NOT NULL REFERENCES lectures(id) ON DELETE CASCADE,
  diff_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  lecture_id TEXT NOT NULL REFERENCES lectures(id) ON DELETE CASCADE,
  start_sec REAL NOT NULL,
  end_sec REAL NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  category TEXT NOT NULL DEFAULT '',
  origin TEXT NOT NULL DEFAULT 'manual', -- manual | ai
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notes_lecture ON notes(lecture_id, start_sec);
CREATE TABLE IF NOT EXISTS series (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS series_items (
  series_id TEXT NOT NULL REFERENCES series(id) ON DELETE CASCADE,
  lecture_id TEXT NOT NULL REFERENCES lectures(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (series_id, lecture_id)
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  lecture_id TEXT,
  kind TEXT NOT NULL,
  status TEXT NOT NULL, -- queued | running | done | error
  progress REAL NOT NULL DEFAULT 0,
  message TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS uploads (
  id TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  total_size INTEGER NOT NULL,
  received INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open', -- open | done | cancelled
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE VIRTUAL TABLE IF NOT EXISTS fts_lectures USING fts5(
  title, description, tags, body, tokenize='trigram'
);
CREATE VIRTUAL TABLE IF NOT EXISTS fts_notes USING fts5(
  title, description, tags, category, body, tokenize='trigram'
);
CREATE VIRTUAL TABLE IF NOT EXISTS fts_segments USING fts5(
  lecture_id UNINDEXED, idx UNINDEXED, start_ms UNINDEXED, end_ms UNINDEXED, body, tokenize='trigram'
);
`);

/* Idempotent migrations for archives created before cover support. */
try { db.exec("ALTER TABLE lectures ADD COLUMN cover_path TEXT"); } catch {}
try { db.exec("ALTER TABLE lectures ADD COLUMN cover_sheikh TEXT NOT NULL DEFAULT ''"); } catch {}
try { db.exec('ALTER TABLE jobs ADD COLUMN result_json TEXT'); } catch {}
try { db.exec('ALTER TABLE jobs ADD COLUMN resume_json TEXT'); } catch {}


const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
const parseTags = (s) => {
  try { const v = JSON.parse(s || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
};
const likePattern = (norm) => `%${String(norm).replace(/[\\%_]/g, '\\$&')}%`;

function getSetting(key, fallback = '') {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}
function setSetting(key, value) {
  db.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
    .run(key, String(value), now());
}
function getLecture(id) {
  return db.prepare('SELECT * FROM lectures WHERE id = ?').get(id);
}
function listLectures(where = '', params = []) {
  return db.prepare(`SELECT * FROM lectures ${where} ORDER BY updated_at DESC`).all(...params);
}
function getTextState(lectureId) {
  return db.prepare('SELECT * FROM text_state WHERE lecture_id = ?').get(lectureId) || {
    lecture_id: lectureId, raw_text: '', formatted_text: '', approved_text: '', revision_no: 0, word_hash: '',
  };
}
function getSegments(lectureId) {
  return db.prepare('SELECT idx, start_ms, end_ms, text FROM sync_segments WHERE lecture_id = ? ORDER BY idx').all(lectureId);
}
function getNotes(lectureId = null) {
  return lectureId
    ? db.prepare('SELECT * FROM notes WHERE lecture_id = ? ORDER BY start_sec').all(lectureId)
    : db.prepare('SELECT * FROM notes ORDER BY created_at DESC').all();
}
function getSeries() {
  return db.prepare('SELECT * FROM series ORDER BY sort_order, created_at').all();
}

/** Consolidated search index: lectures (body + metadata) and notes. */
function rebuildSearchIndex() {
  /* All FTS deletes + inserts must be atomic: a failed rebuild must never leave an empty index. */
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('DELETE FROM fts_lectures; DELETE FROM fts_notes;');
    const lec = db.prepare('SELECT rowid, id, title, description, tags_json FROM lectures').all();
    const insLec = db.prepare('INSERT INTO fts_lectures (rowid, title, description, tags, body) VALUES (?, ?, ?, ?, ?)');
    for (const l of lec) {
      const ts = getTextState(l.id);
      const body = ts.approved_text || ts.formatted_text || ts.raw_text || getSegments(l.id).map(s => s.text).join(' ');
      insLec.run(l.rowid, normalizeArabic(l.title), normalizeArabic(l.description),
        normalizeArabic(parseTags(l.tags_json).join(' ')), normalizeArabic(body));
    }
    const notes = db.prepare('SELECT rowid, title, description, tags_json, category FROM notes').all();
    const insNote = db.prepare('INSERT INTO fts_notes (rowid, title, description, tags, category, body) VALUES (?, ?, ?, ?, ?, ?)');
    for (const n of notes) {
      const tags = normalizeArabic(parseTags(n.tags_json).join(' '));
      const desc = normalizeArabic(n.description);
      insNote.run(n.rowid, normalizeArabic(n.title), desc, tags, normalizeArabic(n.category),
        [n.title, n.description, tags, n.category].filter(Boolean).join(' ').normalize('NFC'));
    }
    /* Segment-level index: canonical time-aligned source, ranked by bm25(). */
    db.exec('DELETE FROM fts_segments;');
    const insSeg = db.prepare('INSERT INTO fts_segments (rowid, lecture_id, idx, start_ms, end_ms, body) VALUES (?, ?, ?, ?, ?, ?)');
    const allSegs = db.prepare('SELECT id, lecture_id, idx, start_ms, end_ms, text FROM sync_segments ORDER BY lecture_id, idx').all();
    for (const s of allSegs) {
      insSeg.run(s.id, s.lecture_id, s.idx, s.start_ms, s.end_ms, normalizeArabic(s.text));
    }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch {}
    throw e;
  }
}

/** Ranked segment retrieval with time coordinates; no linear scan over all segments. */
function searchSegments(q, { limit = 30 } = {}) {
  const raw = String(q || '').trim();
  if (!raw) return [];
  const norm = normalizeArabic(raw);
  const term = norm.replace(/["'*]/g, ' ').trim();
  const like = likePattern(norm);
  const base = `SELECT f.rowid AS segment_id, f.lecture_id, l.title AS lecture_title,
    f.idx, f.start_ms, f.end_ms, s.text, bm25(fts_segments, 0, 0, 0, 0, 1.0) AS rank
    FROM fts_segments f JOIN sync_segments s ON s.id = f.rowid
    JOIN lectures l ON l.id = f.lecture_id`;
  let rows = [];
  if (term.length >= 3) {
    rows = db.prepare(`${base} WHERE fts_segments MATCH ? ORDER BY rank LIMIT ?`).all(`"${term}"`, limit);
  }
  if (!rows.length) {
    rows = db.prepare(`${base} WHERE normalize_ar(s.text) LIKE ? ESCAPE '\\' ORDER BY f.lecture_id, f.idx LIMIT ?`)
      .all(like, limit);
    rows = rows.map(r => ({ ...r, rank: 0 }));
  }
  return rows.map(r => ({
    ...r, start_sec: r.start_ms / 1000, end_sec: r.end_ms / 1000,
    segment_ref: r.idx, source_type: 'segment',
  }));
}

/** FTS5 trigram requires >=3 chars; shorter queries fall back to LIKE. */
function search(q, { type = 'all', limit = 60 } = {}) {
  const raw = String(q || '').trim();
  if (!raw) return { lectures: [], notes: [] };
  const norm = normalizeArabic(raw);
  const term = norm.replace(/["'*]/g, ' ').trim();
  const like = likePattern(norm);
  let lectures = [];
  let notes = [];
  if (type === 'all' || type === 'lectures') {
    if (term.length >= 3) {
      lectures = db.prepare(`SELECT l.*, snippet(fts_lectures, 3, '«', '»', ' … ', 18) AS snippet
        FROM fts_lectures JOIN lectures l ON l.rowid = fts_lectures.rowid
        WHERE fts_lectures MATCH ? ORDER BY l.updated_at DESC LIMIT ?`).all(`"${term}"`, limit);
    }
    if (!lectures.length) {
      lectures = db.prepare(`SELECT l.*, substr(l.description, 1, 120) AS snippet FROM lectures l
        WHERE normalize_ar(l.title) LIKE ? ESCAPE '\\' OR normalize_ar(l.description) LIKE ? ESCAPE '\\' LIMIT ?`)
        .all(like, like, limit);
    }
  }
  if (type === 'all' || type === 'notes') {
    if (term.length >= 3) {
      notes = db.prepare(`SELECT n.*, snippet(fts_notes, 1, '«', '»', ' … ', 18) AS snippet
        FROM fts_notes JOIN notes n ON n.rowid = fts_notes.rowid
        WHERE fts_notes MATCH ? ORDER BY n.created_at DESC LIMIT ?`).all(`"${term}"`, limit);
    }
    if (!notes.length) {
      notes = db.prepare(`SELECT n.*, n.description AS snippet FROM notes n
        WHERE normalize_ar(n.title) LIKE ? ESCAPE '\\' OR normalize_ar(n.description) LIKE ? ESCAPE '\\' LIMIT ?`).all(like, like, limit);
    }
  }
  return { lectures, notes };
}
db.function('normalize_ar', { deterministic: true }, (v) => normalizeArabic(v));

module.exports = {
  db, DATA_DIR, DB_PATH, now, uid,
  getSetting, setSetting, getLecture, listLectures, getTextState,
  getSegments, getNotes, getSeries, rebuildSearchIndex, search, searchSegments,
};
