'use strict';
/** QA R3 red-team shared harness: isolated server spawn + raw http.request control.
 *  Live server is never contacted. All probes target a throwaway DATA_DIR instance. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const wait = ms => new Promise(r => setTimeout(r, ms));
const nowIso = () => new Date().toISOString();

function startIsolated(port) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'huwayni-qa-r3-redteam-'));
  const proc = spawn(process.execPath, [path.join(ROOT, 'src/server/index.js')], {
    env: { ...process.env, DATA_DIR: dataDir, PORT: String(port), NODE_OPTIONS: '--max-old-space-size=24' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  proc.stderr.on('data', d => { stderr += d.toString(); });
  const base = `http://127.0.0.1:${port}`;
  return {
    base, port, dataDir, proc,
    get stderr() { return stderr; },
    async ready() {
      for (let i = 0; i < 100; i++) {
        try {
          const r = await raw(base, 'GET', '/api/health', { headers: { Host: `127.0.0.1:${port}` } });
          if (r.status === 200) return true;
        } catch {}
        await wait(100);
      }
      throw new Error(`isolated server failed to start: ${stderr.slice(-1200)}`);
    },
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

/** Raw HTTP request: no undici/fetch header normalization, explicit socket close, bounded body. */
function raw(base, method, urlPath, { headers = {}, body, timeoutMs = 10000, maxBody = 4 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlPath, base);
    const req = http.request({
      hostname: u.hostname, port: u.port, path: u.pathname + u.search,
      method, headers, agent: false,
    }, res => {
      const chunks = [];
      let bytes = 0;
      res.on('data', c => {
        bytes += c.length;
        if (bytes <= maxBody) chunks.push(c);
      });
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null, jsonValid = true;
        if ((res.headers['content-type'] || '').includes('application/json')) {
          try { json = JSON.parse(buf.toString('utf8')); } catch { jsonValid = false; }
        }
        resolve({ status: res.statusCode, headers: res.headers, rawHeaders: res.rawHeaders,
          body: buf, text: buf.toString('utf8'), json, jsonValid, truncated: bytes > maxBody });
      });
      res.on('error', reject);
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`probe timeout after ${timeoutMs}ms`)));
    req.on('error', reject);
    if (body !== undefined) req.end(body); else req.end();
  });
}
/** JSON helper on top of raw(); returns status/json/headers/set-cookie. */
function j(base, method, urlPath, body, headers = {}) {
  const h = { ...headers };
  const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body), 'utf8');
  if (payload) {
    h['Content-Type'] = h['Content-Type'] || 'application/json';
    h['Content-Length'] = String(payload.length);
  }
  return raw(base, method, urlPath, { headers: h, body: payload });
}
const cookieVal = r => (String(r.headers['set-cookie'] || '').match(/ha_session=([^;]*)/) || [])[1] || '';
const masterKey = dataDir => Buffer.from(fs.readFileSync(path.join(dataDir, '.master.key'), 'utf8').trim(), 'hex');
function signSession(key, expMs = Date.now() + 86400000) {
  const payload = Buffer.from(JSON.stringify({ v: 1, exp: expMs })).toString('base64url');
  const sig = crypto.createHmac('sha256', key).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}
function deriveLock(pass, salt) { return crypto.scryptSync(String(pass), salt, 32).toString('hex'); }

function group(name) { return { name, pass: 0, fail: 0, results: [], findings: [] }; }
async function probe(g, label, fn) {
  try {
    const r = await fn();
    if (!r || typeof r.ok !== 'boolean') throw new Error('probe must return {ok,...}');
    if (r.ok) g.pass++; else g.fail++;
    g.results.push({ label, ...r });
    if (r.class === 'vuln') g.findings.push({ label, ...r });
    return r;
  } catch (err) {
    g.fail++;
    g.results.push({ label, ok: false, class: 'error', detail: err.message });
    return { ok: false, class: 'error', detail: err.message };
  }
}
function printGroup(g) {
  console.log(`\n=== ${g.name}: PASS=${g.pass} FAIL=${g.fail} ===`);
  for (const r of g.results) {
    console.log(`  [${r.ok ? 'PASS' : 'FAIL'}] (${r.class || '?'}) ${r.label} :: ${r.detail}`);
    if (r.repro) console.log(`       repro: ${r.repro}`);
    if (r.loc) console.log(`       suspected: ${r.loc}`);
  }
  return g.fail;
}
function lineOf(rel, needle) {
  const lines = fs.readFileSync(path.join(ROOT, rel), 'utf8').split(/\r?\n/);
  const i = lines.findIndex(l => l.includes(needle));
  return `${rel}:${i < 0 ? '?' : i + 1}`;
}
/** Minimal ZIP builder (store method, no external deps) for precise path/metadata control. */
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}
function zipStore(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(String(e.data), 'utf8');
    const crc = crc32(data);
    const flags = e.utf8 ? 0x0800 : 0;
    const mode = e.mode || 0o100644;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(flags, 6);
    lh.writeUInt16LE(0, 8); lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    locals.push(lh, name, data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(flags, 8); ch.writeUInt16LE(0, 10); ch.writeUInt16LE(0, 12); ch.writeUInt16LE(0, 14);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(name.length, 28); ch.writeUInt16LE(0, 30); ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34); ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE((mode << 16) >>> 0, 38); ch.writeUInt32LE(offset, 42);
    centrals.push(ch, name);
    offset += lh.length + name.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

module.exports = {
  ROOT, wait, nowIso, startIsolated, raw, j, cookieVal, masterKey, signSession, deriveLock,
  group, probe, printGroup, lineOf, crc32, zipStore,
};
