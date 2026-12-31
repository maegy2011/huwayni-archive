'use strict';
/** Isolated verification of multi-session queue concurrency, pause/resume, stop and delete. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'huwayni-queue-unit-'));
process.env.DATA_DIR = DATA_DIR;
const { db, now, uid } = require('../src/server/db');
const q = require('../src/server/queue');

const wait = ms => new Promise(r => setTimeout(r, ms));
function mkJob(kind = 'transcribe') {
  const id = uid();
  db.prepare('INSERT INTO jobs (id,lecture_id,kind,status,progress,message,error,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(id, 'lec1', kind, 'queued', 0, '', '', now(), now());
  return id;
}
function status(id) { return db.prepare('SELECT status, progress, resume_json, error FROM jobs WHERE id=?').get(id); }

(async () => {
  try {
    assert.ok(q.MAX_CONCURRENCY >= 2, 'expected at least 2 concurrent sessions');
    console.log('Max concurrent sessions:', q.MAX_CONCURRENCY);

    /* 1. Two tasks run at the same time; third waits for a slot. */
    let running = 0, peak = 0, release = null;
    const gate = new Promise(r => { release = r; });
    const jobs = [mkJob(), mkJob(), mkJob()];
    const promises = jobs.map(id => q.enqueue(async (control) => {
      control.check();
      running++; peak = Math.max(peak, running);
      await gate;
      if (control.cancelRequested) throw new q.CancelSignal();
      running--;
      return { message: 'ok · 1 sentences · 1 batches' };
    }, { jobId: id }));
    await wait(120);
    assert.equal(peak, 2, `expected 2 concurrent sessions, peak=${peak}`);
    assert.equal(q.summary().active, 2);
    assert.equal(q.summary().queued, 1);
    assert.equal(status(jobs[2]).status, 'queued');
    release();
    await Promise.all(promises);
    assert.ok(jobs.every(id => status(id).status === 'done'));
    console.log('1. Parallel sessions (2 active + 1 queued) and completion ok');

    /* 2. Pause at batch boundary persists cursor, resume finishes. */
    const pid = mkJob('retranscribe');
    let resumedFrom = null;
    const p = q.enqueue(async (control, resume) => {
      resumedFrom = resume;
      if (!resume) {
        await wait(40);
        control.onProgress({ cursorSec: 90, progress: 0.35, segments: [{ idx: 0, text: 'أول جملة' }], carry: [] });
        control.pauseRequested = true;
        control.check();
      }
      return { message: 'ok · 2 sentences · 2 batches' };
    }, { jobId: pid });
    await p;
    const pausedRow = status(pid);
    assert.equal(pausedRow.status, 'paused');
    assert.equal(JSON.parse(pausedRow.resume_json).cursorSec, 90);
    assert.equal(q.resume(pid), true);
    await wait(80);
    assert.equal(status(pid).status, 'done');
    assert.equal(resumedFrom.cursorSec, 90);
    assert.equal(resumedFrom.segments.length, 1);
    console.log('2. Pause persists cursor and resume continues from it ok');

    /* 3. Stop cancels a live job. */
    const sid = mkJob();
    const sp = q.enqueue(async (control) => {
      for (let i = 0; i < 100; i++) { await wait(30); control.check(); }
      return {};
    }, { jobId: sid }).catch(e => e);
    await wait(60);
    assert.equal(q.stop(sid), true);
    const err = await sp;
    assert.ok(err instanceof q.CancelSignal, 'expected CancelSignal');
    assert.equal(status(sid).status, 'cancelled');
    assert.equal(status(sid).resume_json, null);
    console.log('3. Stop cancels active job and clears resume state ok');

    /* 4. Delete removes the job row. */
    const did = mkJob();
    assert.equal(q.remove(did), true);
    assert.equal(status(did), undefined);
    console.log('4. Delete removes job row ok');

    console.log('ALL PARALLEL QUEUE CHECKS PASSED');
  } finally {
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
  }
})().catch(e => { console.error('PARALLEL QUEUE TEST FAILED:', e); process.exitCode = 1; });
