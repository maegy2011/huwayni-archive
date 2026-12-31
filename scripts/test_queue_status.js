'use strict';
/** Isolated verification of lecture transcript status and titled job queue (never touches live data). */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'huwayni-queue-test-'));
const PORT = 3794;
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
    for (const [id, title] of [['lec_ready', 'درس جاهز'], ['lec_queued', 'درس في الطابور'], ['lec_err', 'درس فشل']]) {
      db.prepare(`INSERT INTO lectures (id,title,description,category,tags_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?)`)
        .run(id, title, '', '', '[]', ts, ts);
    }
    const ins = db.prepare('INSERT INTO sync_segments (lecture_id,idx,start_ms,end_ms,text) VALUES (?,?,?,?,?)');
    ins.run('lec_ready', 0, 0, 2000, 'الحمد لله رب العالمين');
    ins.run('lec_ready', 1, 2000, 4500, 'قال الله تعالى إنما الإعمال بالنيات');
    const insJob = db.prepare(`INSERT INTO jobs (id,lecture_id,kind,status,progress,message,error,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?)`);
    insJob.run('job_done', 'lec_ready', 'transcribe', 'done', 1, 'ok · 2 sentences · 1 batches', '', ts, ts);
    insJob.run('job_queue', 'lec_queued', 'transcribe', 'queued', 0, '', '', ts, ts);
    insJob.run('job_err', 'lec_err', 'retranscribe', 'error', 0.4, 'TinyASR ar', 'interrupted by restart', ts, ts);
    db.close();

    const list = await get('/api/lectures');
    const byId = Object.fromEntries(list.map(l => [l.id, l]));
    assert.equal(byId.lec_ready.transcript_status, 'ready');
    assert.equal(byId.lec_ready.segment_count, 2);
    assert.equal(byId.lec_ready.job.status, 'done');
    assert.equal(byId.lec_queued.transcript_status, 'queued');
    assert.equal(byId.lec_queued.segment_count, 0);
    assert.equal(byId.lec_queued.job.status, 'queued');
    assert.equal(byId.lec_err.transcript_status, 'error');
    assert.equal(byId.lec_err.job.error, 'interrupted by restart');
    console.log('1. /api/lectures exposes transcript_status, segment_count and latest job ok');

    const full = await get('/api/lectures/lec_queued');
    assert.equal(full.transcript_status, 'queued');
    assert.equal(full.job.id, 'job_queue');
    assert.ok(Array.isArray(full.jobs) && full.jobs.length === 1);
    console.log('2. /api/lectures/:id exposes live job and status ok');

    const jobs = await get('/api/jobs');
    const titled = Object.fromEntries(jobs.map(j => [j.id, j.lecture_title]));
    assert.equal(titled.job_done, 'درس جاهز');
    assert.equal(titled.job_queue, 'درس في الطابور');
    const one = await get('/api/jobs/job_err');
    assert.equal(one.lecture_title, 'درس فشل');
    assert.equal(one.error, 'interrupted by restart');
    console.log('3. /api/jobs and /api/jobs/:id include lecture_title for the queue UI ok');

    const summary = await get('/api/queue');
    assert.ok(summary.max_concurrency >= 2);
    assert.equal(typeof summary.free_mb, 'number');
    console.log('4. /api/queue reports concurrency and free memory ok');

    const filtered = await get('/api/jobs?status=error&q=%D9%81%D8%B4%D9%84');
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].id, 'job_err');
    const sorted = await get('/api/jobs?sort=title');
    assert.ok(sorted.length === 3);
    const byKind = await get('/api/jobs?kind=retranscribe');
    assert.equal(byKind.length, 1);
    console.log('5. /api/jobs filter, search and sort ok');

    /* Control endpoints: refusing to pause an unqueued DB row, stopping and confirmed deleting. */
    const post = async (p) => {
      const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      return { status: r.status, body: await r.json() };
    };
    assert.equal((await post('/api/jobs/job_queue/pause')).status, 409);
    assert.equal((await post('/api/jobs/job_queue/stop')).status, 200);
    assert.equal((await get('/api/jobs/job_queue')).status, 'cancelled');
    assert.equal((await fetch(BASE + '/api/jobs/job_err', { method: 'DELETE' })).status, 400);
    const del = await fetch(BASE + '/api/jobs/job_err?confirm=DELETE', { method: 'DELETE' });
    assert.equal(del.status, 200);
    assert.equal((await get('/api/jobs')).some(j => j.id === 'job_err'), false);
    console.log('6. HTTP pause guard / stop / confirmed delete ok');

    console.log('ALL QUEUE STATUS CHECKS PASSED');
  } finally {
    srv.kill('SIGTERM');
    await wait(150);
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
  }
})().catch(e => { console.error('QUEUE STATUS TEST FAILED:', e); process.exitCode = 1; });
