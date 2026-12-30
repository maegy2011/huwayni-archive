'use strict';
/** Isolated verification of confirmed deletion + cascade file cleanup (never touches live data). */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'huwayni-delete-test-'));
const PORT = 3791;
const BASE = `http://127.0.0.1:${PORT}`;
const ts = new Date().toISOString();
const wait = ms => new Promise(r => setTimeout(r, ms));

async function req(p, opts = {}) {
  const r = await fetch(BASE + p, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  return { status: r.status, data: await r.json().catch(() => null) };
}

(async () => {
  const srv = spawn(process.execPath, [path.join(ROOT, 'src/server/index.js')], {
    env: { ...process.env, DATA_DIR, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  srv.stderr.on('data', d => process.stderr.write(d));
  try {
    let up = false;
    for (let i = 0; i < 40; i++) {
      try { if ((await req('/api/health')).status === 200) { up = true; break; } } catch {}
      await wait(100);
    }
    assert.ok(up, 'server did not start');
    console.log('1. health ok (isolated DATA_DIR)');

    const lid = 'lec-del-test-1', nid = 'note-del-test-1', sid = 'ser-del-test-1';
    const mediaDir = path.join(DATA_DIR, 'media', lid);
    const exportDir = path.join(DATA_DIR, 'exports', lid);
    fs.mkdirSync(mediaDir, { recursive: true });
    fs.mkdirSync(exportDir, { recursive: true });
    fs.writeFileSync(path.join(mediaDir, 'original.mp4'), 'dummy-video');
    fs.writeFileSync(path.join(mediaDir, 'audio.opus'), 'dummy-audio');
    fs.writeFileSync(path.join(mediaDir, 'transcript.json'), '{"segments":[]}');
    fs.writeFileSync(path.join(exportDir, 'lecture.pdf'), 'dummy-pdf');

    const db = new DatabaseSync(path.join(DATA_DIR, 'archive.sqlite'));
    db.exec('PRAGMA foreign_keys = ON;');
    db.prepare(`INSERT INTO lectures (id,title,description,category,tags_json,media_state,original_path,audio_path,original_mime,duration_sec,last_position_sec,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(lid, 'محاضرة اختبار الحذف', '', '', '[]', 'full',
        path.join(mediaDir, 'original.mp4'), path.join(mediaDir, 'audio.opus'), 'video/mp4', 120, 10, ts, ts);
    db.prepare(`INSERT INTO text_state (lecture_id,raw_text,formatted_text,approved_text,revision_no,word_hash) VALUES (?,?,?,?,?,?)`)
      .run(lid, 'نص خام', 'نص منسق', 'نص معتمد', 1, 'hash');
    db.prepare(`INSERT INTO text_revisions (id,lecture_id,kind,before_hash,after_hash,diff_json,created_at) VALUES (?,?,?,?,?,?,?)`)
      .run('rev-1', lid, 'raw', '', 'hash', '{}', ts);
    db.prepare(`INSERT INTO sync_segments (lecture_id,idx,start_ms,end_ms,text) VALUES (?,?,?,?,?)`)
      .run(lid, 0, 0, 1000, 'نص خام');
    db.prepare(`INSERT INTO notes (id,lecture_id,start_sec,end_sec,title,description,tags_json,category,origin,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(nid, lid, 1, 5, 'ملاحظة اختبار', 'وصف', '[]', '', 'manual', ts, ts);
    db.prepare(`INSERT INTO series (id,title,description,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?)`)
      .run(sid, 'سلسلة اختبار', '', 0, ts, ts);
    db.prepare(`INSERT INTO series_items (series_id,lecture_id,sort_order) VALUES (?,?,?)`).run(sid, lid, 0);
    db.prepare(`INSERT INTO jobs (id,lecture_id,kind,status,progress,message,error,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?)`).run('job-1', lid, 'transcribe', 'done', 1, '', '', ts, ts);
    db.close();

    const noConfirm = await req(`/api/lectures/${lid}`, { method: 'DELETE' });
    assert.equal(noConfirm.status, 400, 'delete without confirm must be rejected');
    console.log('2. confirmation guard ok (400 without confirm)');

    const noteGuard = await req(`/api/notes/${nid}`, { method: 'DELETE' });
    assert.equal(noteGuard.status, 400);
    const seriesGuard = await req(`/api/series/${sid}`, { method: 'DELETE' });
    assert.equal(seriesGuard.status, 400);
    console.log('3. note & series guards ok');

    const del = await req(`/api/lectures/${lid}`, { method: 'DELETE', body: JSON.stringify({ confirm: 'DELETE' }) });
    assert.equal(del.status, 200, JSON.stringify(del.data));
    assert.ok(del.data.removed_files >= 4, `expected >=4 removed files, got ${del.data.removed_files}`);
    assert.equal(fs.existsSync(mediaDir), false, 'media dir should be gone');
    assert.equal(fs.existsSync(exportDir), false, 'export dir should be gone');
    assert.equal((await req(`/api/lectures/${lid}`)).status, 404);
    console.log(`4. lecture cascade ok (${del.data.removed_files} files removed)`);

    const check = new DatabaseSync(path.join(DATA_DIR, 'archive.sqlite'));
    for (const [table, col] of [['text_state', 'lecture_id'], ['text_revisions', 'lecture_id'],
      ['sync_segments', 'lecture_id'], ['notes', 'lecture_id'], ['series_items', 'lecture_id'], ['jobs', 'lecture_id']]) {
      assert.equal(check.prepare(`SELECT count(*) n FROM ${table} WHERE ${col}=?`).get(lid).n, 0, `${table} not cleaned`);
    }
    assert.equal(check.prepare('SELECT count(*) n FROM fts_lectures').get().n, 0, 'fts_lectures not cleaned');
    assert.equal(check.prepare('SELECT count(*) n FROM fts_notes').get().n, 0, 'fts_notes not cleaned');
    assert.equal(check.prepare('SELECT count(*) n FROM series').get().n, 1, 'series must remain');
    check.close();
    console.log('5. DB cascade + FTS rebuild ok');

    const ds = await req(`/api/series/${sid}`, { method: 'DELETE', body: JSON.stringify({ confirm: 'DELETE' }) });
    assert.equal(ds.status, 200);
    console.log('6. series confirmed delete ok');
    console.log('ALL DELETE CHECKS PASSED');
  } finally {
    srv.kill('SIGTERM');
    await wait(200);
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
  }
})().catch(e => { console.error('DELETE TEST FAILED:', e); process.exitCode = 1; });
