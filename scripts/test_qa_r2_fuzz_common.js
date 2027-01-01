/* Shared deterministic PRNG, isolated-server harness and response assertions for QA R2 fuzz suites.
 * Read-only helper; never touches the live server. */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const REQUIRED_HEADERS = [
  'x-content-type-options',
  'x-frame-options',
  'referrer-policy',
  'content-security-policy',
];
const STACK_LEAK_RE = /\bat\s+[\w.<>]+\s*\(|SQLITE_ERROR|node:internal[/\\]|TypeError:|RangeError:|SyntaxError:|"stack"\s*:/i;
const wait = ms => new Promise(r => setTimeout(r, ms));

/** Deterministic 32-bit PRNG so every failure reproduces from its seed. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = (r, lo, hi) => lo + r() * (hi - lo);
const rndInt = (r, lo, hi) => Math.floor(rnd(r, lo, hi + 1));
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];

function group(name) { return { name, pass: 0, fail: 0, skip: 0, failures: [], skips: [] }; }

/** Record a single deterministic check with a reproducible minimal repro on failure. */
function check(g, seed, label, fn) {
  try {
    const out = fn();
    if (out && typeof out.then === 'function') throw new Error('use checkAsync for async checks');
    g.pass++;
  } catch (err) {
    g.fail++;
    g.failures.push({ seed, label, error: err.message });
  }
}
async function checkAsync(g, seed, label, fn) {
  try { await fn(); g.pass++; }
  catch (err) { g.fail++; g.failures.push({ seed, label, error: err.message }); }
}
function skip(g, seed, label, why) {
  g.skip++;
  g.skips.push({ seed, label, why });
}

function printGroup(g) {
  console.log(`  ${g.name}: PASS=${g.pass} FAIL=${g.fail} SKIP=${g.skip}`);
  for (const f of g.failures) console.log(`    FAIL seed=${f.seed} ${f.label} :: ${f.error}`);
  for (const s of g.skips) console.log(`    SKIP seed=${s.seed} ${s.label} :: ${s.why}`);
  return g.fail;
}

async function startIsolated(port) {
  const dataDir = fs.mkdtempSync(path.join('/tmp', 'huwayni-qa-r2-fuzz-'));
  const proc = spawn(process.execPath, [path.join(ROOT, 'src/server/index.js')], {
    env: { ...process.env, DATA_DIR: dataDir, PORT: String(port), NODE_OPTIONS: '--max-old-space-size=32' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  proc.stderr.on('data', d => { stderr += d.toString(); });
  const base = `http://127.0.0.1:${port}`;
  let up = false;
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(base + '/api/health');
      if (r.status === 200) { up = true; break; }
    } catch {}
    await wait(100);
  }
  if (!up) throw new Error(`isolated server failed to start: ${stderr.slice(-1500)}`);
  return {
    base, dataDir, proc,
    get stderr() { return stderr; },
    async stop() {
      if (proc.exitCode === null) {
        proc.kill('SIGTERM');
        for (let i = 0; i < 40 && proc.exitCode === null; i++) await wait(50);
        if (proc.exitCode === null) proc.kill('SIGKILL');
        for (let i = 0; i < 20 && proc.exitCode === null; i++) await wait(50);
      }
      try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
    },
  };
}

async function req(base, method, urlPath, { body, rawBody, headers = {} } = {}) {
  const init = { method, headers: { ...headers } };
  if (rawBody !== undefined) {
    init.body = rawBody;
    if (!init.headers['Content-Type']) init.headers['Content-Type'] = 'application/json';
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    if (!init.headers['Content-Type']) init.headers['Content-Type'] = 'application/json';
  }
  let res, text;
  try {
    res = await fetch(base + urlPath, init);
    text = await res.text();
  } catch (err) {
    return { status: 0, headers: new Headers(), text: '', json: null, jsonValid: true, stackLeak: false, networkError: err.message };
  }
  const ct = res.headers.get('content-type') || '';
  let json = null, jsonValid = true;
  if (ct.includes('application/json')) {
    try { json = JSON.parse(text); }
    catch { jsonValid = false; }
  }
  return {
    status: res.status, headers: res.headers, text, json, jsonValid,
    stackLeak: STACK_LEAK_RE.test(text),
    networkError: null,
  };
}

/** Assert the universal response contract for every fuzz response. */
function assertResponseClean(r, { allowed = null } = {}) {
  if (r.networkError) throw new Error(`network error: ${r.networkError}`);
  if (r.status >= 500) throw new Error(`HTTP ${r.status} (server error) body=${r.text.slice(0, 240)}`);
  if (allowed && !allowed.includes(r.status)) throw new Error(`unexpected HTTP ${r.status}, want ${allowed.join('/')} body=${r.text.slice(0, 200)}`);
  if (!r.jsonValid) throw new Error(`invalid JSON in application/json response: ${r.text.slice(0, 200)}`);
  if (r.stackLeak) throw new Error(`stack/internal detail leaked: ${r.text.slice(0, 200)}`);
  const missing = REQUIRED_HEADERS.filter(h => !r.headers.get(h));
  if (missing.length) throw new Error(`missing baseline headers: ${missing.join(', ')}`);
}

function lineOf(rel, needle) {
  const lines = fs.readFileSync(path.join(ROOT, rel), 'utf8').split(/\r?\n/);
  const i = lines.findIndex(l => l.includes(needle));
  return i < 0 ? `${rel}:?` : `${rel}:${i + 1}`;
}

module.exports = {
  ROOT, REQUIRED_HEADERS, wait, mulberry32, rnd, rndInt, pick,
  group, check, checkAsync, skip, printGroup, startIsolated, req, assertResponseClean, lineOf,
};
