/* Shared helpers for the independent v1.2.0 client QA suite. Read-only; no live mutations. */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const ESBUILD = path.join(ROOT, 'src/client/node_modules/esbuild/bin/esbuild');
const CACHE = Object.create(null);

function read(rel) {
  if (!(rel in CACHE)) CACHE[rel] = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  return CACHE[rel];
}
function exists(rel) { return fs.existsSync(path.join(ROOT, rel)); }
function lines(rel) { return read(rel).split(/\r?\n/); }

class Suite {
  constructor(name) {
    this.name = name;
    this.results = [];
  }
  check(name, fn) {
    try {
      const out = fn();
      if (out && typeof out.then === 'function') {
        this.results.push({ name, ok: false, detail: '', async: out });
        return;
      }
      const ok = out === true || out === undefined;
      this.results.push({ name, ok, detail: ok ? '' : String(out || 'assertion failed') });
    } catch (e) {
      this.results.push({ name, ok: false, detail: `${e.message}` });
    }
  }
  async reportAsync() {
    for (const r of this.results) {
      if (!r.async) continue;
      try {
        const detail = await r.async;
        r.ok = detail === true || detail === undefined;
        r.detail = r.ok ? '' : String(detail || 'assertion failed');
      } catch (e) { r.ok = false; r.detail = `${e.message}`; }
      delete r.async;
    }
    return this.report();
  }
  report() {
    const pass = this.results.filter(r => r.ok).length;
    const fail = this.results.length - pass;
    console.log(`\n=== ${this.name}: ${pass}/${this.results.length} PASS, ${fail} FAIL ===`);
    for (const r of this.results) {
      if (!r.ok) console.log(`  FAIL  ${r.name} :: ${r.detail}`);
    }
    console.log(`  ${fail === 0 ? 'GROUP PASS' : 'GROUP FAIL'}: ${this.name}`);
    return { name: this.name, pass, fail, total: this.results.length, failures: this.results.filter(r => !r.ok) };
  }
}

function assert(cond, msg) { if (!cond) throw new Error(msg); }
function eq(actual, expected, msg) {
  if (actual !== expected) throw new Error(`${msg || 'not equal'}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
}
function deepEq(actual, expected, msg) {
  const a = JSON.stringify(actual), b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${msg || 'deep not equal'}: got ${a}, want ${b}`);
}
function near(actual, expected, tol, msg) {
  if (!(Math.abs(actual - expected) <= tol)) throw new Error(`${msg || 'not near'}: got ${actual}, want ${expected}±${tol}`);
}

/** Bundle an actual client module with esbuild (cjs/node) and evaluate with tiny browser stubs. */
function bundleModule(rel, stubs = {}) {
  const code = execFileSync(ESBUILD, [rel, '--bundle', '--format=cjs', '--platform=node'], {
    cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  });
  const win = Object.assign({
    location: { pathname: '/', href: 'https://mohamedadel.cfd/AlHuwainiArchive/' },
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    addEventListener() {}, removeEventListener() {},
    setTimeout, clearTimeout, setInterval, clearInterval,
    navigator: { userAgent: 'node-qa', language: 'ar' },
  }, stubs.window || {});
  const doc = Object.assign({
    documentElement: { style: { setProperty() {}, removeProperty() {} }, dataset: {}, classList: { add() {}, remove() {} } },
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, addEventListener() {} }),
    addEventListener() {}, removeEventListener() {},
    contains: () => false,
    activeElement: null,
  }, stubs.document || {});
  win.document = doc;
  win.window = win;
  win.self = win;
  const mod = { exports: {} };
  const bundledRequire = (id) => {
    if (id === 'react' || id === 'react-dom' || id.startsWith('react/')) {
      try { return require(path.join(ROOT, 'src/client/node_modules', id)); } catch { return require(id); }
    }
    try { return require(id); } catch { return {}; }
  };
  const fn = new Function('module', 'exports', 'require', 'window', 'document', 'navigator', 'self', 'globalThis', code);
  fn(mod, mod.exports, bundledRequire, win, doc, win.navigator, win, win);
  return { exports: mod.exports, window: win, document: doc };
}

function md5File(rel) {
  return crypto.createHash('md5').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex');
}
function md5Buffer(buf) {
  return crypto.createHash('md5').update(buf).digest('hex');
}

function lineOf(rel, needle) {
  const idx = lines(rel).findIndex(l => l.includes(needle));
  return idx < 0 ? null : idx + 1;
}

module.exports = { ROOT, ESBUILD, read, exists, lines, Suite, assert, eq, deepEq, near, bundleModule, md5File, md5Buffer, lineOf };
