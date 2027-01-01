'use strict';
/**
 * QA ROUND 3 — performance & capacity benchmark (150 lectures / 9000 segments).
 *
 *   node scripts/test_qa_r3_perf_run.js
 *
 * Isolated server only: DATA_DIR=mkdtemp /tmp, unique port 3812, V8 old-space 24 MiB
 * (48 MiB for the archive export/import capacity instance). All instances killed in finally.
 * Live server: GET-only 4-path whitelist check, never load-tested.
 * EXPLAIN QUERY PLAN + static line citations only; NO source files are modified.
 */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const C = require('./test_qa_r3_perf_common');

const {
  wait, mkdtemp, dbSizes, spawnInstance, waitForBootRecovery, runSeeder,
  benchEndpoint, benchConcurrency, liveWhitelistCheck,
} = C;

const PORT_LATENCY = 3812;
const PORT_CAPACITY = 3813;
const RUNS = 20;
const P95_LIMIT_MS = 500;
const SEGMENTS = 9000;
const FTS_Q = encodeURIComponent('العلم');       // 5 chars -> FTS5 trigram MATCH
const LIKE_Q = encodeURIComponent('عب');         // 2 chars -> LIKE fallback full scan
const ROUTES = [
  ['GET /api/health', '/api/health'],
  ['GET /api/stats', '/api/stats'],
  ['GET /api/lectures (150 + notes_preview)', '/api/lectures'],
  ['GET /api/lectures/:id (full)', '/api/lectures/lec-001'],
  ['GET /api/notes', '/api/notes'],
  ['GET /api/series', '/api/series'],
  ['GET /api/search?q=العلم (FTS hit)', `/api/search?q=${FTS_Q}`],
  ['GET /api/search?q=عب (2-char LIKE)', `/api/search?q=${LIKE_Q}`],
  ['GET /api/search/windows?q=العلم', `/api/search/windows?q=${FTS_Q}`],
  ['GET /api/queue', '/api/queue'],
  ['GET /api/jobs (200 rows)', '/api/jobs'],
];

function fmtBytes(n) {
  if (n >= 1048576) return `${(n / 1048576).toFixed(2)} MiB`;
  return `${(n / 1024).toFixed(1)} KiB`;
}
function explainAll(dir) {
  const db = new DatabaseSync(path.join(dir, 'archive.sqlite'));
  db.exec('PRAGMA busy_timeout = 5000;');
  const queries = [
    ['searchSegments FTS (db.js:223)',
      `SELECT f.rowid AS segment_id, f.lecture_id, l.title AS lecture_title,
        f.idx, f.start_ms, f.end_ms, s.text, bm25(fts_segments, 0, 0, 0, 0, 1.0) AS rank
        FROM fts_segments f JOIN sync_segments s ON s.id = f.rowid
        JOIN lectures l ON l.id = f.lecture_id
        WHERE fts_segments MATCH ? ORDER BY rank LIMIT ?`, ['"العلم"', 40]],
    ['searchSegments LIKE fallback (db.js:226)',
      `SELECT f.rowid AS segment_id, f.lecture_id, l.title AS lecture_title,
        f.idx, f.start_ms, f.end_ms, s.text, bm25(fts_segments, 0, 0, 0, 0, 1.0) AS rank
        FROM fts_segments f JOIN sync_segments s ON s.id = f.rowid
        JOIN lectures l ON l.id = f.lecture_id
        WHERE normalize_ar(s.text) LIKE ? ORDER BY f.lecture_id, f.idx LIMIT ?`, ['%عب%', 40]],
    ['search lectures FTS (db.js:247)',
      `SELECT l.*, snippet(fts_lectures, 3, '«', '»', ' … ', 18) AS snippet
        FROM fts_lectures JOIN lectures l ON l.rowid = fts_lectures.rowid
        WHERE fts_lectures MATCH ? ORDER BY l.updated_at DESC LIMIT ?`, ['"العلم"', 60]],
    ['search lectures LIKE fallback (db.js:252)',
      `SELECT l.*, substr(l.description, 1, 120) AS snippet FROM lectures l
        WHERE normalize_ar(l.title) LIKE ? OR normalize_ar(l.description) LIKE ? LIMIT ?`, ['%عب%', '%عب%', 60]],
    ['search notes FTS (db.js:259)',
      `SELECT n.*, snippet(fts_notes, 1, '«', '»', ' … ', 18) AS snippet
        FROM fts_notes JOIN notes n ON n.rowid = fts_notes.rowid
        WHERE fts_notes MATCH ? ORDER BY n.created_at DESC LIMIT ?`, ['"العلم"', 60]],
    ['listLectures (db.js:155)',
      'SELECT * FROM lectures  ORDER BY updated_at DESC', []],
    ['serializeLecture segment_count (index.js:250)',
      'SELECT COUNT(*) AS c FROM sync_segments WHERE lecture_id=?', ['lec-001']],
    ['lectureProgress (index.js:236)',
      `SELECT id, kind, status, progress, message, error, created_at, updated_at
        FROM jobs WHERE lecture_id=? ORDER BY created_at DESC LIMIT 1`, ['lec-001']],
    ['notes_preview (index.js:507)',
      'SELECT id, title, start_sec, end_sec FROM notes WHERE lecture_id=? ORDER BY start_sec LIMIT 8', ['lec-001']],
    ['getSegments (db.js:163)',
      'SELECT idx, start_ms, end_ms, text FROM sync_segments WHERE lecture_id=? ORDER BY idx', ['lec-001']],
    ['/api/search/windows calls searchSegments (index.js:940)',
      `SELECT f.rowid AS segment_id, f.lecture_id, l.title AS lecture_title,
        f.idx, f.start_ms, f.end_ms, s.text, bm25(fts_segments, 0, 0, 0, 0, 1.0) AS rank
        FROM fts_segments f JOIN sync_segments s ON s.id = f.rowid
        JOIN lectures l ON l.id = f.lecture_id
        WHERE fts_segments MATCH ? ORDER BY rank LIMIT ?`, ['"العلم"', 40]],
  ];
  try {
    /* normalize_ar is registered by src/server/db.js; replicate for this standalone EXPLAIN connection. */
    const { normalizeArabic } = require('../src/server/crypto');
    db.function('normalize_ar', { deterministic: true }, v => normalizeArabic(v));
    return queries.map(([name, sql, params]) => {
      const plan = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params).map(r => r.detail);
      return { name, plan };
    });
  } finally { db.close(); }
}

function rssSampler(proc, intervalMs = 120) {
  const samples = [];
  const timer = setInterval(() => {
    const r = C.readRss(proc.pid);
    if (r !== null) samples.push(r);
  }, intervalMs);
  return {
    samples,
    stop() { clearInterval(timer); },
    max() { return samples.length ? Math.max(...samples) : null; },
  };
}

async function main() {
  const tStart = performance.now();
  const dataDir = mkdtemp('huwayni-r3-perf-');
  let instLatency = null, instCapacity = null;
  const allRows = [];
  const raw = {};
  const notes = [];

  try {
    console.log(`DATA_DIR=${dataDir}`);
    console.log('== 1. SEEDING & FTS REBUILD ==');
    const seed = await runSeeder(dataDir, 48);
    raw.seed = seed;
    console.log(JSON.stringify(seed));

    instLatency = await spawnInstance({ label: 'r3-latency', port: PORT_LATENCY, dataDir, heapMb: 24 });
    await waitForBootRecovery(dataDir, SEGMENTS);
    const rssSamplerLat = rssSampler(instLatency.proc);
    raw.sizes_after_boot = dbSizes(dataDir);
    raw.rss_after_boot_mb = instLatency.rss();
    console.log(`sizes_after_boot=${JSON.stringify(raw.sizes_after_boot)} rss=${raw.rss_after_boot_mb} MiB`);

    console.log('\n== 2. ENDPOINT LATENCY (20 sequential GETs each, 24 MiB heap) ==');
    for (const [name, route] of ROUTES) {
      const s = await benchEndpoint(instLatency.base, route, RUNS);
      allRows.push({ name, ...s });
      console.log(`${name.padEnd(42)} median=${String(s.median).padStart(7)}  p95=${String(s.p95).padStart(7)}  max=${String(s.max).padStart(7)}  mean=${String(s.mean).padStart(7)}  bytes=${s.response_bytes}  status=${s.status}  ${s.p95 <= P95_LIMIT_MS ? 'PASS' : 'FAIL'}`);
    }
    /* N+1 scaling diagnostic: 5-lecture filtered list vs full 150-lecture list. */
    const scaled = await benchEndpoint(instLatency.base, '/api/lectures?series=series-001', RUNS);
    raw.lectures_series5 = scaled;
    console.log(`DIAG /api/lectures?series=series-001 (5 rows)     median=${scaled.median} p95=${scaled.p95} max=${scaled.max} bytes=${scaled.response_bytes}`);

    console.log('\n== 3. EXPLAIN QUERY PLAN (hot queries) ==');
    raw.explain = explainAll(dataDir);
    for (const e of raw.explain) {
      console.log(`${e.name}:`);
      for (const line of e.plan) console.log(`    ${line}`);
    }

    console.log('\n== 4A. 50 CONCURRENT GET /api/search?q=العلم ==');
    const conc = await benchConcurrency(instLatency.base, `/api/search?q=${FTS_Q}`, 50);
    raw.concurrent_search = conc;
    console.log(JSON.stringify(conc));
    rssSamplerLat.stop();
    raw.latency_rss_max_mb = rssSamplerLat.max();
    raw.latency_rss_final_mb = instLatency.rss();
    console.log(`latency server RSS: max=${raw.latency_rss_max_mb} MiB, final=${raw.latency_rss_final_mb} MiB (24 MiB V8 heap cap)`);
    await instLatency.stop();
    instLatency = null;

    console.log('\n== 4B. ARCHIVE EXPORT + MERGE IMPORT (48 MiB heap) ==');
    instCapacity = await spawnInstance({ label: 'r3-capacity', port: PORT_CAPACITY, dataDir, heapMb: 48 });
    await waitForBootRecovery(dataDir, SEGMENTS);
    const rssSamplerCap = rssSampler(instCapacity.proc);
    const tExp = performance.now();
    const expRes = await fetch(instCapacity.base + '/api/archive/export', { signal: AbortSignal.timeout(180000) });
    const zipBuf = Buffer.from(await expRes.arrayBuffer());
    const exportMs = performance.now() - tExp;
    const zipPath = path.join(mkdtemp('huwayni-r3-zip-'), 'archive-export.zip');
    fs.writeFileSync(zipPath, zipBuf);
    raw.archive_export = { status: expRes.status, ms: +exportMs.toFixed(2), bytes: zipBuf.length, rss_mb: instCapacity.rss() };
    console.log(`export: status=${expRes.status} ms=${raw.archive_export.ms} size=${fmtBytes(zipBuf.length)} rss=${raw.archive_export.rss_mb} MiB`);

    const tImp = performance.now();
    const impRes = await fetch(instCapacity.base + '/api/archive/import?mode=merge', {
      method: 'POST', headers: { 'Content-Type': 'application/zip' },
      body: zipBuf, signal: AbortSignal.timeout(240000),
    });
    const impBody = await impRes.text();
    const importMs = performance.now() - tImp;
    raw.archive_import_merge = { status: impRes.status, ms: +importMs.toFixed(2), body: impBody.slice(0, 400), rss_mb: instCapacity.rss() };
    console.log(`import(merge): status=${impRes.status} ms=${raw.archive_import_merge.ms} rss=${raw.archive_import_merge.rss_mb} MiB body=${impBody.slice(0, 200)}`);
    rssSamplerCap.stop();
    raw.capacity_rss_max_mb = rssSamplerCap.max();
    console.log(`capacity server RSS max=${raw.capacity_rss_max_mb} MiB (48 MiB V8 heap cap)`);
    fs.rmSync(path.dirname(zipPath), { recursive: true, force: true });

    console.log('\n== 5. THRESHOLD & N+1 REPORT ==');
    const failures = allRows.filter(r => r.p95 > P95_LIMIT_MS);
    notes.push(`p95 > ${P95_LIMIT_MS}ms endpoints: ${failures.length ? failures.map(f => `${f.name} (${f.p95}ms)`).join(', ') : 'NONE'}`);
    notes.push(`concurrent search errors: ${conc.errors}, throughput=${conc.throughput_rps} req/s`);
    notes.push(`N+1: index.js:508 notes_preview per lecture; index.js:250 COUNT per lecture; index.js:236 lectureProgress per lecture; index.js:260-273 3-7 fs calls per lecture; index.js:929 serializeLecture per search hit; db.js:183-184 getTextState+getSegments per lecture in rebuildSearchIndex`);
    console.log(notes.join('\n'));

    raw.live_whitelist = await liveWhitelistCheck();
    console.log(`\nlive whitelist (GET only): ${JSON.stringify(raw.live_whitelist)}`);
    raw.total_ms = +(performance.now() - tStart).toFixed(2);
    fs.writeFileSync('/tmp/qa_r3_perf_raw.json', JSON.stringify({ rows: allRows, raw }, null, 2));
    console.log(`RAW /tmp/qa_r3_perf_raw.json  total=${raw.total_ms}ms`);
  } finally {
    if (instLatency) await instLatency.stop();
    if (instCapacity) await instCapacity.stop();
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch(e => { console.error('FATAL', e); process.exit(1); });
