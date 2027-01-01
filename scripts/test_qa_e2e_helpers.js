'use strict';
/** Shared isolated-instance/HTTP/assertion helpers for the QA end-to-end lifecycle suite.
 *  Every server runs in its own mkdtemp DATA_DIR on a unique loopback port; the live
 *  server (3780 / mohamedadel.cfd) is NEVER contacted by these helpers. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const AdmZip = require('adm-zip');

const ROOT = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(ROOT, 'src', 'server', 'index.js');
const FONTS_SRC = path.join(ROOT, 'data', 'fonts');
const ASR_SHIM = path.join(__dirname, 'test_qa_e2e_asr_shim.js');
/* Always use real /tmp, never an overridden TMPDIR pointing inside the repo. */
const QA_TMP = '/tmp';
const wait = ms => new Promise(r => setTimeout(r, ms));
const mkdtemp = prefix => fs.mkdtempSync(path.join(QA_TMP, prefix));
/* Genuine TinyASR WASM child needs ~169 MiB RSS; on hosts with a 195 MiB shared exec
   budget, opt into the QA shim (QA_REAL_ASR=1 forces the genuine worker). */
const ASR_OPTIONS = process.env.QA_REAL_ASR === '1' ? '--max-old-space-size=48'
  : `--max-old-space-size=48 --require ${ASR_SHIM}`;

/* Deterministic unique port allocation bound to the QA range (never 3780). */
let nextPort = 3797;
function uniquePort() {
  while (nextPort <= 3899) {
    const p = nextPort++;
    if (p !== 3780) return p;
  }
  throw new Error('QA port range exhausted');
}

async function spawnInstance({ label = 'qa', port = uniquePort(), dataDir, asrConcurrency = 1,
  copyFonts = true, keep = false } = {}) {
  const dir = dataDir || mkdtemp(`huwayni-qa-${label}-`);
  if (copyFonts && fs.existsSync(FONTS_SRC)) {
    fs.mkdirSync(path.join(dir, 'fonts'), { recursive: true });
    fs.cpSync(FONTS_SRC, path.join(dir, 'fonts'), { recursive: true });
  }
  const env = {
    ...process.env,
    DATA_DIR: dir,
    PORT: String(port),
    NODE_OPTIONS: ASR_OPTIONS,
    ASR_CONCURRENCY: String(asrConcurrency),
  };
  const proc = spawn(process.execPath, [SERVER_ENTRY], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '', stdout = '';
  proc.stderr.on('data', d => { stderr += d.toString(); });
  proc.stdout.on('data', d => { stdout += d.toString(); });
  const base = `http://127.0.0.1:${port}`;
  const inst = {
    label, port, base, dataDir: dir, proc, keep,
    get stderr() { return stderr; },
    get stdout() { return stdout; },
    async health(timeoutMs = 15000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        try {
          const r = await fetch(base + '/api/health');
          if (r.status === 200) return await r.json();
        } catch {}
        await wait(100);
      }
      throw new Error(`${label}: server on port ${port} did not become healthy; stderr=${stderr.slice(-800)}`);
    },
    db() {
      const connection = new DatabaseSync(path.join(dir, 'archive.sqlite'));
      connection.exec('PRAGMA busy_timeout = 5000;');
      return connection;
    },
    async stop(removeDir = true) {
      if (proc.exitCode === null) {
        proc.kill('SIGTERM');
        const deadline = Date.now() + 5000;
        while (proc.exitCode === null && Date.now() < deadline) await wait(50);
        if (proc.exitCode === null) proc.kill('SIGKILL');
        await wait(100);
      }
      if (removeDir && !keep && fs.existsSync(dir)) {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
      }
    },
  };
  await inst.health();
  return inst;
}

async function req(base, p, { method = 'GET', json, body, headers = {}, raw = false } = {}) {
  const h = { ...headers };
  let sendBody = body;
  if (json !== undefined) {
    h['Content-Type'] = 'application/json';
    sendBody = JSON.stringify(json);
  }
  let r;
  try {
    r = await fetch(base + p, { method, headers: h, body: sendBody });
  } catch (e) {
    throw new Error(`${method} ${p} network error: ${e.message} (${e.cause?.message || 'no cause'})`);
  }
  const ct = r.headers.get('content-type') || '';
  let data = null;
  try {
    if (raw) data = Buffer.from(await r.arrayBuffer());
    else if (ct.includes('application/json')) data = await r.json();
    else data = Buffer.from(await r.arrayBuffer());
  } catch (e) {
    throw new Error(`${method} ${p} body read error: ${e.message} (${e.cause?.message || 'no cause'})`);
  }
  return { status: r.status, data, headers: r.headers };
}

async function pollUntil(fn, { timeoutMs = 60000, intervalMs = 200, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await fn();
    if (last) return last;
    await wait(intervalMs);
  }
  throw new Error(`timed out after ${timeoutMs}ms waiting for ${label}; last=${JSON.stringify(last)}`);
}

/** Generate real short audio locally via ffmpeg (no downloads, no new deps). */
function makeAudio(filePath, { durationSec = 3, kind = 'tone' } = {}) {
  let filter;
  if (kind === 'speechlike') {
    filter = '[0:a]volume=0.35[a0];[1:a]volume=0.2[a1];[2:a]volume=0.12[a2];[3:a]volume=0.06[a3];' +
      '[a0][a1][a2][a3]amix=inputs=4,tremolo=f=3.5:d=0.9,volume=1.5[out]';
  } else if (kind === 'noise') {
    filter = 'tremolo=f=4:d=0.8,equalizer=f=700:t=q:w=2:g=6';
  } else {
    filter = 'tremolo=f=2:d=0.4';
  }
  const args = kind === 'speechlike'
    ? ['-y', '-v', 'error',
      '-f', 'lavfi', '-i', `sine=f=130:duration=${durationSec}`,
      '-f', 'lavfi', '-i', `sine=f=700:duration=${durationSec}`,
      '-f', 'lavfi', '-i', `sine=f=1250:duration=${durationSec}`,
      '-f', 'lavfi', '-i', `sine=f=2600:duration=${durationSec}`,
      '-filter_complex', filter, '-map', '[out]', '-c:a', 'libmp3lame', '-b:a', '48k', filePath]
    : kind === 'noise'
      ? ['-y', '-v', 'error', '-f', 'lavfi', '-i',
        `anoisesrc=color=pink:duration=${durationSec}:amplitude=0.4`, '-af', filter,
        '-c:a', 'libmp3lame', '-b:a', '48k', filePath]
      : ['-y', '-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=220:duration=${durationSec}`,
        '-af', filter, '-c:a', 'libmp3lame', '-b:a', '48k', filePath];
  const r = spawnSync('ffmpeg', args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
  return fs.readFileSync(filePath);
}

/** Chunked resumable upload through the real API (2+ chunks). */
async function uploadAudio(base, buf, { filename = 'qa-lecture.mp3', chunks = 3, title = '' } = {}) {
  const init = await req(base, '/api/uploads/init', {
    method: 'POST', json: { filename, total_size: buf.length, mime: 'audio/mpeg' },
  });
  assert.equal(init.status, 200, `upload init: ${JSON.stringify(init.data)}`);
  const id = init.data.id;
  const size = Math.ceil(buf.length / chunks);
  let offset = 0;
  for (let i = 0; i < chunks; i++) {
    const piece = buf.subarray(offset, Math.min(buf.length, offset + size));
    if (!piece.length) break;
    const r = await req(base, `/api/uploads/${id}/chunk?offset=${offset}`, {
      method: 'PUT', body: piece, headers: { 'Content-Type': 'application/octet-stream' },
    });
    assert.equal(r.status, 200, `chunk ${i} @${offset}: ${JSON.stringify(r.data)}`);
    assert.equal(r.data.received, offset + piece.length);
    offset += piece.length;
  }
  assert.equal(offset, buf.length);
  const status = await req(base, `/api/uploads/${id}`);
  assert.equal(status.data.received, buf.length);
  const done = await req(base, `/api/uploads/${id}/complete`, { method: 'POST', json: { title } });
  assert.equal(done.status, 200, `upload complete: ${JSON.stringify(done.data)}`);
  return { uploadId: id, lectureId: done.data.lectureId, jobId: done.data.jobId };
}

async function waitJob(base, jobId, { timeoutMs = 120000, label = 'job' } = {}) {
  return pollUntil(async () => {
    const r = await req(base, `/api/jobs/${jobId}`);
    if (r.status !== 200) throw new Error(`${label} ${jobId} disappeared: ${r.status}`);
    if (r.data.status === 'done' || r.data.status === 'error' || r.data.status === 'cancelled')
      return r.data;
    return null;
  }, { timeoutMs, intervalMs: 300, label });
}

function assertSegmentsValid(segments) {
  assert.ok(Array.isArray(segments), 'segments must be array');
  let prevEnd = -1;
  let prevStart = -1;
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    assert.equal(s.idx, i, `segment ${i} idx mismatch: ${s.idx}`);
    assert.ok(Number.isInteger(s.start_ms) && Number.isInteger(s.end_ms), `segment ${i} non-integer ms`);
    assert.ok(s.start_ms >= 0, `segment ${i} negative start`);
    assert.ok(s.end_ms >= s.start_ms, `segment ${i} end < start (${s.start_ms} > ${s.end_ms})`);
    assert.ok(s.start_ms >= prevEnd, `segment ${i} overlaps previous: start=${s.start_ms}, prevEnd=${prevEnd}`);
    assert.ok(s.start_ms >= prevStart, `segment ${i} non-monotonic start`);
    prevStart = s.start_ms;
    prevEnd = s.end_ms;
  }
}

function parseSrt(text) {
  return text.trim().split(/\r?\n\r?\n/).filter(Boolean).map(block => {
    const lines = block.split(/\r?\n/);
    const idx = Number(lines[0]);
    const [s, e] = lines[1].split(' --> ');
    return { idx, start: s, end: e, text: lines.slice(2).join('\n') };
  });
}
function srtMs(t) {
  const m = /^(\d\d):(\d\d):(\d\d),(\d\d\d)$/.exec(t);
  assert.ok(m, `bad SRT timestamp: ${t}`);
  return (+m[1] * 3600 + +m[2] * 60 + +m[3]) * 1000 + +m[4];
}
function vttMs(t) {
  const m = /^(\d\d):(\d\d):(\d\d)\.(\d\d\d)$/.exec(t);
  assert.ok(m, `bad VTT timestamp: ${t}`);
  return (+m[1] * 3600 + +m[2] * 60 + +m[3]) * 1000 + +m[4];
}
function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function normalizeArabic(s) {
  return String(s || '').replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ـ/g, '').toLowerCase();
}
function wordFingerprint(s) {
  return normalizeArabic(s).replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean).join(' ');
}
function readZipEntries(buf) {
  const zip = new AdmZip(buf);
  return zip.getEntries().map(e => ({ name: e.entryName, data: e.getData() }));
}

module.exports = {
  ROOT, QA_TMP, ASR_SHIM, ASR_OPTIONS, mkdtemp, wait, uniquePort, spawnInstance, req, pollUntil, makeAudio, uploadAudio,
  waitJob, assertSegmentsValid, parseSrt, srtMs, vttMs, sha256, normalizeArabic,
  wordFingerprint, readZipEntries,
};
