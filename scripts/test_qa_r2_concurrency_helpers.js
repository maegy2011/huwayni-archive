'use strict';
/** Isolated low-memory instance / HTTP / process / inventory helpers for QA Round 2.
 *  Never contacts the live server except the four whitelisted GETs in liveWhitelistCheck(). */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(ROOT, 'src', 'server', 'index.js');
const SHIM = path.join(__dirname, 'test_qa_r2_concurrency_asr_shim.js');
const QA_TMP = '/tmp';
const wait = ms => new Promise(r => setTimeout(r, ms));
const mkdtemp = prefix => fs.mkdtempSync(path.join(QA_TMP, prefix));
const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');

let nextPort = 3802;
function uniquePort() {
  while (nextPort <= 3899) {
    const p = nextPort++;
    if (p !== 3780) return p;
  }
  throw new Error('QA port range exhausted');
}

function openDb(dir) {
  const c = new DatabaseSync(path.join(dir, 'archive.sqlite'));
  c.exec('PRAGMA busy_timeout = 5000;');
  return c;
}

async function spawnInstance({ label = 'r2', port = uniquePort(), dataDir, asrConcurrency = 2,
  extraEnv = {}, copyFonts = false } = {}) {
  const dir = dataDir || mkdtemp(`huwayni-r2-${label}-`);
  if (copyFonts && !fs.existsSync(path.join(dir, 'fonts')) && fs.existsSync(path.join(ROOT, 'data', 'fonts'))) {
    fs.mkdirSync(path.join(dir, 'fonts'), { recursive: true });
    fs.cpSync(path.join(ROOT, 'data', 'fonts'), path.join(dir, 'fonts'), { recursive: true });
  }
  const env = {
    ...process.env,
    DATA_DIR: dir,
    PORT: String(port),
    NODE_OPTIONS: `--max-old-space-size=32 --require ${SHIM}`,
    ASR_CONCURRENCY: String(asrConcurrency),
    ...extraEnv,
  };
  const proc = spawn(process.execPath, [SERVER_ENTRY], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '', stdout = '';
  proc.stderr.on('data', d => { stderr += d.toString(); });
  proc.stdout.on('data', d => { stdout += d.toString(); });
  const base = `http://127.0.0.1:${port}`;
  const inst = {
    label, port, base, dataDir: dir, proc,
    get stderr() { return stderr; },
    get stdout() { return stdout; },
    async health(timeoutMs = 15000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        try {
          const r = await fetch(base + '/api/health');
          if (r.status === 200) return await r.json();
        } catch {}
        if (proc.exitCode !== null) throw new Error(`${label}: exited early (${proc.exitCode}); stderr=${stderr.slice(-1200)}`);
        await wait(100);
      }
      throw new Error(`${label}: no health on ${port}; stderr=${stderr.slice(-1200)}`);
    },
    db: () => openDb(dir),
    async stop(removeDir = true) {
      if (proc.exitCode === null) {
        proc.kill('SIGTERM');
        const deadline = Date.now() + 5000;
        while (proc.exitCode === null && Date.now() < deadline) await wait(50);
        if (proc.exitCode === null) proc.kill('SIGKILL');
        await wait(150);
      }
      /* Wait briefly for any genuine ffmpeg child to exit with its parent. */
      await wait(100);
      if (removeDir && fs.existsSync(dir)) {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
      }
    },
    async killHard() {
      if (proc.exitCode === null) {
        proc.kill('SIGKILL');
        const deadline = Date.now() + 5000;
        while (proc.exitCode === null && Date.now() < deadline) await wait(50);
      }
      await wait(150);
    },
  };
  await inst.health();
  return inst;
}

async function req(base, p, { method = 'GET', json, body, headers = {}, raw = false, timeoutMs = 30000 } = {}) {
  const h = { ...headers };
  let sendBody = body;
  if (json !== undefined) {
    h['Content-Type'] = 'application/json';
    sendBody = JSON.stringify(json);
  }
  const r = await fetch(base + p, { method, headers: h, body: sendBody, signal: AbortSignal.timeout(timeoutMs) });
  const ct = r.headers.get('content-type') || '';
  let data;
  try {
    if (raw) data = Buffer.from(await r.arrayBuffer());
    else if (ct.includes('application/json')) data = await r.json();
    else data = Buffer.from(await r.arrayBuffer());
  } catch (e) { data = null; }
  return { status: r.status, data, headers: r.headers };
}

async function pollUntil(fn, { timeoutMs = 60000, intervalMs = 150, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await fn();
    if (last) return last;
    await wait(intervalMs);
  }
  throw new Error(`timeout ${timeoutMs}ms waiting for ${label}; last=${JSON.stringify(last)}`);
}

function makeTone(filePath, freq, durationSec = 1.6) {
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi',
    '-i', `sine=frequency=${freq}:duration=${durationSec}`,
    '-af', 'tremolo=f=2:d=0.4', '-c:a', 'libmp3lame', '-b:a', '48k', filePath], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffmpeg tone failed (${freq}): ${r.stderr}`);
  return fs.readFileSync(filePath);
}

async function uploadInit(base, filename, size) {
  const r = await req(base, '/api/uploads/init', {
    method: 'POST', json: { filename, total_size: size, mime: 'audio/mpeg' },
  });
  assert.equal(r.status, 200, `upload init ${filename}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data.id;
}

async function uploadComplete(base, id, title = '') {
  const r = await req(base, `/api/uploads/${id}/complete`, { method: 'POST', json: { title } });
  assert.equal(r.status, 200, `upload complete ${id}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
}

async function waitJob(base, jobId, timeoutMs = 90000) {
  return pollUntil(async () => {
    const r = await req(base, `/api/jobs/${jobId}`);
    if (r.status !== 200) throw new Error(`job ${jobId} vanished: ${r.status}`);
    if (['done', 'error', 'cancelled'].includes(r.data.status)) return r.data;
    return null;
  }, { timeoutMs, intervalMs: 100, label: `job ${jobId}` });
}

/** Children of a PID plus stray ffmpeg/asr-worker processes referencing our DATA_DIR. */
function processAudit(serverPid, dataDir) {
  const ps = spawnSync('ps', ['-eo', 'pid,ppid,stat,args'], { encoding: 'utf8' });
  const lines = String(ps.stdout || '').split('\n').slice(1).filter(Boolean);
  const children = [];
  const stray = [];
  for (const line of lines) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    if (!m) continue;
    const [, pid, ppid, stat, args] = m;
    if (Number(pid) === process.pid || Number(pid) === serverPid) continue;
    /* Do not count the audit's own `ps` child or the QA runner itself. */
    if (/^ps -eo pid,ppid,stat,args/.test(args) || args.includes('test_qa_r2_concurrency_run.js')) continue;
    if (Number(ppid) === serverPid || Number(ppid) === process.pid) {
      children.push({ pid: +pid, ppid: +ppid, stat, args: args.slice(0, 160) });
    }
    if ((args.includes('ffmpeg') || args.includes('asr-worker.js')) && dataDir && args.includes(dataDir)) {
      stray.push({ pid: +pid, ppid: +ppid, stat, args: args.slice(0, 160) });
    }
  }
  return { children, stray };
}

function walkFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkFiles(abs));
    else {
      let size = 0;
      try { size = fs.statSync(abs).size; } catch {}
      out.push({ rel: path.relative(dir, abs), name: ent.name, abs, size });
    }
  }
  return out;
}

function tempInventory(dir) {
  const all = walkFiles(dir);
  const byPattern = {
    part: all.filter(f => f.name.endsWith('.part')),
    f32: all.filter(f => f.name.endsWith('.f32')),
    importZip: all.filter(f => /^import-.*\.zip$/.test(f.name)),
    snapshotSqlite: all.filter(f => f.name === 'snapshot.sqlite'),
    importSqlite: all.filter(f => f.name === 'import.sqlite'),
    preImportZip: all.filter(f => /^pre-import-.*\.zip$/.test(f.name)),
  };
  return {
    totalFiles: all.length,
    totalBytes: all.reduce((a, f) => a + f.size, 0),
    byPattern,
  };
}

/** Live server is GET-ONLY whitelist: ONLY these four GETs, nothing else. */
async function liveWhitelistCheck() {
  const base = 'http://127.0.0.1:3780';
  const paths = ['/api/health', '/', '/app.js', '/app.css'];
  const out = [];
  for (const p of paths) {
    try {
      const r = await fetch(base + p, { method: 'GET', signal: AbortSignal.timeout(4000) });
      out.push({ path: p, status: r.status });
    } catch (e) { out.push({ path: p, status: 'ERR', error: e.message }); }
  }
  return out;
}

module.exports = {
  ROOT, SERVER_ENTRY, SHIM, QA_TMP, wait, mkdtemp, uniquePort, sha256,
  openDb, spawnInstance, req, pollUntil, makeTone, uploadInit, uploadComplete,
  waitJob, processAudit, walkFiles, tempInventory, liveWhitelistCheck,
};
