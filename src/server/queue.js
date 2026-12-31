'use strict';
/**
 * Multi-session ASR job queue.
 * TinyASR WASM holds ~120–210 MiB per worker; this host has ~2 GiB available,
 * so 2 concurrent sessions are safe (env ASR_CONCURRENCY, clamped 1–3) with a
 * free-memory guard before launching each slot. Jobs pause cooperatively at a
 * batch boundary and resume from a persisted cursor, so pause/stop never loses
 * already-transcribed sentences.
 */
const os = require('node:os');
const { db, now } = require('./db');

const MAX_CONCURRENCY = Math.min(3, Math.max(1, Number(process.env.ASR_CONCURRENCY) || 2));
const MIN_FREE_BYTES = 350 * 1024 * 1024;

class PauseSignal extends Error {
  constructor(resume) { super('paused'); this.resume = resume || {}; }
}
class CancelSignal extends Error {
  constructor() { super('cancelled'); }
}

function setJob(jobId, status, progress = 0, message = '', error = '') {
  db.prepare(`UPDATE jobs SET status=?, progress=?, message=?, error=?, updated_at=? WHERE id=?`)
    .run(status, progress, message, error, now(), jobId);
}
function snapshot(obj) { return obj ? JSON.parse(JSON.stringify(obj)) : null; }
function saveResume(jobId, resume) {
  db.prepare('UPDATE jobs SET resume_json=? WHERE id=?').run(resume ? JSON.stringify(resume) : null, jobId);
}
function loadResume(jobId) {
  const row = db.prepare('SELECT resume_json FROM jobs WHERE id=?').get(jobId);
  try { return row?.resume_json ? JSON.parse(row.resume_json) : null; } catch { return null; }
}

class JobControl {
  constructor(jobId) {
    this.jobId = jobId;
    this.pauseRequested = false;
    this.cancelRequested = false;
    this.child = null;
    this.lastResume = null;
  }
  attachChild(child) { this.child = child; }
  killChild() {
    if (this.child) { try { this.child.kill('SIGKILL'); } catch {} this.child = null; }
  }
  check() {
    if (this.cancelRequested) throw new CancelSignal();
    if (this.pauseRequested) throw new PauseSignal(snapshot(this.lastResume));
  }
  onProgress(resume) {
    this.lastResume = snapshot(resume);
    saveResume(this.jobId, this.lastResume);
  }
}

const waiting = [];                 // queued entries
const active = new Map();           // jobId -> running entry
const paused = new Map();           // jobId -> paused entry (keeps its task closure)
const resumeStates = new Map();     // jobId -> latest resume snapshot
let memTimer = null;

function makeEntry(task, jobId) {
  const control = new JobControl(jobId);
  return new Promise((resolve, reject) => {
    const entry = { task, control, jobId, resolve, reject };
    waiting.push(entry);
    control.lastResume = snapshot(resumeStates.get(jobId) || loadResume(jobId));
    setJob(jobId, 'queued', control.lastResume?.progress || 0, 'في الانتظار');
    drain();
  });
}
function enqueue(task, { jobId }) { return makeEntry(task, jobId); }

function launch(entry) {
  active.set(entry.jobId, entry);
  const p = entry.control.lastResume?.progress || 0;
  setJob(entry.jobId, 'running', p, 'جارٍ التفريغ');
  Promise.resolve().then(() => entry.task(entry.control, entry.control.lastResume))
    .then(result => {
      setJob(entry.jobId, 'done', 1, result?.message || 'اكتمل التفريغ');
      saveResume(entry.jobId, null);
      resumeStates.delete(entry.jobId);
      entry.resolve(result);
    })
    .catch(err => {
      if (err instanceof PauseSignal) {
        const state = err.resume || entry.control.lastResume || {};
        resumeStates.set(entry.jobId, state);
        saveResume(entry.jobId, state);
        paused.set(entry.jobId, entry);
        setJob(entry.jobId, 'paused', state.progress || 0, 'متوقف مؤقتاً');
        entry.resolve(null);
      } else if (err instanceof CancelSignal || entry.control.cancelRequested) {
        const state = entry.control.lastResume || {};
        resumeStates.delete(entry.jobId);
        saveResume(entry.jobId, null);
        setJob(entry.jobId, 'cancelled', state.progress || 0, 'أُلغي', 'أُلغي بواسطة المستخدم');
        entry.reject(err);
      } else {
        const state = entry.control.lastResume || {};
        resumeStates.delete(entry.jobId);
        saveResume(entry.jobId, null);
        setJob(entry.jobId, 'error', state.progress || 0, '', String(err.message || err).slice(0, 400));
        entry.reject(err);
      }
    })
    .finally(() => {
      active.delete(entry.jobId);
      if (memTimer) { clearTimeout(memTimer); memTimer = null; }
      drain();
    });
}

function drain() {
  if (memTimer) { clearTimeout(memTimer); memTimer = null; }
  while (active.size < MAX_CONCURRENCY && waiting.length) {
    /* Do not launch another WASM worker when free RAM is low, but never deadlock the last slot. */
    if (active.size > 0 && os.freemem() < MIN_FREE_BYTES) {
      memTimer = setTimeout(drain, 3000);
      return;
    }
    launch(waiting.shift());
  }
}

/** Pause a running (at next batch boundary) or waiting job; preserves its resume cursor. */
function pause(jobId) {
  const entry = active.get(jobId);
  if (entry) { entry.control.pauseRequested = true; return true; }
  const idx = waiting.findIndex(e => e.jobId === jobId);
  if (idx >= 0) {
    const [e] = waiting.splice(idx, 1);
    const state = e.control.lastResume || resumeStates.get(jobId) || loadResume(jobId) || {};
    resumeStates.set(jobId, state);
    paused.set(jobId, e);
    setJob(jobId, 'paused', state.progress || 0, 'متوقف مؤقتاً');
    drain();
    return true;
  }
  return false;
}

/** Resume a paused job using its saved task closure, or a rebuilt task from the caller. */
function resume(jobId, taskFactory) {
  let entry = paused.get(jobId);
  if (entry) {
    paused.delete(jobId);
    entry.control.pauseRequested = false;
    entry.control.cancelRequested = false;
    entry.control.lastResume = snapshot(resumeStates.get(jobId) || loadResume(jobId));
    waiting.push(entry);
    setJob(jobId, 'queued', entry.control.lastResume?.progress || 0, 'في الانتظار');
    drain();
    return true;
  }
  if (taskFactory) {
    const row = db.prepare('SELECT * FROM jobs WHERE id=?').get(jobId);
    if (row && row.status === 'paused') {
      resumeStates.set(jobId, loadResume(jobId) || {});
      enqueue(taskFactory(row), { jobId });
      return true;
    }
  }
  return false;
}

/** Stop a running/queued/paused job, killing its active ffmpeg/ASR child. */
function stop(jobId) {
  const entry = active.get(jobId);
  if (entry) {
    entry.control.cancelRequested = true;
    entry.control.killChild();
    return true;
  }
  const idx = waiting.findIndex(e => e.jobId === jobId);
  if (idx >= 0) waiting.splice(idx, 1);
  paused.delete(jobId);
  resumeStates.delete(jobId);
  saveResume(jobId, null);
  const row = db.prepare('SELECT progress FROM jobs WHERE id=?').get(jobId);
  if (row) setJob(jobId, 'cancelled', row.progress || 0, 'أُلغي', 'أُلغي بواسطة المستخدم');
  drain();
  return !!row;
}

/** Stop if active, then remove the job row completely. */
function remove(jobId) {
  const entry = active.get(jobId);
  if (entry) {
    entry.control.cancelRequested = true;
    entry.control.killChild();
  }
  const idx = waiting.findIndex(e => e.jobId === jobId);
  if (idx >= 0) waiting.splice(idx, 1);
  paused.delete(jobId);
  resumeStates.delete(jobId);
  return db.prepare('DELETE FROM jobs WHERE id=?').run(jobId).changes > 0;
}

function summary() {
  return {
    max_concurrency: MAX_CONCURRENCY,
    active: active.size,
    queued: waiting.length,
    paused: paused.size,
    free_mb: Math.round(os.freemem() / 1048576),
  };
}

module.exports = {
  enqueue, pause, resume, stop, remove, summary,
  setJob, PauseSignal, CancelSignal, MAX_CONCURRENCY,
};
