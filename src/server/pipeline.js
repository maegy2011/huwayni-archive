'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { db, DATA_DIR, now, uid, getLecture, getTextState, rebuildSearchIndex,
  getSetting, setSetting } = require('./db');
const { sha256Text } = require('./crypto');
const { writeSyncFiles } = require('./exporters');
const { reassemblePieces, groupPieces, formatGroup, REASSEMBLE_DEFAULTS } = require('./tinyasr');
const nim = require('./nim');
const { PauseSignal, CancelSignal } = require('./queue');

const RETRANSCRIBE_BATCH_SEC = 90;

const ASR_WORKER = path.resolve(__dirname, '..', '..', 'scripts', 'asr-worker.js');

/** Async child process: never block the Express event loop while ASR/ffmpeg run for minutes. */
function runChild(cmd, args, { timeout = 30 * 60 * 1000, maxOutput = 32 * 1024 * 1024, control = null } = {}) {
  return new Promise((resolve, reject) => {
    if (control?.cancelRequested) return reject(new CancelSignal());
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    control?.attachChild(child);
    let stdout = '', stderr = '', size = 0, settled = false;
    const timer = setTimeout(() => {
      settled = true; child.kill('SIGKILL');
      reject(new Error(`${path.basename(cmd)} timed out`));
    }, timeout);
    const collect = (chunk, isErr) => {
      size += chunk.length;
      if (size > maxOutput && !settled) {
        settled = true; clearTimeout(timer); child.kill('SIGKILL');
        reject(new Error(`${path.basename(cmd)} output too large`));
        return;
      }
      if (isErr) stderr += chunk.toString(); else stdout += chunk.toString();
    };
    child.stdout.on('data', c => collect(c, false));
    child.stderr.on('data', c => collect(c, true));
    child.on('error', e => { if (!settled) { settled = true; clearTimeout(timer); reject(e); } });
    child.on('close', status => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      control?.attachChild(null);
      if (control?.cancelRequested) return reject(new CancelSignal());
      if (status === 0) resolve({ stdout, stderr });
      else reject(new Error(`${path.basename(cmd)} failed: ${stderr.slice(-500)}`));
    });
  });
}
/** Run ASR in a short-lived child so WASM memory (~120 MiB) is released after each job. */
async function runAsr(pcmPath, control = null) {
  const r = await runChild(process.execPath, ['--max-old-space-size=24', ASR_WORKER, pcmPath],
    { timeout: 60 * 60 * 1000, control });
  return JSON.parse(r.stdout);
}
async function runFfmpeg(args, control = null) {
  await runChild('ffmpeg', ['-y', '-v', 'error', ...args], { control });
}
async function ffprobeDuration(file) {
  try {
    const r = await runChild('ffprobe', ['-v', 'error', '-show_entries', 'format=duration',
      '-of', 'default=nw=1:nk=1', file]);
    return Number(r.stdout.trim()) || 0;
  } catch { return 0; }
}
async function detectSilence(audioPath, minDur = 1.5) {
  const r = await runChild('ffmpeg', ['-v', 'info', '-i', audioPath,
    '-af', `silencedetect=noise=-38dB:d=${minDur}`, '-f', 'null', '-']);
  const out = r.stderr + r.stdout;
  const gaps = [];
  let start = null;
  for (const line of out.split('\n')) {
    let m = line.match(/silence_start:\s*([\d.]+)/);
    if (m) start = Number(m[1]);
    m = line.match(/silence_end:\s*([\d.]+)/);
    if (m && start !== null) { gaps.push({ start, end: Number(m[1]) }); start = null; }
  }
  return gaps;
}

function setJob(id, status, progress = 0, message = '', error = '') {
  db.prepare(`UPDATE jobs SET status=?, progress=?, message=?, error=?, updated_at=? WHERE id=?`)
    .run(status, progress, message, error, now(), id);
}
function makeJob(lectureId, kind) {
  const id = uid();
  db.prepare(`INSERT INTO jobs (id, lecture_id, kind, status, progress, message, error, created_at, updated_at)
    VALUES (?, ?, ?, 'queued', 0, '', '', ?, ?)`).run(id, lectureId, kind, now(), now());
  return id;
}

/**
 * Decode and transcribe [start, end) in <=90 s batches, carrying the trailing
 * open sentence group across batch boundaries. Keeps WASM memory bounded on
 * long lectures and never holds the HTTP event loop.
 */
async function batchedAsrSegments(src, start, end, jobId, { from = 0.02, to = 0.96, control = null, resume = null, meta = null } = {}) {
  const s = Math.max(0, Number(start) || 0);
  const allSegments = [...(resume?.segments || [])];
  let carry = resume?.carry || [];
  const cursor = resume?.cursorSec ?? s;
  const doneBefore = resume?.doneBatches || 0;
  const total = doneBefore + Math.max(1, Math.ceil((end - cursor) / RETRANSCRIBE_BATCH_SEC));
  const batches = [];
  for (let b = cursor; b < end; b += RETRANSCRIBE_BATCH_SEC) {
    batches.push([b, Math.min(b + RETRANSCRIBE_BATCH_SEC, end)]);
  }
  const tmp = path.join(DATA_DIR, 'media', jobId + '.f32');
  try {
    for (let i = 0; i < batches.length; i++) {
      control?.check(); /* cooperative pause/stop at batch boundary */
      const [b, e] = batches[i];
      const num = doneBefore + i + 1;
      setJob(jobId, 'running', from + (to - from) * ((num - 1) / total),
        `TinyASR ar · ${Math.round(b)}–${Math.round(e)}s (${num}/${total})`);
      await runFfmpeg(['-ss', String(b), '-i', src, '-t', String(Math.max(0.2, e - b)),
        '-vn', '-f', 'f32le', '-ac', '1', '-ar', '16000', tmp], control);
      const res = await runAsr(tmp, control);
      control?.check();
      const pieces = res.segments.map(seg => ({
        start: b + (Number(seg.start) || 0),
        end: b + (Number(seg.end) || 0),
        text: String(seg.text || '').replace(/\n+/g, ' ').trim(),
      })).filter(p => p.text);
      const groups = groupPieces(carry.concat(pieces), REASSEMBLE_DEFAULTS);
      let nextCarry = [];
      if (i < batches.length - 1) nextCarry = groups.pop() || [];
      for (const g of groups) allSegments.push(formatGroup(g));
      if (i < batches.length - 1) {
        /* A trailing sentence-ending mark closes the sentence: no carry-over. */
        if (nextCarry.length && /[.؟!]$/.test(nextCarry.at(-1).text.trim())) {
          allSegments.push(formatGroup(nextCarry));
          nextCarry = [];
        }
        carry = nextCarry;
      }
      control?.onProgress({
        jobId, cursorSec: e, carry, segments: allSegments, doneBatches: num,
        progress: from + (to - from) * (num / total), ...(meta || {}),
      });
      setJob(jobId, 'running', from + (to - from) * (num / total),
        `TinyASR ar · batch ${num}/${total}`);
    }
  } finally { try { fs.unlinkSync(tmp); } catch {} }
  return { segments: allSegments, batches: doneBefore + batches.length };
}

/** Full ingest pipeline for a finalized upload or imported media file. */
async function processLecture(lectureId, opts = {}, control = null, resume = null) {
  const lec = getLecture(lectureId);
  if (!lec) throw new Error('lecture not found');
  /* On resume from a paused cursor, keep the original job row instead of creating a new one. */
  const jobId = resume?.jobId || opts.jobId || makeJob(lectureId, 'transcribe');
  const mediaDir = path.join(DATA_DIR, 'media', lectureId);
  fs.mkdirSync(mediaDir, { recursive: true });
  try {
    setJob(jobId, 'running', 0.05, 'probe');
    const duration = await ffprobeDuration(lec.original_path);
    const audioPath = path.join(mediaDir, 'audio.opus');
    setJob(jobId, 'running', 0.15, 'extract audio');
    await runFfmpeg(['-i', lec.original_path, '-vn', '-c:a', 'libopus', '-b:a', '64k', '-ac', '1', audioPath]);
    setJob(jobId, 'running', 0.30, 'detect silence');
    const silence_gaps = await detectSilence(audioPath);

    const audioDur = await ffprobeDuration(audioPath) || duration;
    setJob(jobId, 'running', 0.38, 'TinyASR ar (batched)');
    const { segments: plainSegments, batches } = await batchedAsrSegments(audioPath, 0, audioDur, jobId,
      { from: 0.38, to: 0.72, control, resume });
    const segments = plainSegments.map((s, idx) => ({ idx, ...s }));
    const rawText = segments.map(s => s.text).join('\n');

    db.prepare('DELETE FROM sync_segments WHERE lecture_id = ?').run(lectureId);
    const insSeg = db.prepare('INSERT INTO sync_segments (lecture_id, idx, start_ms, end_ms, text) VALUES (?, ?, ?, ?, ?)');
    for (const s of segments) insSeg.run(lectureId, s.idx, s.start_ms, s.end_ms, s.text);

    setJob(jobId, 'running', 0.72, 'format');
    let formatted = rawText;
    let formatNote = 'tinypar';
    const apiKey = nim.getStoredKey();
    if (apiKey && rawText) {
      try {
        const fmt = await nim.suggestFormat(rawText, apiKey, nim.getStoredModel());
        if (fmt.ok) { formatted = fmt.text; formatNote = 'ai_format_guarded'; }
        else formatNote = `guard_rejected:${fmt.reason}`;
      } catch (err) { formatNote = `nim_error:${err.message.slice(0, 120)}`; }
    }
    const rawHash = sha256Text(rawText);
    const fmtHash = sha256Text(formatted);
    db.prepare(`INSERT INTO text_state (lecture_id, raw_text, formatted_text, approved_text, revision_no, word_hash)
      VALUES (?, ?, ?, ?, 1, ?)
      ON CONFLICT(lecture_id) DO UPDATE SET raw_text=excluded.raw_text,
        formatted_text=excluded.formatted_text, approved_text=excluded.approved_text,
        revision_no=1, word_hash=excluded.word_hash`).run(lectureId, rawText, formatted, formatted, fmtHash);
    db.prepare('DELETE FROM text_revisions WHERE lecture_id = ?').run(lectureId);
    const insRev = db.prepare('INSERT INTO text_revisions (id, lecture_id, kind, before_hash, after_hash, diff_json, created_at) VALUES (?,?,?,?,?,?,?)');
    insRev.run(uid(), lectureId, 'raw', '', rawHash, JSON.stringify({ words: segments.length }), now());
    insRev.run(uid(), lectureId, formatNote.startsWith('ai_format') ? 'ai_format' : 'format_fallback',
      rawHash, fmtHash, JSON.stringify({ note: formatNote }), now());

    /* Title priority: user input -> filename -> AI suggestion. */
    let title = opts.title || lec.title || '';
    let description = opts.description || '';
    if (!title) title = path.basename(lec.original_path || 'مادة', path.extname(lec.original_path || ''));
    if (apiKey) {
      try {
        const meta = await nim.suggestMetadata({ filename: path.basename(lec.original_path || ''), title: opts.title ? '' : title, text: rawText.slice(0, 4000) });
        if (meta.ok) {
          if (!opts.title && meta.title) title = meta.title;
          if (!opts.description && meta.description) description = meta.description;
          if (meta.tags?.length && !JSON.parse(lec.tags_json || '[]').length)
            db.prepare('UPDATE lectures SET tags_json=? WHERE id=?').run(JSON.stringify(meta.tags), lectureId);
          if (meta.category && !lec.category)
            db.prepare('UPDATE lectures SET category=? WHERE id=?').run(meta.category, lectureId);
        }
      } catch {}
    }
    db.prepare(`UPDATE lectures SET title=?, description=?, audio_path=?, duration_sec=?,
      silence_gaps_json=?, media_state='full', updated_at=? WHERE id=?`)
      .run(title, description, audioPath, duration || (segments.at(-1)?.end_ms || 0) / 1000,
        JSON.stringify(silence_gaps), now(), lectureId);

    setJob(jobId, 'running', 0.92, 'sync files & index');
    db.prepare("UPDATE settings SET value='1' WHERE key='index_dirty'").run();
    rebuildSearchIndex();
    writeSyncFiles(lectureId);
    setJob(jobId, 'done', 1, `ok · ${segments.length} sentences · ${batches} batches · ${formatNote}`);
    return { lectureId, title, segments: segments.length, duration, silence_gaps: silence_gaps.length, formatNote,
      message: `ok · ${segments.length} sentences · ${batches} batches` };
  } catch (err) {
    if (!(err instanceof PauseSignal || err instanceof CancelSignal)) setJob(jobId, 'error', 0, '', err.message);
    throw err;
  }
}

/** Re-transcribe only [startSec, endSec] (manual correction or partial transcription). */
async function retranscribeRange(lectureId, startSec, endSec) {
  const lec = getLecture(lectureId);
  if (!lec) throw new Error('lecture not found');
  const src = lec.audio_path || lec.original_path;
  if (!src || !fs.existsSync(src)) throw new Error('audio is unavailable (text-only media state)');
  const s = Math.max(0, Number(startSec) || 0);
  /* Omitted/null endSec means "from s to the end of the media" (no -t). */
  const hasEnd = endSec !== null && endSec !== undefined && endSec !== '' && Number.isFinite(Number(endSec));
  const tmp = path.join(DATA_DIR, 'media', lectureId, `_range_${Date.now()}.f32`);
  const args = ['-ss', String(s), '-i', src];
  if (hasEnd) args.push('-t', String(Math.max(0.2, Number(endSec) - s)));
  args.push('-vn', '-f', 'f32le', '-ac', '1', '-ar', '16000', tmp);
  try {
    await runFfmpeg(args);
    const res = await runAsr(tmp);
    const pieces = res.segments.map(seg => ({
      start: s + (Number(seg.start) || 0),
      end: s + (Number(seg.end) || 0),
      text: String(seg.text || '').replace(/\n+/g, ' ').trim(),
    })).filter(p => p.text);
    return reassemblePieces(pieces, REASSEMBLE_DEFAULTS);
  } finally { try { fs.unlinkSync(tmp); } catch {} }
}

/**
 * Batched, progress-tracked retranscription for [startSec, endSec|null].
 * Decodes <=90s chunks sequentially so a single WASM call never holds a 24-min file,
 * carrying the trailing partial sentence across batch boundaries so no sentence is
 * cut mid-word. Final sentence proposal is stored in jobs.result_json.
 */
async function retranscribeBatches(lectureId, startSec, endSec, jobId, control = null, resume = null) {
  const lec = getLecture(lectureId);
  if (!lec) throw new Error('lecture not found');
  const src = lec.audio_path || lec.original_path;
  if (!src || !fs.existsSync(src)) throw new Error('audio is unavailable (text-only media state)');
  const s = Math.max(0, Number(startSec) || 0);
  const hasEnd = endSec !== null && endSec !== undefined && endSec !== '' && Number.isFinite(Number(endSec));
  /* Omitted/null endSec means "to the end of the media". */
  const probedEnd = hasEnd ? Number(endSec) : (await ffprobeDuration(src) || lec.duration_sec || 0);
  const end = Math.max(s, Number(probedEnd) || 0);
  if (end <= s) throw new Error('empty retranscription range');
  let plain, batchCount;
  try {
    ({ segments: plain, batches: batchCount } = await batchedAsrSegments(src, s, end, jobId, {
      control, resume, meta: { startSec: s, endSec: hasEnd ? end : null },
    }));
  } catch (err) {
    if (!(err instanceof PauseSignal || err instanceof CancelSignal)) setJob(jobId, 'error', 0, '', err.message);
    throw err;
  }
  const segments = plain.map((seg, idx) => ({ idx, ...seg }));
  const message = `ok · ${segments.length} sentences · ${batchCount} batches`;
  db.prepare('UPDATE jobs SET status=?, progress=?, message=?, result_json=?, error=?, updated_at=? WHERE id=?')
    .run('done', 1, message, JSON.stringify({ segments }), '', now(), jobId);
  return { jobId, segments, batches: batchCount };
}

/** Explicit user-approved text revision; raw_text is never modified. */
function applyApprovedText(lectureId, newText, kind = 'manual', note = {}) {
  const ts = getTextState(lectureId);
  const beforeHash = sha256Text(ts.approved_text);
  const afterHash = sha256Text(newText);
  /* Upsert: an interrupted ingest may leave no text_state row; a plain UPDATE would silently no-op. */
  db.prepare(`INSERT INTO text_state (lecture_id, raw_text, formatted_text, approved_text, revision_no, word_hash)
    VALUES (?, '', '', ?, 1, ?)
    ON CONFLICT(lecture_id) DO UPDATE SET approved_text=excluded.approved_text,
      revision_no=text_state.revision_no+1, word_hash=excluded.word_hash`)
    .run(lectureId, newText, afterHash);
  db.prepare('INSERT INTO text_revisions (id, lecture_id, kind, before_hash, after_hash, diff_json, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(uid(), lectureId, kind, beforeHash, afterHash, JSON.stringify(note), now());
  rebuildSearchIndex();
  return { revision_no: ts.revision_no + 1, beforeHash, afterHash };
}

/** Sync review: validate monotonic non-overlapping timings, clamp to duration, regenerate files. */
function updateSegments(lectureId, segments) {
  const lec = getLecture(lectureId);
  if (!lec) throw new Error('lecture not found');
  const maxMs = Math.max(0, Math.round((lec.duration_sec || 0) * 1000));
  let prev = 0;
  const clean = segments.map((s, idx) => {
    const start_ms = Math.max(0, Math.round(Number(s.start_ms) || 0));
    let end_ms = Math.round(Number(s.end_ms) || start_ms + 100);
    if (maxMs) end_ms = Math.min(end_ms, maxMs);
    if (start_ms < prev) throw new Error(`segment ${idx} starts before previous segment ends`);
    if (end_ms < start_ms) throw new Error(`segment ${idx} end < start`);
    prev = end_ms;
    return { idx, start_ms, end_ms, text: String(s.text || '').trim() };
  });
  db.prepare('DELETE FROM sync_segments WHERE lecture_id = ?').run(lectureId);
  const ins = db.prepare('INSERT INTO sync_segments (lecture_id, idx, start_ms, end_ms, text) VALUES (?,?,?,?,?)');
  for (const s of clean) ins.run(lectureId, s.idx, s.start_ms, s.end_ms, s.text);
  db.prepare('INSERT INTO sync_revisions (id, lecture_id, diff_json, created_at) VALUES (?,?,?,?)')
    .run(uid(), lectureId, JSON.stringify({ count: clean.length }), now());
  rebuildSearchIndex();
  writeSyncFiles(lectureId);
  return { count: clean.length };
}

module.exports = {
  processLecture, retranscribeRange, retranscribeBatches, applyApprovedText, updateSegments,
  ffprobeDuration, detectSilence, makeJob, setJob,
  RETRANSCRIBE_BATCH_SEC,
};
