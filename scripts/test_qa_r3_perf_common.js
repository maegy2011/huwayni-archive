'use strict';
/**
 * QA ROUND 3 — performance & capacity benchmark helpers.
 * Isolated instances only: DATA_DIR=mkdtemp /tmp, unique port, tiny V8 heap.
 * Live server (127.0.0.1:3780) is GET-only whitelisted to 4 paths, never load-tested.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(ROOT, 'src', 'server', 'index.js');
const SEED_ENTRY = path.join(__dirname, 'test_qa_r3_perf_seed.js');
const PORT_BASE = 3812;
const wait = ms => new Promise(r => setTimeout(r, ms));
const mkdtemp = prefix => fs.mkdtempSync(path.join('/tmp', prefix));

/** Median / p95 / max over raw millisecond samples. */
function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const n = sorted.length;
  const pick = p => sorted[Math.min(n - 1, Math.max(0, Math.ceil(p * n) - 1))];
  const sum = sorted.reduce((a, b) => a + b, 0);
  return {
    n,
    min: +sorted[0].toFixed(2),
    median: +pick(0.5).toFixed(2),
    p95: +pick(0.95).toFixed(2),
    max: +sorted[n - 1].toFixed(2),
    mean: +(sum / n).toFixed(2),
  };
}

function dbSizes(dir) {
  const out = {};
  for (const suffix of ['archive.sqlite', 'archive.sqlite-wal', 'archive.sqlite-shm']) {
    const p = path.join(dir, suffix);
    try { out[suffix] = fs.statSync(p).size; } catch { out[suffix] = 0; }
  }
  out.total = out['archive.sqlite'] + out['archive.sqlite-wal'] + out['archive.sqlite-shm'];
  return out;
}

function readRss(pid) {
  try {
    const text = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const m = /^VmRSS:\s+(\d+)\s+kB/m.exec(text);
    return m ? +(Number(m[1]) / 1024).toFixed(2) : null;
  } catch { return null; }
}

/** Spawn an isolated server with a strict V8 old-space cap. */
async function spawnInstance({ label = 'r3', port = PORT_BASE, dataDir, heapMb = 24 } = {}) {
  const dir = dataDir || mkdtemp(`huwayni-r3-${label}-`);
  const env = {
    ...process.env,
    DATA_DIR: dir,
    PORT: String(port),
    NODE_OPTIONS: `--max-old-space-size=${heapMb}`,
  };
  const proc = spawn(process.execPath, [SERVER_ENTRY], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '', stdout = '';
  proc.stderr.on('data', d => { stderr += d.toString(); });
  proc.stdout.on('data', d => { stdout += d.toString(); });
  const base = `http://127.0.0.1:${port}`;
  const inst = {
    label, port, base, dataDir: dir, proc, heapMb,
    get stderr() { return stderr; },
    get stdout() { return stdout; },
    rss: () => readRss(proc.pid),
    async health(timeoutMs = 20000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        try {
          const r = await fetch(base + '/api/health', { signal: AbortSignal.timeout(2000) });
          if (r.status === 200) return await r.json();
        } catch {}
        if (proc.exitCode !== null) throw new Error(`${label}: exited early (${proc.exitCode}); stderr=${stderr.slice(-1200)}`);
        await wait(80);
      }
      throw new Error(`${label}: no health on ${port}; stderr=${stderr.slice(-1200)}`);
    },
    async stop(removeDir = false) {
      if (proc.exitCode === null) {
        proc.kill('SIGTERM');
        const deadline = Date.now() + 5000;
        while (proc.exitCode === null && Date.now() < deadline) await wait(50);
        if (proc.exitCode === null) proc.kill('SIGKILL');
        await wait(120);
      }
      if (removeDir && fs.existsSync(dir)) {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
      }
    },
  };
  await inst.health();
  return inst;
}

/** Wait until boot-recovery FTS rebuild has populated fts_segments (and DB settles). */
async function waitForBootRecovery(dir, expectedSegments, timeoutMs = 60000) {
  const c = new DatabaseSync(path.join(dir, 'archive.sqlite'));
  c.exec('PRAGMA busy_timeout = 5000;');
  try {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const n = c.prepare('SELECT count(*) AS n FROM fts_segments').get().n;
        if (n === expectedSegments) { await wait(250); return true; }
      } catch {}
      await wait(150);
    }
    throw new Error(`boot recovery FTS rebuild timed out (expected ${expectedSegments})`);
  } finally { c.close(); }
}

/** Run the seeder as a separate constrained process; returns JSON printed on stdout. */
async function runSeeder(dir, heapMb = 48) {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [SEED_ENTRY], {
      env: { ...process.env, DATA_DIR: dir, NODE_OPTIONS: `--max-old-space-size=${heapMb}` },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '', err = '';
    proc.stdout.on('data', d => { out += d.toString(); });
    proc.stderr.on('data', d => { err += d.toString(); });
    proc.on('error', reject);
    proc.on('close', code => {
      if (code !== 0) return reject(new Error(`seeder exit ${code}: ${err.slice(-1500)}`));
      try { resolve(JSON.parse(out.trim().split('\n').pop())); }
      catch { reject(new Error(`seeder bad JSON: ${out.slice(-800)} err=${err.slice(-800)}`)); }
    });
  });
}

/** Execute a timed GET benchmark: `runs` sequential requests via fetch keep-alive. */
async function benchEndpoint(base, route, runs = 20, timeoutMs = 30000) {
  const samples = [];
  let status0 = 0, bytes = 0;
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    const r = await fetch(base + route, { signal: AbortSignal.timeout(timeoutMs) });
    const body = await r.arrayBuffer();
    samples.push(performance.now() - t);
    if (r.status !== 200) status0++;
    bytes = body.byteLength;
  }
  return { ...stats(samples), status: status0 === 0 ? 200 : 'NON-200', response_bytes: bytes };
}

/** 50 concurrent identical GETs; measures throughput and error count. */
async function benchConcurrency(base, route, concurrency = 50, timeoutMs = 60000) {
  const errors = [];
  const samples = [];
  let bytesTotal = 0;
  const t0 = performance.now();
  await Promise.all(Array.from({ length: concurrency }, async (_, i) => {
    const rt = performance.now();
    try {
      const r = await fetch(base + route, { signal: AbortSignal.timeout(timeoutMs) });
      const b = await r.arrayBuffer();
      if (r.status !== 200) errors.push(`#${i} status=${r.status}`);
      else bytesTotal += b.byteLength;
      samples.push(performance.now() - rt);
    } catch (e) { errors.push(`#${i} ${e.message}`); }
  }));
  const elapsedMs = performance.now() - t0;
  return {
    requests: concurrency,
    errors: errors.length,
    error_samples: errors.slice(0, 5),
    elapsed_ms: +elapsedMs.toFixed(2),
    throughput_rps: +(concurrency / (elapsedMs / 1000)).toFixed(2),
    bytes_total: bytesTotal,
    ...stats(samples),
  };
}

/** Live server whitelist (GET only, 4 paths, no load). */
async function liveWhitelistCheck() {
  const base = 'http://127.0.0.1:3780';
  const out = [];
  for (const p of ['/api/health', '/', '/app.js', '/app.css']) {
    try {
      const r = await fetch(base + p, { method: 'GET', signal: AbortSignal.timeout(4000) });
      out.push({ path: p, status: r.status });
    } catch (e) { out.push({ path: p, status: 'ERR', error: e.message }); }
  }
  return out;
}

module.exports = {
  ROOT, SERVER_ENTRY, SEED_ENTRY, PORT_BASE, wait, mkdtemp, stats, dbSizes, readRss,
  spawnInstance, waitForBootRecovery, runSeeder, benchEndpoint, benchConcurrency, liveWhitelistCheck,
};
