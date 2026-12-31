'use strict';
/** Isolated verification of P0 segment-level FTS5 + bm25 ranking + time windows. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'huwayni-p0-test-'));
const PORT = 3793;
const BASE = `http://127.0.0.1:${PORT}`;
const wait = ms => new Promise(r => setTimeout(r, ms));
const get = async p => (await fetch(BASE + p)).json();

(async () => {
  const srv = spawn(process.execPath, [path.join(ROOT, 'src/server/index.js')], {
    env: { ...process.env, DATA_DIR, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  srv.stderr.on('data', d => process.stderr.write(d));
  try {
    let up = false;
    for (let i = 0; i < 40; i++) {
      try { if ((await get('/api/health')).ok) { up = true; break; } } catch {}
      await wait(100);
    }
    assert.ok(up, 'server did not start');
    const ts = new Date().toISOString();
    const db = new DatabaseSync(path.join(DATA_DIR, 'archive.sqlite'));
    db.prepare(`INSERT INTO lectures (id,title,description,category,tags_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?)`)
      .run('lec1', 'درس التوحيد', 'مقدمة', 'العقيدة', '["توحيد"]', ts, ts);
    const ins = db.prepare('INSERT INTO sync_segments (lecture_id,idx,start_ms,end_ms,text) VALUES (?,?,?,?,?)');
    ins.run('lec1', 0, 0, 2000, 'الحمد لله رب العالمين');
    ins.run('lec1', 1, 2000, 4500, 'قال الله تعالى إنما الإعمال بالنيات');
    ins.run('lec1', 2, 4500, 7000, 'ومن كان يؤمن بالله واليوم الآخر فليقل خيرا أو ليصمت');
    ins.run('lec1', 3, 9000, 11000, 'النية تIGNED العمل وتفرق بين العبادة والعادة');
    db.prepare(`INSERT INTO notes (id,lecture_id,start_sec,end_sec,title,description,tags_json,category,origin,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run('n1', 'lec1', 2, 4.5, 'النية', 'إنما الإعمال بالنيات', '[]', '', 'manual', ts, ts);
    db.close();
    /* Trigger the normal app mutation path that rebuilds FTS5 indices. */
    const patch = await fetch(BASE + '/api/lectures/lec1', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}),
    });
    assert.equal(patch.status, 200);

    const q = encodeURIComponent('الإعمال بالنيات');
    const hit = await get('/api/search?q=' + q);
    assert.ok(hit.segments.length > 0, 'segments missing');
    assert.equal(hit.segments[0].lecture_title, 'درس التوحيد');
    assert.ok(typeof hit.segments[0].start_sec === 'number');
    assert.equal(hit.segments[0].source_type, 'segment');
    assert.equal(hit.lectures[0].hit_sec, hit.segments[0].start_sec, 'hit_sec should come from ranked segment');
    assert.ok(hit.notes.length > 0 && hit.notes[0].description.includes('النيات'), 'notes body not indexed');
    console.log('1. bm25 segment index + notes body + hit_sec ok');

    const wins = await get('/api/search/windows?q=' + q);
    assert.ok(wins.windows.length > 0, 'windows missing');
    const w = wins.windows[0];
    assert.equal(w.lecture_title, 'درس التوحيد');
    assert.ok(w.segment_idxs.length >= 1);
    assert.ok(w.start_sec >= 0 && w.end_sec > w.start_sec);
    assert.equal(w.source_type, 'window');
    console.log('2. time-aligned window aggregation ok:', w.segment_idxs, `${w.start_sec}-${w.end_sec}`);

    const del = await fetch(BASE + '/api/lectures/lec1', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: 'DELETE' }),
    });
    assert.equal(del.status, 200);
    const after = await get('/api/search?q=' + q);
    assert.equal(after.segments.length, 0, 'fts_segments not cleaned on delete');
    console.log('3. fts_segments cleanup on delete ok');
    console.log('ALL P0 SEARCH CHECKS PASSED');
  } finally {
    srv.kill('SIGTERM');
    await wait(200);
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
  }
})().catch(e => { console.error('P0 TEST FAILED:', e); process.exitCode = 1; });
