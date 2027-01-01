'use strict';
/*
 * R3 LIVE DATA INTEGRITY AUDITOR (read-only).
 * Snapshots live SQLite via VACUUM INTO a /tmp copy, then audits ONLY the copy
 * plus read-only filesystem inspection of DATA_DIR. Never writes to live DB,
 * live server, DATA_DIR, or configuration.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { normalizeArabic, wordFingerprint, sha256Text, decryptSecret } = require('../src/server/crypto');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const LIVE_DB = path.join(DATA_DIR, 'archive.sqlite');
const SNAP = `/tmp/huwayni-r3-snapshot-${process.pid}.sqlite`;
const ORIGIN = String(process.env.R3_ORIGIN || 'http://127.0.0.1:3780');
const HTTP_WHITELIST = ['/api/health', '/', '/app.js', '/app.css'];

const counts = {};
const anomalies = [];
let totalPass = 0, totalFail = 0;
function check(group, name, ok, detail = '') {
  counts[group] ||= { pass: 0, fail: 0, checks: [] };
  if (ok) counts[group].pass++; else { counts[group].fail++; anomalies.push(`[${group}] ${name}: ${detail}`); }
  counts[group].checks.push({ name, ok, detail });
  totalPass += ok ? 1 : 0;
  totalFail += ok ? 0 : 1;
  return ok;
}
function note(group, name, detail) { counts[group] ||= { pass: 0, fail: 0, checks: [] }; counts[group].checks.push({ name, note: detail }); }
const short = (s, n = 160) => String(s == null ? '' : s).slice(0, n);
const lecTitles = new Map();

function toSrtTime(ms) {
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000),
    s = Math.floor((ms % 60000) / 1000), x = Math.floor(ms % 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(x).padStart(3, '0')}`;
}
const toVttTime = ms => toSrtTime(ms).replace(',', '.');
function deepEq(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || !a || !b || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && deepEq(a[k], b[k]));
}
function withinData(p) {
  if (typeof p !== 'string' || !p) return null;
  const abs = path.isAbsolute(p) ? p : path.resolve(DATA_DIR, p);
  const rel = path.relative(fs.realpathSync(DATA_DIR), abs);
  if (rel === '' || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return null;
  return abs;
}
function sha256Stream(file) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.allocUnsafe(1 << 18);
  try { let n; while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n)); }
  finally { fs.closeSync(fd); }
  return h.digest('hex');
}
function firstBytes(file, n) {
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.alloc(n);
  try { const got = fs.readSync(fd, buf, 0, n, null); return buf.subarray(0, got); }
  finally { fs.closeSync(fd); }
}
const SECRET_PATTERNS = [
  /nvapi-[A-Za-z0-9_-]{20,}/, /sk-[A-Za-z0-9_-]{20,}/, /AIza[0-9A-Za-z_-]{30,}/,
  /ghp_[A-Za-z0-9]{30,}/, /-----BEGIN [A-Z ]+PRIVATE KEY-----/,
  /\bapi[_-]?key\s*[:=]\s*['"]?[A-Za-z0-9._-]{16,}/i,
];

async function main() {
  if (fs.existsSync(SNAP)) fs.unlinkSync(SNAP);
  const live = new DatabaseSync(LIVE_DB, { readOnly: true });
  let db;
  try {
    live.exec(`VACUUM INTO '${SNAP}'`);
  } finally { live.close(); }
  try {
    db = new DatabaseSync(SNAP, { readOnly: true });
    // ---------- GROUP 1: SQLite integrity & WAL ----------
    const g1 = '1_SQLite';
    const ic = db.prepare('PRAGMA integrity_check').all().map(r => r.integrity_check);
    check(g1, 'integrity_check', ic.length === 1 && ic[0] === 'ok', short(ic.join('; ')));
    const qc = db.prepare('PRAGMA quick_check').all().map(r => r.quick_check);
    check(g1, 'quick_check', qc.length === 1 && qc[0] === 'ok', short(qc.join('; ')));
    const fk = db.prepare('PRAGMA foreign_key_check').all();
    check(g1, 'foreign_key_check', fk.length === 0, `${fk.length} violations`);
    const fkEnabled = db.prepare('PRAGMA foreign_keys').get().foreign_keys;
    note(g1, 'foreign_keys_pragma_on_snapshot', fkEnabled);

    const liveDbSize = fs.statSync(LIVE_DB).size;
    const walPath = LIVE_DB + '-wal';
    const walSize = fs.existsSync(walPath) ? fs.statSync(walPath).size : 0;
    const pageBytes = db.prepare('PRAGMA page_size').get().page_size;
    const frameSize = pageBytes + 24;
    const walFrames = walSize >= 32 ? Math.floor((walSize - 32) / frameSize) : 0;
    note(g1, 'live_sizes', `DB=${liveDbSize} B (${(liveDbSize / 1048576).toFixed(2)} MiB), WAL=${walSize} B (${(walSize / 1048576).toFixed(2)} MiB), page=${pageBytes}, ~${walFrames} WAL frames, WAL/DB=${(walSize / liveDbSize).toFixed(2)}x`);
    check(g1, 'WAL_checkpoint_not_overdue', walSize <= liveDbSize * 2,
      `checkpoint overdue: WAL ${(walSize / 1048576).toFixed(2)} MiB vs DB ${(liveDbSize / 1048576).toFixed(2)} MiB (${(walSize / liveDbSize).toFixed(2)}x, ~${walFrames} WAL frames uncheckpointed; live checkpoint NOT run)`);

    const requiredTables = ['lectures', 'text_state', 'text_revisions', 'sync_segments', 'sync_revisions',
      'notes', 'series', 'series_items', 'jobs', 'uploads', 'settings', 'fts_lectures', 'fts_notes', 'fts_segments'];
    const rowCounts = {};
    for (const t of requiredTables) rowCounts[t] = db.prepare(`SELECT COUNT(*) AS c FROM "${t}"`).get().c;
    note(g1, 'table_row_counts', JSON.stringify(rowCounts));
    const allTables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r => r.name);
    check(g1, 'required_tables_exist', requiredTables.every(t => allTables.includes(t)), 'missing: ' + requiredTables.filter(t => !allTables.includes(t)).join(','));

    // ---------- GROUP 2: Referential & domain invariants ----------
    const g2 = '2_ReferentialDomain';
    const lectures = db.prepare('SELECT * FROM lectures ORDER BY id').all();
    const lectureIds = new Set(lectures.map(l => l.id));
    for (const l of lectures) lecTitles.set(l.id, l.title);
    const childTables = ['text_state', 'sync_segments', 'notes', 'series_items', 'sync_revisions', 'text_revisions'];
    for (const t of childTables) {
      const orphans = db.prepare(`SELECT DISTINCT lecture_id FROM "${t}" WHERE lecture_id IS NOT NULL AND lecture_id NOT IN (SELECT id FROM lectures)`).all();
      check(g2, `FK_${t}_lecture`, orphans.length === 0, `${orphans.length} orphan lecture_ids: ${orphans.map(o => o.lecture_id).join(',')}`);
    }
    const jobOrphans = db.prepare('SELECT id, lecture_id FROM jobs WHERE lecture_id IS NOT NULL AND lecture_id NOT IN (SELECT id FROM lectures)').all();
    check(g2, 'FK_jobs_lecture', jobOrphans.length === 0, `${jobOrphans.length} orphan jobs: ${jobOrphans.map(j => j.id).join(',')}`);
    const seriesOrphans = db.prepare('SELECT series_id, lecture_id FROM series_items WHERE series_id NOT IN (SELECT id FROM series)').all();
    check(g2, 'FK_series_items_series', seriesOrphans.length === 0, `${seriesOrphans.length} orphan series_items`);

    const allSegs = db.prepare('SELECT id, lecture_id, idx, start_ms, end_ms, text FROM sync_segments ORDER BY lecture_id, idx, id').all();
    const segByLec = new Map();
    for (const s of allSegs) { if (!segByLec.has(s.lecture_id)) segByLec.set(s.lecture_id, []); segByLec.get(s.lecture_id).push(s); }
    let idxGaps = 0, badTimes = 0, overlaps = 0, negStart = 0;
    const segFailExamples = [];
    for (const [lid, segs] of segByLec) {
      segs.forEach((s, i) => {
        if (s.idx !== i) { idxGaps++; if (segFailExamples.length < 6) segFailExamples.push(`${lid} idx=${s.idx} expected=${i}`); }
        if (!(Number.isFinite(s.start_ms) && Number.isFinite(s.end_ms) && s.end_ms > s.start_ms)) { badTimes++; if (segFailExamples.length < 6) segFailExamples.push(`${lid} idx=${s.idx} bad times ${s.start_ms}->${s.end_ms}`); }
        if (s.start_ms < 0) { negStart++; if (segFailExamples.length < 6) segFailExamples.push(`${lid} idx=${s.idx} start_ms<0`); }
        if (i > 0 && s.start_ms < segs[i - 1].end_ms) { overlaps++; if (segFailExamples.length < 6) segFailExamples.push(`${lid} idx=${s.idx} overlaps previous`); }
      });
    }
    check(g2, 'sync_segments_idx_contiguous', idxGaps === 0, `${idxGaps} gaps; ${short(segFailExamples.join('; '))}`);
    check(g2, 'sync_segments_timing_positive', badTimes === 0 && negStart === 0, `${badTimes} end<=start, ${negStart} negative start; ${short(segFailExamples.join('; '))}`);
    check(g2, 'sync_segments_monotonic_nonoverlap', overlaps === 0, `${overlaps} overlaps; ${short(segFailExamples.join('; '))}`);

    let posBad = 0;
    for (const l of lectures) {
      const pos = Number(l.last_position_sec), dur = Number(l.duration_sec);
      if (!(Number.isFinite(pos) && Number.isFinite(dur) && pos >= 0 && pos <= dur + 0.001)) {
        posBad++; anomalies.push(`[2_ReferentialDomain] last_position_sec outside [0,duration]: ${l.id} (${short(l.title, 60)}) pos=${pos} dur=${dur}`);
      }
    }
    check(g2, 'last_position_within_duration', posBad === 0, `${posBad}/${lectures.length} lectures out of range`);

    const allNotes = db.prepare('SELECT * FROM notes').all();
    let noteBad = 0;
    for (const n of allNotes) {
      const l = lectureIds.has(n.lecture_id) ? lectures.find(x => x.id === n.lecture_id) : null;
      if (!(n.start_sec <= n.end_sec && n.start_sec >= 0 && l && n.end_sec <= Number(l.duration_sec) + 0.001)) noteBad++;
    }
    check(g2, 'notes_range_within_duration', noteBad === 0, `${noteBad}/${allNotes.length} notes invalid`);

    const allSeriesItems = db.prepare('SELECT * FROM series_items ORDER BY series_id, sort_order').all();
    let sortBad = 0;
    const bySeries = new Map();
    for (const si of allSeriesItems) { if (!bySeries.has(si.series_id)) bySeries.set(si.series_id, []); bySeries.get(si.series_id).push(si); }
    for (const [sid, items] of bySeries) items.forEach((it, i) => { if (it.sort_order !== i) sortBad++; });
    check(g2, 'series_items_sort_order_contiguous', sortBad === 0, `${sortBad} misordered items in ${bySeries.size} series`);

    const tsRows = db.prepare('SELECT * FROM text_state ORDER BY lecture_id').all();
    let hashMismatch = 0, wordMismatch = 0, missingTs = 0;
    for (const l of lectures) {
      const ts = tsRows.find(t => t.lecture_id === l.id);
      if (!ts) { missingTs++; continue; }
      const expected = sha256Text(ts.approved_text);
      if (ts.word_hash !== expected) {
        hashMismatch++;
        anomalies.push(`[2_ReferentialDomain] word_hash != sha256(approved_text): ${l.id} (${short(l.title, 60)}) stored=${short(ts.word_hash, 12)} expected=${short(expected, 12)}`);
      }
      const fpRaw = wordFingerprint(ts.raw_text), fpApp = wordFingerprint(ts.approved_text);
      if (fpRaw.hash !== fpApp.hash) {
        wordMismatch++;
        anomalies.push(`[2_ReferentialDomain] C1/C2 verbatim violation wordFingerprint(raw)!=wordFingerprint(approved): ${l.id} (${short(l.title, 60)}) rawWords=${fpRaw.count} approvedWords=${fpApp.count}`);
      }
    }
    check(g2, 'text_state_present_for_all_lectures', missingTs === 0, `${missingTs} lectures without text_state`);
    check(g2, 'text_state_word_hash_matches_sha256_approved', hashMismatch === 0, `${hashMismatch}/${tsRows.length} mismatches`);
    check(g2, 'C1_C2_verbatim_wordFingerprint', wordMismatch === 0, `${wordMismatch}/${tsRows.length} lectures differ`);
    for (const l of lectures) {
      const ts = tsRows.find(t => t.lecture_id === l.id);
      if (!ts) continue;
      const a = wordFingerprint(ts.raw_text).words, b = wordFingerprint(ts.approved_text).words;
      if (a.join(' ') !== b.join(' ')) {
        const isPrefix = a.length > 0 && b.slice(0, a.length).join(' ') === a.join(' ');
        note(g2, 'C1_C2_diagnostic', `${l.id}: rawWords=${a.length} approvedWords=${b.length} raw_is_prefix_of_approved=${isPrefix}`);
      }
    }
    const dupTextGroups = new Map();
    for (const ts of tsRows) {
      const h = sha256Text(ts.approved_text);
      if (!dupTextGroups.has(h)) dupTextGroups.set(h, []);
      dupTextGroups.get(h).push(ts.lecture_id);
    }
    for (const ids of dupTextGroups.values()) if (ids.length > 1) note(g2, 'identical_approved_text_lectures', ids.join(', '));

    const revisions = db.prepare('SELECT * FROM text_revisions ORDER BY lecture_id, created_at, rowid').all();
    let revHashBad = 0, chainBreaks = 0;
    for (const r of revisions) {
      const ts = tsRows.find(t => t.lecture_id === r.lecture_id);
      if (!/^[a-f0-9]{64}$/.test(r.after_hash) || (r.before_hash && !/^[a-f0-9]{64}$/.test(r.before_hash))) revHashBad++;
      if (r.kind === 'raw' && r.after_hash !== sha256Text(ts?.raw_text || '')) revHashBad++;
      if (ts && r.after_hash === sha256Text(ts.approved_text)) { /* terminal revision ok */ }
    }
    for (const [lid, rs] of Object.entries(revisions.reduce((m, r) => ((m[r.lecture_id] ||= []).push(r), m), {}))) {
      for (let i = 1; i < rs.length; i++) {
        if (rs[i].before_hash !== rs[i - 1].after_hash) {
          chainBreaks++;
          anomalies.push(`[2_ReferentialDomain] text_revisions hash chain break: ${lid} (${short(lecTitles.get(lid), 60)}) rev#${i + 1} before=${short(rs[i].before_hash, 12)} prevAfter=${short(rs[i - 1].after_hash, 12)}`);
        }
      }
      const ts = tsRows.find(t => t.lecture_id === lid);
      if (ts && rs.length && rs[rs.length - 1].after_hash !== sha256Text(ts.approved_text)) {
        chainBreaks++;
        anomalies.push(`[2_ReferentialDomain] last text_revision after_hash != sha256(approved_text): ${lid} (${short(lecTitles.get(lid), 60)})`);
      }
    }
    check(g2, 'text_revisions_hashes_valid', revHashBad === 0, `${revHashBad}/${revisions.length} invalid hashes`);
    check(g2, 'text_revisions_chain_consistent', chainBreaks === 0, `${chainBreaks} chain/terminal mismatches across ${revisions.length} revisions`);

    const jobs = db.prepare('SELECT id, lecture_id, kind, status, resume_json, result_json FROM jobs').all();
    const legalStatus = new Set(['queued', 'running', 'done', 'error']);
    let illegalStatus = 0, badResume = 0, badResult = 0;
    for (const j of jobs) {
      if (!legalStatus.has(j.status)) illegalStatus++;
      if (j.resume_json != null) { try { JSON.parse(j.resume_json); } catch { badResume++; } }
      if (j.result_json != null) { try { JSON.parse(j.result_json); } catch { badResult++; } }
    }
    check(g2, 'jobs_status_legal', illegalStatus === 0, `${illegalStatus}/${jobs.length} illegal`);
    check(g2, 'jobs_resume_json_valid', badResume === 0, `${badResume} invalid resume_json`);
    check(g2, 'jobs_result_json_valid', badResult === 0, `${badResult} invalid result_json`);

    const syncRevs = db.prepare('SELECT id, lecture_id, diff_json FROM sync_revisions').all();
    let badSyncJson = 0;
    for (const r of syncRevs) { try { JSON.parse(r.diff_json); } catch { badSyncJson++; } }
    check(g2, 'sync_revisions_diff_json_valid', badSyncJson === 0, `${badSyncJson}/${syncRevs.length} invalid`);
    const badLectureJson = lectures.filter(l => { try { JSON.parse(l.tags_json); JSON.parse(l.silence_gaps_json); JSON.parse(l.playback_prefs_json); return false; } catch { return true; } });
    check(g2, 'lectures_json_columns_valid', badLectureJson.length === 0, `${badLectureJson.length} invalid JSON columns`);
    const uploads = db.prepare('SELECT id, status, total_size, received FROM uploads').all();
    const legalUpload = new Set(['open', 'done', 'cancelled']);
    check(g2, 'uploads_status_legal', uploads.every(u => legalUpload.has(u.status)), `${uploads.filter(u => !legalUpload.has(u.status)).length}/${uploads.length} illegal`);
    const allSeries = db.prepare('SELECT id, sort_order FROM series ORDER BY sort_order, created_at').all();
    check(g2, 'series_sort_order_contiguous', allSeries.every((s, i) => s.sort_order === i), `${allSeries.length} series`);

    // ---------- GROUP 3: FTS5 consistency ----------
    const g3 = '3_FTS5';
    db.function('normalize_ar', { deterministic: true }, v => normalizeArabic(v));
    check(g3, 'fts_lectures_count_matches_base', rowCounts.fts_lectures === rowCounts.lectures, `fts=${rowCounts.fts_lectures} base=${rowCounts.lectures}`);
    check(g3, 'fts_notes_count_matches_base', rowCounts.fts_notes === rowCounts.notes, `fts=${rowCounts.fts_notes} base=${rowCounts.notes}`);
    check(g3, 'fts_segments_count_matches_base', rowCounts.fts_segments === rowCounts.sync_segments, `fts=${rowCounts.fts_segments} base=${rowCounts.sync_segments}`);
    const orphanFtsL = db.prepare('SELECT rowid FROM fts_lectures WHERE rowid NOT IN (SELECT rowid FROM lectures)').all();
    const orphanFtsN = db.prepare('SELECT rowid FROM fts_notes WHERE rowid NOT IN (SELECT rowid FROM notes)').all();
    const orphanFtsS = db.prepare('SELECT f.rowid FROM fts_segments f LEFT JOIN sync_segments s ON s.id=f.rowid WHERE s.id IS NULL').all();
    check(g3, 'fts_lectures_no_orphan_rowids', orphanFtsL.length === 0, `${orphanFtsL.length} orphans`);
    check(g3, 'fts_notes_no_orphan_rowids', orphanFtsN.length === 0, `${orphanFtsN.length} orphans`);
    check(g3, 'fts_segments_no_orphan_rowids', orphanFtsS.length === 0, `${orphanFtsS.length} orphans`);
    const ftsSegMismatch = db.prepare('SELECT COUNT(*) AS c FROM fts_segments f JOIN sync_segments s ON s.id=f.rowid WHERE f.lecture_id<>s.lecture_id OR f.idx<>s.idx OR f.start_ms<>s.start_ms OR f.end_ms<>s.end_ms OR f.body<>normalize_ar(s.text)').get().c;
    check(g3, 'fts_segments_fields_match_base', ftsSegMismatch === 0, `${ftsSegMismatch} mismatched rows`);
    const ftsLecMismatch = db.prepare(`SELECT COUNT(*) AS c FROM fts_lectures f JOIN lectures l ON l.rowid=f.rowid
      LEFT JOIN text_state ts ON ts.lecture_id=l.id
      WHERE f.title<>normalize_ar(l.title) OR f.description<>normalize_ar(l.description)
        OR f.body<>normalize_ar(COALESCE(NULLIF(ts.approved_text,''),NULLIF(ts.formatted_text,''),NULLIF(ts.raw_text,''),
          (SELECT GROUP_CONCAT(s.text,' ') FROM (SELECT text FROM sync_segments WHERE lecture_id=l.id ORDER BY idx) s)))`).get().c;
    check(g3, 'fts_lectures_metadata_and_body_match_base', ftsLecMismatch === 0, `${ftsLecMismatch} mismatched rows`);
    const ftsNoteMismatch = db.prepare('SELECT COUNT(*) AS c FROM fts_notes f JOIN notes n ON n.rowid=f.rowid WHERE f.title<>normalize_ar(n.title) OR f.description<>normalize_ar(n.description)').get().c;
    check(g3, 'fts_notes_fields_match_base', ftsNoteMismatch === 0, `${ftsNoteMismatch} mismatched rows`);
    try {
      /* FTS5 integrity-check requires a writable connection; use the /tmp snapshot copy only. */
      const snapRw = new DatabaseSync(SNAP);
      try {
        snapRw.exec("INSERT INTO fts_lectures(fts_lectures) VALUES('integrity-check')");
        snapRw.exec("INSERT INTO fts_notes(fts_notes) VALUES('integrity-check')");
        snapRw.exec("INSERT INTO fts_segments(fts_segments) VALUES('integrity-check')");
      } finally { snapRw.close(); }
      check(g3, 'fts5_integrity_check', true, 'all 3 FTS5 indexes passed integrity-check on /tmp snapshot');
    } catch (e) { check(g3, 'fts5_integrity_check', false, e.message); }
    const settingsObj = Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map(r => [r.key, r.value]));
    note(g3, 'index_dirty_setting', settingsObj.index_dirty === undefined ? 'ABSENT (getSetting default "")' : JSON.stringify(settingsObj.index_dirty));
    check(g3, 'index_dirty_not_set', !settingsObj.index_dirty || settingsObj.index_dirty === '0', `index_dirty=${JSON.stringify(settingsObj.index_dirty)}`);

    // Sample normalized Arabic queries from real corpus: FTS MATCH vs LIKE fallback.
    const sampleWords = [];
    for (const s of allSegs) {
      const norm = normalizeArabic(s.text).replace(/[^\p{L}\p{N}\s]/gu, ' ');
      for (const w of norm.split(/\s+/)) if (w.length >= 4 && /^[\p{L}]+$/u.test(w)) sampleWords.push(w);
      if (sampleWords.length >= 40) break;
    }
    const queries = [...new Set(sampleWords)].slice(0, 8);
    let ftsVsLikeFail = 0;
    for (const q of queries) {
      const like = `%${q}%`;
      const ftsIds = new Set(db.prepare('SELECT rowid FROM fts_segments WHERE fts_segments MATCH ?').all(`"${q}"`).map(r => r.rowid));
      const likeIds = new Set(db.prepare('SELECT id FROM sync_segments WHERE normalize_ar(text) LIKE ?').all(like).map(r => r.id));
      const missingInFts = [...likeIds].filter(id => !ftsIds.has(id));
      const extraInFts = [...ftsIds].filter(id => !likeIds.has(id));
      const ok = missingInFts.length === 0 && extraInFts.length === 0;
      if (!ok) ftsVsLikeFail++;
      note(g3, 'query_FTS_vs_LIKE', `${q}: FTS=${ftsIds.size} LIKE=${likeIds.size} missing=${missingInFts.length} extra=${extraInFts.length}`);
    }
    check(g3, 'sample_arabic_queries_FTS_equals_LIKE', ftsVsLikeFail === 0 && queries.length > 0,
      `${ftsVsLikeFail}/${queries.length} queries disagree between FTS MATCH and LIKE fallback`);

    // ---------- GROUP 4: File parity ----------
    const g4 = '4_FileParity';
    const referenced = new Set([LIVE_DB, LIVE_DB + '-wal', LIVE_DB + '-shm', path.join(DATA_DIR, '.master.key')]);
    for (const l of lectures) for (const k of ['original_path', 'audio_path', 'cover_path']) {
      const abs = withinData(l[k]); if (abs) referenced.add(abs);
    }
    let missingSync = 0, syncMismatch = 0;
    const segByLecCounts = new Map([...segByLec].map(([k, v]) => [k, v.length]));
    for (const l of lectures) {
      const lid = l.id, label = `${lid} (${short(l.title, 60)})`;
      const dir = path.join(DATA_DIR, 'media', lid);
      const wantSegs = segByLec.get(lid) || [];
      const expectedSrt = wantSegs.map((s, i) => `${i + 1}\n${toSrtTime(s.start_ms)} --> ${toSrtTime(s.end_ms)}\n${s.text}\n`).join('\n');
      const expectedVtt = 'WEBVTT\n\n' + wantSegs.map((s, i) => `${i + 1}\n${toVttTime(s.start_ms)} --> ${toVttTime(s.end_ms)}\n${s.text}\n`).join('\n');
      if (wantSegs.length > 0) {
        const files = ['transcript.json', 'transcript.srt', 'transcript.vtt'].map(f => path.join(dir, f));
        for (const f of files) referenced.add(f);
        const absent = files.filter(f => !fs.existsSync(f));
        if (absent.length) { missingSync += absent.length; anomalies.push(`[4_FileParity] missing transcript file(s): ${label} ${absent.map(path.basename).join(',')}`); }
        else {
          let json = null;
          try { json = JSON.parse(fs.readFileSync(files[0], 'utf8')); } catch (e) { syncMismatch++; anomalies.push(`[4_FileParity] invalid transcript.json: ${label} ${e.message}`); }
          if (json) {
            const problems = [];
            if (json.schema !== 'huwayni-archive/sync/v1') problems.push('schema');
            if (json.lecture_id !== lid) problems.push('lecture_id');
            if (json.title !== l.title) problems.push('title');
            if (json.duration_sec !== l.duration_sec) problems.push('duration_sec');
            if (!deepEq(json.segments, wantSegs.map(s => ({ idx: s.idx, start_ms: s.start_ms, end_ms: s.end_ms, text: s.text })))) problems.push('segments(text/timings/count)');
            if (!deepEq(json.chapters, db.prepare('SELECT id, start_sec, end_sec, title, description, tags_json, category FROM notes WHERE lecture_id=? ORDER BY start_sec').all(lid).map(n => ({ id: n.id, start_sec: n.start_sec, end_sec: n.end_sec, title: n.title, description: n.description, tags: JSON.parse(n.tags_json || '[]'), category: n.category })))) problems.push('chapters');
            if (!deepEq(json.silence_gaps, JSON.parse(l.silence_gaps_json || '[]'))) problems.push('silence_gaps');
            if (problems.length) { syncMismatch++; anomalies.push(`[4_FileParity] transcript.json mismatch: ${label} ${problems.join(',')}`); }
          }
          const srt = fs.readFileSync(files[1], 'utf8'), vtt = fs.readFileSync(files[2], 'utf8');
          if (srt !== expectedSrt) { syncMismatch++; anomalies.push(`[4_FileParity] transcript.srt mismatch vs DB segments: ${label}`); }
          if (vtt !== expectedVtt) { syncMismatch++; anomalies.push(`[4_FileParity] transcript.vtt mismatch vs DB segments: ${label}`); }
        }
      }
    }
    check(g4, 'transcript_files_exist_where_segments_exist', missingSync === 0, `${missingSync} missing transcript files across ${segByLecCounts.size} lectures with segments`);
    check(g4, 'transcript_files_agree_with_DB', syncMismatch === 0, `${syncMismatch} file/DB disagreements`);

    let missingMedia = 0, emptyMedia = 0, badOgg = 0, unreadable = 0, outsideData = 0;
    for (const l of lectures) {
      for (const k of ['original_path', 'audio_path']) {
        const p = l[k]; if (!p) continue;
        const abs = withinData(p);
        if (!abs) { outsideData++; anomalies.push(`[4_FileParity] DB path escapes DATA_DIR or invalid: ${l.id} ${k}=${short(p, 120)}`); continue; }
        if (!fs.existsSync(abs)) { missingMedia++; anomalies.push(`[4_FileParity] missing media file: ${l.id} (${short(l.title, 60)}) ${k}=${path.relative(DATA_DIR, abs)}`); continue; }
        try {
          const st = fs.statSync(abs);
          if (!st.isFile() || st.size === 0) { emptyMedia++; anomalies.push(`[4_FileParity] empty/non-file media: ${l.id} ${k}`); continue; }
          firstBytes(abs, 64);
          if (abs.endsWith('.opus')) {
            const head = firstBytes(abs, 4).toString('ascii');
            if (head !== 'OggS') { badOgg++; anomalies.push(`[4_FileParity] invalid OggS magic: ${l.id} ${k} head=${JSON.stringify(head)}`); }
          }
        } catch (e) { unreadable++; anomalies.push(`[4_FileParity] unreadable media: ${l.id} ${k} ${e.message}`); }
      }
    }
    check(g4, 'db_media_paths_inside_data_dir', outsideData === 0, `${outsideData} invalid/escaping paths`);
    check(g4, 'db_media_files_exist', missingMedia === 0, `${missingMedia} missing`);
    check(g4, 'db_media_files_nonempty', emptyMedia === 0, `${emptyMedia} empty`);
    check(g4, 'db_media_files_readable', unreadable === 0, `${unreadable} unreadable`);
    check(g4, 'opus_valid_OggS_header', badOgg === 0, `${badOgg} invalid`);

    let missingCover = 0;
    for (const l of lectures) {
      const cp = withinData(l.cover_path);
      if (l.cover_path && (!cp || !fs.existsSync(cp))) { missingCover++; anomalies.push(`[4_FileParity] missing lecture cover: ${l.id} (${short(l.title, 60)})`); }
      if (cp && fs.existsSync(cp)) referenced.add(cp);
      if (l.cover_sheikh) {
        let map = {};
        try { map = JSON.parse(settingsObj.sheikh_covers || '{}'); } catch {}
        const entry = map[l.cover_sheikh];
        const sp = entry?.file ? path.join(DATA_DIR, 'covers', entry.file) : null;
        if (!sp || !fs.existsSync(sp)) { missingCover++; anomalies.push(`[4_FileParity] missing sheikh cover: ${l.id} sheikh=${l.cover_sheikh}`); }
        else referenced.add(sp);
      }
    }
    for (const f of fs.readdirSync(path.join(DATA_DIR, 'fonts'))) referenced.add(path.join(DATA_DIR, 'fonts', f));
    check(g4, 'cover_files_exist', missingCover === 0, `${missingCover} missing covers`);

    const orphanFiles = [];
    const walk = (dir, relBase = '') => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, ent.name), rel = path.join(relBase, ent.name);
        if (ent.isDirectory()) walk(abs, rel);
        else if (!referenced.has(abs)) orphanFiles.push(rel);
      }
    };
    walk(DATA_DIR);
    note(g4, 'orphan_files_not_referenced_in_DB', JSON.stringify(orphanFiles));
    const orphanDerived = orphanFiles.filter(f => /(^|\/)([^/]*\.f32|original\.mp3|audio\.(opus|mp3)|transcript\.(json|srt|vtt))$/.test(f));
    check(g4, 'no_orphan_derived_media_files', orphanDerived.length === 0,
      `${orphanDerived.length} unreferenced media/transcript/decode files; sample: ${short(orphanDerived.join(', '), 220)}`);

    const exportZips = [];
    for (const sub of ['exports', 'backups']) {
      const d = path.join(DATA_DIR, sub);
      if (!fs.existsSync(d)) continue;
      for (const f of fs.readdirSync(d)) if (f.endsWith('.zip')) exportZips.push(path.join(d, f));
    }
    for (const z of exportZips) note(g4, 'export_zip_sha256', `${path.relative(DATA_DIR, z)} sha256=${sha256Stream(z)} size=${fs.statSync(z).size}`);
    check(g4, 'export_zip_manifests_hashed', true, `${exportZips.length} zip(s) hashed read-only; no new ZIP generated`);

    // ---------- GROUP 5: Secrets audit ----------
    const g5 = '5_Secrets';
    const suspiciousSettingKeys = Object.entries(settingsObj).filter(([k, v]) =>
      k.toLowerCase().includes('key') && k !== 'nim_api_key_enc' && k !== 'lock_hash' && v.length > 20);
    let plaintextKeyInSettings = suspiciousSettingKeys.length > 0;
    for (const [k, v] of Object.entries(settingsObj)) {
      if (SECRET_PATTERNS.some(p => p.test(v))) { plaintextKeyInSettings = true; anomalies.push(`[5_Secrets] secret-like pattern in settings key ${k}`); }
    }
    check(g5, 'no_plaintext_nim_key_in_settings', !plaintextKeyInSettings,
      `${plaintextKeyInSettings ? 'suspicious settings values found' : 'settings keys: ' + Object.keys(settingsObj).join(', ') + '; nim_api_key_enc is encrypted blob only'}`);
    const enc = settingsObj.nim_api_key_enc;
    let encOk = false;
    try {
      const raw = Buffer.from(enc || '', 'base64');
      encOk = raw.length > 28 && SECRET_PATTERNS.every(p => !p.test(enc || ''));
    } catch {}
    check(g5, 'nim_api_key_enc_looks_encrypted', encOk, encOk ? `base64 blob ${Buffer.from(enc, 'base64').length} bytes (AES-GCM iv+tag+ciphertext)` : 'missing or suspicious enc value');

    const keyPath = path.join(DATA_DIR, '.master.key');
    const keyStat = fs.statSync(keyPath);
    const keyMode = keyStat.mode & 0o777;
    check(g5, 'master_key_mode_0600', keyMode === 0o600, `mode=${keyMode.toString(8)}`);
    let decOk = false;
    try {
      const key = Buffer.from(fs.readFileSync(keyPath, 'utf8').trim(), 'hex');
      const plain = decryptSecret(enc, key);
      decOk = plain.length > 0; /* valid AES-GCM ciphertext; plaintext never printed */
    } catch { decOk = false; }
    check(g5, 'nim_api_key_decrypts_with_master_key', decOk, decOk ? 'AES-GCM decryption succeeded (value not printed)' : 'decryption failed');

    const textFilesToScan = [];
    for (const l of lectures) for (const f of ['transcript.json', 'transcript.srt', 'transcript.vtt']) {
      const p = path.join(DATA_DIR, 'media', l.id, f);
      if (fs.existsSync(p)) textFilesToScan.push(p);
    }
    for (const sub of ['exports']) {
      const d = path.join(DATA_DIR, sub);
      if (fs.existsSync(d)) for (const f of fs.readdirSync(d)) textFilesToScan.push(path.join(d, f));
    }
    let secretHits = 0;
    for (const f of textFilesToScan) {
      const st = fs.statSync(f);
      if (!st.isFile() || st.size > 8 * 1024 * 1024) continue;
      const content = fs.readFileSync(f, 'utf8');
      if (SECRET_PATTERNS.some(p => p.test(content))) { secretHits++; anomalies.push(`[5_Secrets] secret-like pattern in ${path.relative(DATA_DIR, f)}`); }
    }
    check(g5, 'no_secrets_in_transcripts_or_exports', secretHits === 0, `${secretHits} files with secret-like patterns (${textFilesToScan.length} scanned)`);

    // ---------- Live HTTP GET-only whitelist ----------
    for (const route of HTTP_WHITELIST) {
      try {
        const res = await fetch(ORIGIN + route, { method: 'GET' });
        check('6_LiveHTTP_GET', `GET_${route}`, res.ok, `HTTP ${res.status}`);
        if (route === '/api/health') {
          const body = await res.text();
          note('6_LiveHTTP_GET', 'health_body', short(body, 400));
        } else await res.arrayBuffer();
      } catch (e) { check('6_LiveHTTP_GET', `GET_${route}`, false, e.message); }
    }

    // ---------- Report ----------
    console.log('=== R3 LIVE DATA INTEGRITY AUDIT ===');
    for (const [g, c] of Object.entries(counts)) {
      console.log(`GROUP ${g}: PASS=${c.pass} FAIL=${c.fail}`);
      for (const x of c.checks) if (x.note !== undefined) console.log(`  NOTE ${x.name}: ${x.note}`);
      for (const x of c.checks) if (x.ok === false) console.log(`  FAIL ${x.name}: ${x.detail}`);
    }
    console.log(`TOTAL: PASS=${totalPass} FAIL=${totalFail}`);
    console.log('--- ANOMALIES (details, deduplicated) ---');
    const uniq = [...new Set(anomalies)];
    if (!uniq.length) console.log('(none)');
    else uniq.forEach(a => console.log(' * ' + a));
  } finally {
    if (db) db.close();
    if (fs.existsSync(SNAP)) fs.unlinkSync(SNAP);
  }
}
main().catch(e => { console.error('AUDIT_FATAL', e); process.exitCode = 1; });
