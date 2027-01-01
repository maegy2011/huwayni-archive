'use strict';
/**
 * QA ROUND 3 — read-only breakdown of hot search and N+1 paths.
 * Seeds a fresh isolated DATA_DIR (never touches live), measures individual SQL
 * components + HTTP variants, and times a read-only bulk-query prototype to
 * quantify the minimal recommended optimization. NO source files modified.
 */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const C = require('./test_qa_r3_perf_common');
const { normalizeArabic } = require('../src/server/crypto');

const dbFor = dir => {
  const db = new DatabaseSync(path.join(dir, 'archive.sqlite'));
  db.exec('PRAGMA busy_timeout = 5000;');
  db.function('normalize_ar', { deterministic: true }, v => normalizeArabic(v));
  return db;
};
function bench(label, fn, runs = 20) {
  const t = [];
  let rowsOut = 0;
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    const rows = fn();
    t.push(performance.now() - t0);
    rowsOut = Array.isArray(rows) ? rows.length : 1;
  }
  const s = C.stats(t);
  console.log(`${label.padEnd(56)} median=${String(s.median).padStart(7)} p95=${String(s.p95).padStart(7)} max=${String(s.max).padStart(7)} rows=${rowsOut}`);
  return { ...s, rows: rowsOut };
}

async function main() {
  const dir = C.mkdtemp('huwayni-r3-breakdown-');
  let inst = null;
  const out = {};
  try {
    const seed = await C.runSeeder(dir, 48);
    console.log(`seeded: ${seed.seed_ms}ms + rebuild ${seed.rebuild_search_index_ms}ms`);
    if (process.argv.includes('--http-only')) {
      inst = await C.spawnInstance({ label: 'r3-breakdown', port: 3814, dataDir: dir, heapMb: 24 });
      await C.waitForBootRecovery(dir, 9000);
      console.log('\n== HTTP VARIANTS (20 runs each) ==');
      out.http_search_common = await C.benchEndpoint(inst.base, `/api/search?q=${encodeURIComponent('العلم')}`, 20);
      out.http_search_selective = await C.benchEndpoint(inst.base, `/api/search?q=${encodeURIComponent('التمسك')}`, 20);
      out.http_windows_common = await C.benchEndpoint(inst.base, `/api/search/windows?q=${encodeURIComponent('العلم')}`, 20);
      out.http_windows_selective = await C.benchEndpoint(inst.base, `/api/search/windows?q=${encodeURIComponent('التمسك')}`, 20);
      for (const [k, v] of Object.entries(out)) {
        if (k.startsWith('http_')) console.log(`${k.padEnd(56)} median=${String(v.median).padStart(7)} p95=${String(v.p95).padStart(7)} max=${String(v.max).padStart(7)} bytes=${v.response_bytes}`);
      }
      fs.writeFileSync('/tmp/qa_r3_perf_breakdown_http.json', JSON.stringify(out, null, 2));
      return;
    }
    const db = dbFor(dir);
    console.log('\n== SQL COMPONENT BREAKDOWN (20 runs, 24 MiB-style isolated DB) ==');
    const segBase = `SELECT f.rowid AS segment_id, f.lecture_id, l.title AS lecture_title,
      f.idx, f.start_ms, f.end_ms, s.text, bm25(fts_segments, 0, 0, 0, 0, 1.0) AS rank
      FROM fts_segments f JOIN sync_segments s ON s.id = f.rowid
      JOIN lectures l ON l.id = f.lecture_id`;
    out.seg_fts_common = bench('searchSegments FTS "العلم" (7836 hits)', () =>
      db.prepare(`${segBase} WHERE fts_segments MATCH ? ORDER BY rank LIMIT ?`).all('"العلم"', 40));
    out.seg_fts_selective = bench('searchSegments FTS "التمسك" (selective)', () =>
      db.prepare(`${segBase} WHERE fts_segments MATCH ? ORDER BY rank LIMIT ?`).all('"التمسك"', 40));
    out.seg_like = bench('searchSegments LIKE "%عب%" (fallback)', () =>
      db.prepare(`${segBase} WHERE normalize_ar(s.text) LIKE ? ORDER BY f.lecture_id, f.idx LIMIT ?`).all('%عب%', 40));
    out.lec_fts = bench('search lectures FTS "العلم" LIMIT 60', () =>
      db.prepare(`SELECT l.*, snippet(fts_lectures, 3, '«', '»', ' … ', 18) AS snippet
        FROM fts_lectures JOIN lectures l ON l.rowid = fts_lectures.rowid
        WHERE fts_lectures MATCH ? ORDER BY l.updated_at DESC LIMIT ?`).all('"العلم"', 60));
    out.lec_like = bench('search lectures LIKE "%عب%" (fallback)', () =>
      db.prepare(`SELECT l.*, substr(l.description, 1, 120) AS snippet FROM lectures l
        WHERE normalize_ar(l.title) LIKE ? OR normalize_ar(l.description) LIKE ? LIMIT ?`).all('%عب%', '%عب%', 60));
    out.note_fts = bench('search notes FTS "العلم" LIMIT 60', () =>
      db.prepare(`SELECT n.*, snippet(fts_notes, 1, '«', '»', ' … ', 18) AS snippet
        FROM fts_notes JOIN notes n ON n.rowid = fts_notes.rowid
        WHERE fts_notes MATCH ? ORDER BY n.created_at DESC LIMIT ?`).all('"العلم"', 60));
    out.note_like = bench('search notes LIKE "%عب%" (fallback)', () =>
      db.prepare(`SELECT n.*, n.description AS snippet FROM notes n
        WHERE normalize_ar(n.title) LIKE ? OR normalize_ar(n.description) LIKE ? LIMIT ?`).all('%عب%', '%عب%', 60));
    const lecRows = db.prepare('SELECT id FROM lectures LIMIT 60').all();
    const cntStmt = db.prepare('SELECT COUNT(*) AS c FROM sync_segments WHERE lecture_id=?');
    const jobStmt = db.prepare('SELECT id, kind, status, progress, message, error, created_at, updated_at FROM jobs WHERE lecture_id=? ORDER BY created_at DESC LIMIT 1');
    const noteStmt = db.prepare('SELECT id, title, start_sec, end_sec FROM notes WHERE lecture_id=? ORDER BY start_sec LIMIT 8');
    out.n1_60_serialize = bench('N+1: 60x(segmentCOUNT + latestJob + notesPreview)', () => {
      const r = [];
      for (const l of lecRows) { r.push(cntStmt.get(l.id), jobStmt.get(l.id), noteStmt.all(l.id)); }
      return r;
    });
    out.bulk_60_serialize = bench('Bulk prototype: 3 grouped/windowed queries for 60', () => {
      const ids = lecRows.map(l => l.id);
      const ph = ids.map(() => '?').join(',');
      return [
        db.prepare(`SELECT lecture_id, count(*) c FROM sync_segments WHERE lecture_id IN (${ph}) GROUP BY lecture_id`).all(...ids),
        db.prepare(`SELECT * FROM (SELECT j.*, row_number() OVER (PARTITION BY lecture_id ORDER BY created_at DESC) rn FROM jobs j WHERE lecture_id IN (${ph})) WHERE rn=1`).all(...ids),
        db.prepare(`SELECT * FROM (SELECT id, lecture_id, title, start_sec, end_sec, row_number() OVER (PARTITION BY lecture_id ORDER BY start_sec) rn FROM notes WHERE lecture_id IN (${ph})) WHERE rn<=8`).all(...ids),
      ];
    });
    db.close();

    inst = await C.spawnInstance({ label: 'r3-breakdown', port: 3814, dataDir: dir, heapMb: 24 });
    await C.waitForBootRecovery(dir, 9000);
    console.log('\n== HTTP VARIANTS (20 runs each) ==');
    out.http_search_common = await C.benchEndpoint(inst.base, `/api/search?q=${encodeURIComponent('العلم')}`, 20);
    out.http_search_selective = await C.benchEndpoint(inst.base, `/api/search?q=${encodeURIComponent('التمسك')}`, 20);
    out.http_windows_common = await C.benchEndpoint(inst.base, `/api/search/windows?q=${encodeURIComponent('العلم')}`, 20);
    out.http_windows_selective = await C.benchEndpoint(inst.base, `/api/search/windows?q=${encodeURIComponent('التمسك')}`, 20);
    for (const [k, v] of Object.entries(out)) {
      if (k.startsWith('http_')) console.log(`${k.padEnd(56)} median=${String(v.median).padStart(7)} p95=${String(v.p95).padStart(7)} max=${String(v.max).padStart(7)} bytes=${v.response_bytes}`);
    }
    fs.writeFileSync('/tmp/qa_r3_perf_breakdown.json', JSON.stringify(out, null, 2));
  } finally {
    if (inst) await inst.stop();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}
main().catch(e => { console.error('FATAL', e); process.exit(1); });
