'use strict';
/**
 * Independent black-box QA suite: API contracts, auth state machine, Origin/CSRF,
 * Range streaming, adversarial inputs, rate limits and live read-only sanity.
 *
 * SAFETY: zero mutating requests to the live server. Every mutation/auth/edge case
 * runs against isolated instances with DATA_DIR in /tmp and NODE_OPTIONS=--max-old-space-size=48.
 * Run: NODE_OPTIONS=--max-old-space-size=48 node scripts/test_qa_api_suite.js
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const AdmZip = require('adm-zip');
const { signSession } = require('../src/server/crypto');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'src', 'client', 'dist');
const LIVE = 'https://mohamedadel.cfd/AlHuwainiArchive';
const wait = ms => new Promise(r => setTimeout(r, ms));
const ts = () => new Date().toISOString();
let nextPort = 3796;

const GROUPS = new Map();
function group(name) {
  if (!GROUPS.has(name)) GROUPS.set(name, { pass: 0, fail: 0, skip: 0, failures: [], notes: [] });
  return GROUPS.get(name);
}
const BUGS = [];
const SKIPS = [];

async function check(g, name, fn) {
  const stat = group(g);
  try {
    await fn();
    stat.pass++;
  } catch (err) {
    stat.fail++;
    const msg = `${g} :: ${name} -> ${err.message}`;
    stat.failures.push(msg);
    BUGS.push({ group: g, test: name, error: err.message });
    console.log(`  FAIL [${g}] ${name}: ${err.message}`);
  }
}
function skip(g, name, why) {
  group(g).skip++;
  SKIPS.push({ group: g, test: name, why });
  console.log(`  SKIP [${g}] ${name}: ${why}`);
}

/** Request helper with hard live-server safety guard. */
async function req(base, p, opts = {}, cookie = '') {
  const method = (opts.method || 'GET').toUpperCase();
  if (base === LIVE) {
    if (method !== 'GET') throw new Error(`SAFETY VIOLATION blocked ${method} ${p} on LIVE`);
    const safe = p === '/api/health' || p === '/api/lectures' || p === '/' || p === '/index.html'
      || p === '/app.js' || p === '/app.css' || p === '/manifest.webmanifest'
      || p === '/favicon.ico' || p === '/favicon.svg';
    if (!safe && !p.startsWith('/brand/') && !p.startsWith('/icons/') && !p.startsWith('/fonts/'))
      throw new Error(`SAFETY VIOLATION blocked live path ${p}`);
  }
  const headers = { ...(opts.headers || {}) };
  if (cookie) headers.Cookie = cookie;
  const init = { ...opts, headers };
  if (opts.body && typeof opts.body[Symbol.asyncIterator] === 'function') init.duplex = 'half';
  const r = await fetch(base + p, init);
  const buf = Buffer.from(await r.arrayBuffer());
  const ct = r.headers.get('content-type') || '';
  let data = null;
  if (ct.includes('application/json')) {
    try { data = JSON.parse(buf.toString('utf8')); } catch { data = null; }
  }
  return {
    status: r.status, headers: r.headers, buffer: buf,
    text: buf.toString('utf8'), data, setCookie: r.headers.get('set-cookie') || '',
  };
}
const j = (base, p, method = 'GET', body, cookie = '', headers = {}) => req(base, p, {
  method, headers: { 'Content-Type': 'application/json', ...headers },
  body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
}, cookie);
const cookieVal = sc => (sc.match(/ha_session=([^;]*)/) || [])[1] || '';
/** Stream N bytes in small blocks to keep parent RSS low under --max-old-space-size=48. */
async function* streamBytes(total, fill = 0x41) {
  const block = Buffer.alloc(Math.min(64 * 1024, total), fill);
  let left = total;
  while (left > 0) {
    const n = Math.min(left, block.length);
    yield n === block.length ? block : block.subarray(0, n);
    left -= n;
  }
}
async function* streamOversizedJson(size = 4 * 1024 * 1024 + 100) {
  yield Buffer.from('{"lecture_id":"qa-lec-1","description":"');
  yield* streamBytes(size, 0x41);
  yield Buffer.from('"}');
}
const noLeak = (text, secrets) => {
  for (const s of secrets) {
    if (!s) continue;
    if (text.includes(s)) {
      const ctx = text.slice(Math.max(0, text.indexOf(s) - 30), text.indexOf(s) + s.length + 30);
      throw new Error(`leaked secret/path ${JSON.stringify(s.slice(0, 60))} near ${JSON.stringify(ctx)}`);
    }
  }
};

function expectedInlineHashes() {
  const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  return [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
    .map(m => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`);
}
function checkBaselineHeaders(r) {
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(r.headers.get('referrer-policy'), 'same-origin');
  const csp = r.headers.get('content-security-policy') || '';
  assert.match(csp, /default-src 'self'/);
  assert.doesNotMatch(csp, /unsafe-eval/);
  for (const h of expectedInlineHashes()) assert.ok(csp.includes(h), `CSP missing inline hash ${h}`);
  return csp;
}

async function spawnIsolated(label) {
  const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), `huwayni-qa-${label}-`));
  const PORT = nextPort++;
  const base = `http://127.0.0.1:${PORT}`;
  const srv = spawn(process.execPath, [path.join(ROOT, 'src', 'server', 'index.js')], {
    env: { ...process.env, DATA_DIR, PORT: String(PORT), NODE_OPTIONS: '--max-old-space-size=48' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  srv.stderr.on('data', d => { stderr += d.toString(); });
  let up = false;
  for (let i = 0; i < 100; i++) {
    try { if ((await j(base, '/api/health')).status === 200) { up = true; break; } } catch {}
    await wait(100);
  }
  if (!up) throw new Error(`isolated server ${label} failed to start: ${stderr.slice(-600)}`);
  return {
    base, PORT, DATA_DIR, srv, stderr,
    async stop() {
      if (srv.exitCode === null && srv.signalCode === null) {
        await new Promise(resolve => {
          const timer = setTimeout(() => { try { srv.kill('SIGKILL'); } catch {} resolve(); }, 2000);
          srv.once('exit', () => { clearTimeout(timer); resolve(); });
          try { srv.kill('SIGTERM'); } catch { clearTimeout(timer); resolve(); }
        });
      }
      fs.rmSync(DATA_DIR, { recursive: true, force: true });
    },
  };
}

function seed(dbPath, DATA_DIR, { manySegments = false } = {}) {
  const db = new DatabaseSync(dbPath);
  const mediaDir = path.join(DATA_DIR, 'media', 'qa-lec-1');
  const coverDir = path.join(DATA_DIR, 'covers');
  fs.mkdirSync(mediaDir, { recursive: true });
  fs.mkdirSync(coverDir, { recursive: true });
  const original = path.join(mediaDir, 'original.mp3');
  const audio = path.join(mediaDir, 'audio.opus');
  const cover = path.join(coverDir, 'lec-qa-lec-1.png');
  fs.writeFileSync(original, Buffer.from('0123456789abcdefghij'));
  fs.writeFileSync(audio, Buffer.alloc(30, 0x42));
  fs.writeFileSync(cover, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]));
  const sheikhCover = path.join(coverDir, 'sheikh-qasheikh.png');
  fs.writeFileSync(sheikhCover, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x02]));
  db.prepare(`INSERT INTO lectures (id,title,description,category,tags_json,media_state,original_path,audio_path,cover_path,cover_sheikh,original_mime,duration_sec,last_position_sec,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    'qa-lec-1', 'محاضرة الاختبار', 'وصف اختباري', 'علم', '["اختبار"]', 'full',
    original, audio, cover, 'الشيخ القاسم', 'text/html; <script>alert(1)</script>', 120, 30, ts(), ts());
  db.prepare(`INSERT INTO lectures (id,title,description,category,tags_json,media_state,duration_sec,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(
    'qa-lec-2', 'محاضرة نصية', 'بدون وسائط', 'فقه', '[]', 'text_only', 60, ts(), ts());
  db.prepare(`INSERT INTO text_state (lecture_id,raw_text,formatted_text,approved_text,revision_no,word_hash) VALUES (?,?,?,?,?,?)`)
    .run('qa-lec-1', 'كلمة اختبار أولى', 'كلمة اختبار أولى', 'كلمة اختبار أولى', 1, 'hash1');
  db.prepare(`INSERT INTO notes (id,lecture_id,start_sec,end_sec,title,description,tags_json,category,origin,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
    'qa-note-1', 'qa-lec-1', 5, 12, 'ملاحظة اختبار', 'وصف الملاحظة اختبار', '["تنبيه"]', 'علم', 'manual', ts(), ts());
  db.prepare(`INSERT INTO series (id,title,description,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?)`)
    .run('qa-series-1', 'سلسلة الاختبار', 'وصف', 0, ts(), ts());
  db.prepare(`INSERT INTO series_items (series_id,lecture_id,sort_order) VALUES (?,?,?)`).run('qa-series-1', 'qa-lec-1', 0);
  db.prepare(`INSERT INTO text_revisions (id,lecture_id,kind,before_hash,after_hash,diff_json,created_at)
    VALUES (?,?,?,?,?,?,?)`).run('qa-rev-1', 'qa-lec-1', 'manual', 'h0', 'h1', '{}', ts());
  db.prepare(`INSERT INTO jobs (id,lecture_id,kind,status,progress,message,error,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?)`).run('qa-job-1', 'qa-lec-1', 'transcribe', 'done', 100, 'ok', '', ts(), ts());
  db.prepare(`INSERT INTO settings (key,value,updated_at) VALUES (?,?,?)`)
    .run('sheikh_covers', JSON.stringify({ 'الشيخ القاسم': { file: 'sheikh-qasheikh.png', key: 'sheikh-qasheikh', mime: 'image/png' } }), ts());
  db.prepare(`INSERT INTO settings (key,value,updated_at) VALUES (?,?,?)`)
    .run('nim_models_cache', JSON.stringify({ fetched_at: Date.now(), models: ['model-a', 'model-b'] }), ts());
  const insSeg = db.prepare(`INSERT INTO sync_segments (lecture_id,idx,start_ms,end_ms,text) VALUES (?,?,?,?,?)`);
  if (manySegments) {
    for (let i = 0; i < 45; i++) {
      insSeg.run('qa-lec-1', i, i * 20000, i * 20000 + 1500, `كلمة اختبار ${i}`);
    }
  } else {
    insSeg.run('qa-lec-1', 0, 1000, 3500, 'كلمة اختبار أولى');
    insSeg.run('qa-lec-1', 1, 4000, 6200, 'كلمة اختبار ثانية');
  }
  db.close();
  rebuildFts(dbPath);
  return { original, audio, cover, sheikhCover };
}
function rebuildFts(dbPath) {
  // Reuse the server's own index builder by calling its SQL through a temporary child is overkill;
  // insert equivalent FTS rows directly (same schema/tokenizer as db.js).
  const db = new DatabaseSync(dbPath);
  const lecRowid = db.prepare("SELECT rowid FROM lectures WHERE id='qa-lec-1'").get().rowid;
  const noteRowid = db.prepare("SELECT rowid FROM notes WHERE id='qa-note-1'").get().rowid;
  db.prepare(`INSERT INTO fts_lectures (rowid,title,description,tags,body) VALUES (?,?,?,?,?)`)
    .run(lecRowid, 'محاضره الاختبار', 'وصف اختباري', 'اختبار', 'كلمه اختبار اولي كلمه اختبار ثانيه');
  db.prepare(`INSERT INTO fts_notes (rowid,title,description,tags,category,body) VALUES (?,?,?,?,?,?)`)
    .run(noteRowid, 'ملاحظه اختبار', 'وصف الملاحظه اختبار', 'تنبيه', 'علم', 'ملاحظه اختبار وصف الملاحظه اختبار تنبيه علم');
  const ins = db.prepare(`INSERT INTO fts_segments (rowid,lecture_id,idx,start_ms,end_ms,body) VALUES (?,?,?,?,?,?)`);
  for (const s of db.prepare('SELECT id,lecture_id,idx,start_ms,end_ms,text FROM sync_segments').all()) {
    ins.run(s.id, s.lecture_id, s.idx, s.start_ms, s.end_ms, s.text.replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي'));
  }
  db.close();
}

/* ============ GROUP 1: LIVE READ-ONLY SANITY ============ */
async function liveSanity() {
  const g = '1. Live read-only sanity';
  let health;
  await check(g, 'GET /api/health 200 locked:true authenticated:false + baseline headers', async () => {
    health = await req(LIVE, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.ok, true);
    assert.equal(health.data.app, 'huwayni-archive');
    assert.equal(health.data.locked, true);
    assert.equal(health.data.authenticated, false);
    checkBaselineHeaders(health);
  });
  await check(g, 'GET /api/lectures returns 401', async () => {
    const r = await req(LIVE, '/api/lectures');
    assert.equal(r.status, 401);
    assert.equal(r.data.error, 'unauthorized');
  });
  await check(g, 'GET / returns 200 HTML + CSP hash matches dist/index.html inline script', async () => {
    const r = await req(LIVE, '/');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type') || '', /text\/html/);
    checkBaselineHeaders(r);
    assert.ok(expectedInlineHashes().length > 0, 'no inline script hashes computed');
  });
  for (const [file, mime] of [['/app.js', 'javascript'], ['/app.css', 'text/css']]) {
    await check(g, `GET ${file} 200 (${mime}) + baseline headers`, async () => {
      const r = await req(LIVE, file);
      assert.equal(r.status, 200);
      assert.match(r.headers.get('content-type') || '', new RegExp(mime));
      assert.ok(r.buffer.length > 1000);
      checkBaselineHeaders(r);
    });
  }
}

/* ============ GROUP 2: AUTH STATE MACHINE ============ */
const PASS = 'owner-pass-123';
async function authStateMachine() {
  const g = '2. Auth state machine';
  const s = await spawnIsolated('auth');
  try {
    const { base, DATA_DIR } = s;
    let cookie = '';
    await check(g, 'unlocked install: health locked:false authenticated:false', async () => {
      const h = await j(base, '/api/health');
      assert.equal(h.status, 200);
      assert.equal(h.data.locked, false);
      assert.equal(h.data.authenticated, false);
    });
    await check(g, 'unlocked install: all core GET routes work', async () => {
      for (const p of ['/api/stats', '/api/settings', '/api/nim/status', '/api/lectures', '/api/notes',
        '/api/series', '/api/search?q=test', '/api/search/windows?q=test', '/api/queue', '/api/jobs',
        '/api/covers/sheikhs', '/api/lectures/none', '/api/jobs/none', '/api/uploads/none']) {
        const r = await j(base, p);
        assert.ok(r.status === 200 || r.status === 404, `${p} -> ${r.status}`);
      }
    });
    await check(g, 'passphrase length bounds (<4 and >256 -> 400)', async () => {
      // Separate instance: settings-lock limiter allows only 5 requests / 5 min per IP.
      const sLen = await spawnIsolated('pass-len');
      try {
        assert.equal((await j(sLen.base, '/api/settings/lock', 'PUT', { passphrase: 'abc' })).status, 400);
        assert.equal((await j(sLen.base, '/api/settings/lock', 'PUT', { passphrase: 'x'.repeat(257) })).status, 400);
      } finally { await sLen.stop(); }
    });
    await check(g, 'set passphrase -> 200 locked:true', async () => {
      const r = await j(base, '/api/settings/lock', 'PUT', { passphrase: PASS });
      assert.equal(r.status, 200);
      assert.equal(r.data.locked, true);
    });
    await check(g, 'health after lock -> locked:true authenticated:false', async () => {
      const h = await j(base, '/api/health');
      assert.equal(h.data.locked, true);
      assert.equal(h.data.authenticated, false);
    });

    const lockedRoutes = [
      ['GET', '/api/stats'], ['GET', '/api/settings'], ['GET', '/api/nim/status'],
      ['GET', '/api/nim/models'], ['GET', '/api/lectures'], ['GET', '/api/lectures/qa-lec-1'],
      ['GET', '/api/notes'], ['GET', '/api/series'], ['GET', '/api/search?q=a'],
      ['GET', '/api/search/windows?q=a'], ['GET', '/api/queue'], ['GET', '/api/jobs'],
      ['GET', '/api/jobs/qa-job-1'], ['GET', '/api/uploads/qa'], ['GET', '/api/lectures/qa/revisions'],
      ['GET', '/api/lectures/qa/sync/json'], ['GET', '/api/lectures/qa/sync/srt'],
      ['GET', '/api/lectures/qa/sync/vtt'], ['GET', '/api/lectures/qa/cover'],
      ['GET', '/api/lectures/qa/media'], ['GET', '/api/covers/sheikhs'],
      ['GET', '/api/archive/export'], ['POST', '/api/uploads/init'],
      ['POST', '/api/notes'], ['POST', '/api/archive/import'],
      ['PUT', '/api/nim/key'], ['PUT', '/api/settings/lock'],
      ['PATCH', '/api/settings'], ['PATCH', '/api/lectures/qa'],
      ['DELETE', '/api/notes/qa-note-1'], ['DELETE', '/api/settings/lock'],
    ];
    for (const [method, p] of lockedRoutes) {
      await check(g, `locked ${method} ${p} -> 401`, async () => {
        const body = method === 'POST' && p === '/api/notes' ? { lecture_id: 'x' }
          : method === 'PUT' && p === '/api/settings/lock' ? { passphrase: PASS }
          : method === 'DELETE' && p === '/api/settings/lock' ? { passphrase: PASS }
          : method === 'POST' && p === '/api/uploads/init' ? { filename: 'a.mp3', total_size: 1 }
          : undefined;
        const r = await j(base, p, method, body);
        assert.equal(r.status, 401, `expected 401, got ${r.status}`);
        assert.equal(r.data?.error, 'unauthorized');
      });
    }
    await check(g, 'health and lock/verify remain reachable while locked', async () => {
      assert.equal((await j(base, '/api/health')).status, 200);
      const r = await j(base, '/api/lock/verify', 'POST', { passphrase: 'wrong' });
      assert.equal(r.status, 200);
      assert.equal(r.data.ok, false);
    });
    await check(g, 'PUT /api/settings/lock while locked without session -> 401 (see lockedRoutes)', async () => {
      // Already asserted in lockedRoutes with passphrase=PASS; verify attacker passphrase did not replace lock.
      assert.equal((await j(base, '/api/lock/verify', 'POST', { passphrase: 'attacker-pass' })).data.ok, false);
    });
    await check(g, 'wrong passphrase verify -> ok:false, no Set-Cookie', async () => {
      const r = await j(base, '/api/lock/verify', 'POST', { passphrase: 'wrong' });
      assert.equal(r.data.ok, false);
      assert.equal(r.setCookie, '');
    });
    let good;
    await check(g, 'correct passphrase -> signed HttpOnly SameSite=Strict cookie', async () => {
      good = await j(base, '/api/lock/verify', 'POST', { passphrase: PASS });
      assert.equal(good.status, 200);
      assert.equal(good.data.ok, true);
      assert.match(good.setCookie, /ha_session=[^;]+\.[^;]+/);
      assert.match(good.setCookie, /HttpOnly/);
      assert.match(good.setCookie, /SameSite=Strict/);
      assert.match(good.setCookie, /Path=\//);
      assert.match(good.setCookie, /Max-Age=\d+/);
      assert.doesNotMatch(good.setCookie, /Secure/);
      cookie = `ha_session=${cookieVal(good.setCookie)}`;
    });
    await check(g, 'valid cookie grants access + health authenticated:true', async () => {
      assert.equal((await j(base, '/api/health', 'GET', undefined, cookie)).data.authenticated, true);
      assert.equal((await j(base, '/api/lectures', 'GET', undefined, cookie)).status, 200);
      assert.equal((await j(base, '/api/settings', 'GET', undefined, cookie)).status, 200);
    });
    await check(g, 'tampered cookie rejected (401, authenticated:false)', async () => {
      const p = cookieVal(good.setCookie);
      const tampered = `ha_session=${p.slice(0, -2)}AA`;
      assert.equal((await j(base, '/api/lectures', 'GET', undefined, tampered)).status, 401);
      assert.equal((await j(base, '/api/health', 'GET', undefined, tampered)).data.authenticated, false);
      assert.equal((await j(base, '/api/lectures', 'GET', undefined, 'ha_session=tampered.token')).status, 401);
      assert.equal((await j(base, '/api/lectures', 'GET', undefined, '')).status, 401);
    });
    await check(g, 'expired but validly signed cookie rejected', async () => {
      const key = Buffer.from(fs.readFileSync(path.join(DATA_DIR, '.master.key'), 'utf8').trim(), 'hex');
      const expired = `ha_session=${signSession(key, -1000)}`;
      assert.equal((await j(base, '/api/lectures', 'GET', undefined, expired)).status, 401);
      assert.equal((await j(base, '/api/health', 'GET', undefined, expired)).data.authenticated, false);
      group(g).notes.push('expired-cookie test signed an expired token using the isolated .master.key fixture');
    });
    await check(g, 'DELETE /api/settings/lock wrong passphrase -> 403, still locked', async () => {
      const r = await j(base, '/api/settings/lock', 'DELETE', { passphrase: 'wrong' }, cookie);
      assert.equal(r.status, 403);
      assert.equal(r.data.error, 'passphrase mismatch');
      assert.equal((await j(base, '/api/health')).data.locked, true);
    });
    await check(g, 'DELETE /api/settings/lock correct -> 200, clears cookie, unlocks', async () => {
      const r = await j(base, '/api/settings/lock', 'DELETE', { passphrase: PASS }, cookie);
      assert.equal(r.status, 200);
      assert.equal(r.data.locked, false);
      assert.match(r.setCookie, /Max-Age=0/);
      assert.match(r.setCookie, /ha_session=;/);
      assert.equal((await j(base, '/api/health')).data.locked, false);
      assert.equal((await j(base, '/api/lectures')).status, 200);
    });
  } finally { await s.stop(); }
}

/* ============ GROUP 3: ORIGIN / CSRF / BASELINE HEADERS ============ */
async function originAndHeaders() {
  const g = '3. Origin / CSRF / baseline headers';
  const s = await spawnIsolated('csrf');
  try {
    const { base } = s;
    await check(g, 'baseline headers on /api/health, /, /app.js, /app.css', async () => {
      for (const p of ['/api/health', '/', '/app.js', '/app.css']) {
        const r = await req(base, p);
        assert.equal(r.status, 200);
        checkBaselineHeaders(r);
      }
      const hashes = expectedInlineHashes();
      const csp = checkBaselineHeaders(await req(base, '/'));
      assert.equal((csp.match(/'sha256-[^']+'/g) || []).length, hashes.length);
    });
    await j(base, '/api/settings/lock', 'PUT', { passphrase: PASS });
    const v = await j(base, '/api/lock/verify', 'POST', { passphrase: PASS });
    const cookie = `ha_session=${cookieVal(v.setCookie)}`;
    const evil = 'https://evil.example';
    await check(g, 'cross-origin POST /api/lock/verify -> 403', async () => {
      assert.equal((await j(base, '/api/lock/verify', 'POST', { passphrase: PASS }, '', { Origin: evil })).status, 403);
    });
    await check(g, 'cross-origin PUT /api/settings/lock -> 403', async () => {
      assert.equal((await j(base, '/api/settings/lock', 'PUT', { passphrase: 'x' }, cookie, { Origin: evil })).status, 403);
    });
    await check(g, 'cross-origin PATCH /api/settings -> 403', async () => {
      assert.equal((await j(base, '/api/settings', 'PATCH', { theme: { mode: 'light' } }, cookie, { Origin: evil })).status, 403);
    });
    await check(g, 'cross-origin DELETE /api/notes/x -> 403', async () => {
      const r = await j(base, '/api/notes/qa-note-1', 'DELETE', { confirm: 'DELETE' }, cookie, { Origin: evil });
      assert.equal(r.status, 403);
      assert.equal(r.data.error, 'forbidden origin');
    });
    await check(g, 'Origin: null and malformed Origin -> 403', async () => {
      assert.equal((await j(base, '/api/settings', 'PATCH', {}, cookie, { Origin: 'null' })).status, 403);
      assert.equal((await j(base, '/api/settings', 'PATCH', {}, cookie, { Origin: 'http://[bad' })).status, 403);
    });
    for (const origin of ['https://mohamedadel.cfd', `http://127.0.0.1:${s.PORT}`, 'http://localhost:3780']) {
      await check(g, `allowed Origin ${origin} passes`, async () => {
        const r = await j(base, '/api/settings', 'PATCH', { theme: {} }, cookie, { Origin: origin });
        assert.equal(r.status, 200, `origin ${origin} -> ${r.status}`);
      });
    }
    await check(g, 'GET with cross-origin Origin is not blocked', async () => {
      assert.equal((await j(base, '/api/lectures', 'GET', undefined, cookie, { Origin: evil })).status, 200);
    });
    await check(g, 'Origin with default HTTPS port (mohamedadel.cfd:443) normalizes to allowed host -> 200', async () => {
      assert.equal((await j(base, '/api/settings', 'PATCH', {}, cookie, { Origin: 'https://mohamedadel.cfd:443' })).status, 200);
    });
    await check(g, 'Origin with non-default port on allowed host (mohamedadel.cfd:8443) -> 403', async () => {
      assert.equal((await j(base, '/api/settings', 'PATCH', {}, cookie, { Origin: 'https://mohamedadel.cfd:8443' })).status, 403);
    });
    await check(g, 'no-cors style DELETE without Origin + valid session succeeds', async () => {
      const seedDb = path.join(s.DATA_DIR, 'archive.sqlite');
      const db = new DatabaseSync(seedDb);
      db.prepare(`INSERT INTO lectures (id,title,created_at,updated_at) VALUES ('csrf-lec','csrf',?,?)`).run(ts(), ts());
      db.close();
      const created = await j(base, '/api/notes', 'POST', { lecture_id: 'csrf-lec', title: 'n' }, cookie);
      assert.equal(created.status, 201);
      const del = await j(base, `/api/notes/${created.data.id}`, 'DELETE', { confirm: 'DELETE' }, cookie);
      assert.equal(del.status, 200);
      assert.equal((await j(base, '/api/notes?lecture_id=csrf-lec', 'GET', undefined, cookie)).data.length, 0);
    });
  } finally { await s.stop(); }
}

/* ============ GROUP 4: EVERY GET ENDPOINT CONTRACT ============ */
async function getContracts() {
  const g = '4. GET endpoint contracts';
  const s = await spawnIsolated('get');
  try {
    const { base, DATA_DIR } = s;
    const files = seed(path.join(DATA_DIR, 'archive.sqlite'), DATA_DIR, { manySegments: true });
    const masterKey = fs.readFileSync(path.join(DATA_DIR, '.master.key'), 'utf8').trim();
    const SECRET = 'NIM_SUPER_SECRET_9876543210';
    await check(g, 'PUT /api/nim/key stores encrypted; no secret leaked on GETs', async () => {
      assert.equal((await j(base, '/api/nim/key', 'PUT', { api_key: SECRET })).status, 200);
      for (const p of ['/api/settings', '/api/nim/status', '/api/stats']) {
        const r = await j(base, p);
        assert.equal(r.status, 200);
        noLeak(r.text, [SECRET, DATA_DIR, masterKey, 'archive.sqlite']);
      }
      assert.match((await j(base, '/api/nim/status')).data.masked, /••••/);
    });
    await check(g, 'GET /api/health shape', async () => {
      const r = await j(base, '/api/health');
      assert.equal(r.status, 200);
      assert.deepEqual(Object.keys(r.data).sort(), ['app', 'authenticated', 'locked', 'ok', 'time']);
      assert.equal(r.data.locked, false);
    });
    await check(g, 'GET /api/stats shape + no path leak', async () => {
      const r = await j(base, '/api/stats');
      assert.equal(r.status, 200);
      for (const k of ['lectures', 'total_hours', 'notes', 'series', 'disk_bytes', 'environment']) assert.ok(k in r.data, k);
      assert.equal(typeof r.data.disk_bytes, 'number');
      assert.equal(r.data.lectures, 2);
      noLeak(r.text, [DATA_DIR, masterKey, SECRET]);
    });
    await check(g, 'GET /api/settings shape', async () => {
      const r = await j(base, '/api/settings');
      assert.equal(r.status, 200);
      for (const k of ['theme', 'playback_defaults', 'nim']) assert.ok(k in r.data, k);
      assert.equal(typeof r.data.theme, 'object');
      assert.equal(r.data.nim.configured, true);
      noLeak(r.text, [SECRET, DATA_DIR, masterKey]);
    });
    await check(g, 'GET /api/nim/status shape', async () => {
      const r = await j(base, '/api/nim/status');
      assert.equal(r.status, 200);
      for (const k of ['configured', 'masked', 'model']) assert.ok(k in r.data, k);
      noLeak(r.text, [SECRET]);
    });
    await check(g, 'GET /api/nim/models cached shape', async () => {
      const r = await j(base, '/api/nim/models');
      assert.equal(r.status, 200);
      assert.equal(r.data.source, 'cache');
      assert.ok(Array.isArray(r.data.models) && r.data.models.includes('model-a'));
      assert.equal(typeof r.data.fetched_at, 'number');
    });
    skip(g, 'GET /api/nim/models?refresh=1 live upstream', 'external NVIDIA NIM network/key dependent');
    await check(g, 'GET /api/lectures shape + filters', async () => {
      const r = await j(base, '/api/lectures');
      assert.equal(r.status, 200);
      assert.ok(Array.isArray(r.data) && r.data.length === 2);
      const l = r.data.find(x => x.id === 'qa-lec-1');
      assert.equal(l.title, 'محاضرة الاختبار');
      assert.equal(l.segment_count, 45);
      assert.equal(l.has_audio, true);
      assert.equal(l.has_original, true);
      assert.equal(l.has_manual_cover, true);
      assert.match(l.cover_url, /^\/api\/lectures\/qa-lec-1\/cover\?v=/);
      assert.ok(Array.isArray(l.notes_preview));
      assert.deepEqual(l.tags, ['اختبار']);
      assert.equal('tags_json' in l, false);
      assert.equal((await j(base, '/api/lectures?category=علم')).data.length, 1);
      assert.equal((await j(base, '/api/lectures?media_state=text_only')).data.length, 1);
      assert.equal((await j(base, '/api/lectures?series=qa-series-1')).data.length, 1);
      assert.equal((await j(base, '/api/lectures?continue=1')).data.length, 1);
    });
    await check(g, 'GET /api/lectures/:id full shape', async () => {
      const r = await j(base, '/api/lectures/qa-lec-1');
      assert.equal(r.status, 200);
      for (const k of ['text', 'segments', 'notes', 'revisions', 'sync_revisions', 'series', 'jobs', 'transcript_status'])
        assert.ok(k in r.data, k);
      assert.equal(r.data.segments.length, 45);
      assert.equal(r.data.notes.length, 1);
      assert.equal(r.data.revisions.length, 1);
      assert.equal(r.data.series[0].id, 'qa-series-1');
    });
    await check(g, 'GET /api/lectures/unknown -> 404', async () => {
      assert.equal((await j(base, '/api/lectures/no-such-id')).status, 404);
    });
    await check(g, 'GET /api/notes and ?lecture_id filter', async () => {
      const all = await j(base, '/api/notes');
      assert.equal(all.status, 200);
      assert.equal(all.data.length, 1);
      assert.deepEqual(all.data[0].tags, ['تنبيه']);
      assert.equal('tags_json' in all.data[0], false, 'serializeNote (index.js:284) leaks raw tags_json alongside tags');
      assert.equal((await j(base, '/api/notes?lecture_id=qa-lec-1')).data.length, 1);
      assert.equal((await j(base, '/api/notes?lecture_id=missing')).data.length, 0);
    });
    await check(g, 'GET /api/series shape', async () => {
      const r = await j(base, '/api/series');
      assert.equal(r.status, 200);
      assert.equal(r.data.length, 1);
      assert.equal(r.data[0].id, 'qa-series-1');
      assert.deepEqual(r.data[0].items, [{ lecture_id: 'qa-lec-1', sort_order: 0 }]);
    });
    await check(g, 'GET /api/search shape', async () => {
      const r = await j(base, '/api/search?q=اختبار');
      assert.equal(r.status, 200);
      for (const k of ['lectures', 'notes', 'segments']) assert.ok(Array.isArray(r.data[k]), k);
      assert.ok(r.data.segments.length >= 40);
      assert.equal(typeof r.data.segments[0].start_sec, 'number');
    });
    await check(g, 'lecture/search responses expose no absolute DATA_DIR paths or secrets', async () => {
      for (const p of ['/api/lectures', '/api/lectures/qa-lec-1', '/api/search?q=اختبار']) {
        const r = await j(base, p);
        assert.equal(r.status, 200);
        noLeak(r.text, [DATA_DIR, masterKey, SECRET]);
      }
    });
    await check(g, 'GET /api/search?type=notes and ?type=lectures', async () => {
      const a = await j(base, '/api/search?q=اختبار&type=notes');
      const b = await j(base, '/api/search?q=اختبار&type=lectures');
      assert.equal(a.status, 200);
      assert.equal(b.status, 200);
      assert.ok(a.data.notes.length >= 1);
      assert.ok(b.data.lectures.length >= 1);
    });
    await check(g, 'GET /api/lectures/:id/export/unknown -> 400', async () => {
      const r = await req(base, '/api/lectures/qa-lec-1/export/unknown');
      assert.equal(r.status, 400);
    });
    await check(g, 'GET /api/search/windows clamping: limit=-5 -> 1 window', async () => {
      const r = await j(base, '/api/search/windows?q=اختبار&limit=-5&top=999');
      assert.equal(r.status, 200);
      assert.equal(r.data.windows.length, 1);
      assert.equal(r.data.windows[0].source_type, 'window');
      assert.ok(Array.isArray(r.data.windows[0].segment_idxs));
    });
    await check(g, 'GET /api/search/windows clamping: top=-3 -> 1 window', async () => {
      const r = await j(base, '/api/search/windows?q=اختبار&limit=999&top=-3');
      assert.equal(r.status, 200);
      assert.equal(r.data.windows.length, 1);
    });
    await check(g, 'GET /api/search/windows clamping: top=999 -> 30 windows', async () => {
      const r = await j(base, '/api/search/windows?q=اختبار&limit=999&top=999');
      assert.equal(r.status, 200);
      assert.equal(r.data.windows.length, 30);
    });
    await check(g, 'GET /api/search/windows defaults on NaN params -> 12 windows', async () => {
      const r = await j(base, '/api/search/windows?q=اختبار&limit=abc&top=abc');
      assert.equal(r.status, 200);
      assert.equal(r.data.windows.length, 12);
    });
    await check(g, 'GET /api/queue shape', async () => {
      const r = await j(base, '/api/queue');
      assert.equal(r.status, 200);
      for (const k of ['max_concurrency', 'active', 'queued', 'paused', 'free_mb']) assert.ok(k in r.data, k);
    });
    await check(g, 'GET /api/jobs shape + filters', async () => {
      const r = await j(base, '/api/jobs');
      assert.equal(r.status, 200);
      assert.ok(Array.isArray(r.data));
      assert.equal(r.data.find(x => x.id === 'qa-job-1').lecture_title, 'محاضرة الاختبار');
      for (const q of ['?status=done', '?status=active', '?kind=transcribe', '?q=qa-job-1',
        '?sort=oldest', '?sort=progress', '?sort=title', '?limit=-10']) {
        const rr = await j(base, '/api/jobs' + q);
        assert.equal(rr.status, 200, q);
        assert.ok(Array.isArray(rr.data));
      }
    });
    await check(g, 'GET /api/jobs/:id shape + 404 unknown', async () => {
      const r = await j(base, '/api/jobs/qa-job-1');
      assert.equal(r.status, 200);
      assert.equal(r.data.id, 'qa-job-1');
      assert.equal(r.data.result_json, null);
      assert.equal((await j(base, '/api/jobs/no-such-job')).status, 404);
    });
    await check(g, 'GET /api/uploads/:id shape + 404 unknown', async () => {
      const up = await j(base, '/api/uploads/init', 'POST', { filename: 'a.mp3', total_size: 10 });
      assert.equal(up.status, 200);
      const r = await j(base, `/api/uploads/${up.data.id}`);
      assert.equal(r.status, 200);
      assert.equal(r.data.received, 0);
      assert.equal(r.data.status, 'open');
      assert.equal((await j(base, '/api/uploads/no-such-upload')).status, 404);
      await j(base, `/api/uploads/${up.data.id}`, 'DELETE');
    });
    await check(g, 'GET /api/lectures/:id/revisions shape', async () => {
      const r = await j(base, '/api/lectures/qa-lec-1/revisions');
      assert.equal(r.status, 200);
      assert.ok(Array.isArray(r.data));
      assert.equal(r.data[0].id, 'qa-rev-1');
      assert.equal((await j(base, '/api/lectures/no-such/revisions')).data.length, 0);
    });
    for (const [fmt, mime, starts] of [['json', 'application/json', '{'], ['srt', 'text/plain', '1\n'],
      ['vtt', 'text/plain', 'WEBVTT']]) {
      await check(g, `GET /api/lectures/:id/sync/${fmt} shape`, async () => {
        const r = await req(base, `/api/lectures/qa-lec-1/sync/${fmt}`);
        assert.equal(r.status, 200);
        assert.match(r.headers.get('content-type') || '', new RegExp(mime));
        assert.match(r.headers.get('content-disposition') || '', /^attachment/);
        assert.ok(r.text.startsWith(starts));
        if (fmt === 'json') {
          assert.equal(r.data.schema, 'huwayni-archive/sync/v1');
          assert.equal(r.data.segments.length, 45);
          assert.equal(r.data.chapters.length, 1);
        }
      });
    }
    await check(g, 'GET /api/lectures/:id/sync/unknown -> 400; unknown lecture -> 400', async () => {
      assert.equal((await req(base, '/api/lectures/qa-lec-1/sync/xyz')).status, 400);
      assert.equal((await req(base, '/api/lectures/no-such/sync/json')).status, 400);
    });
    await check(g, 'GET /api/lectures/:id/cover + sheikh covers', async () => {
      const r = await req(base, '/api/lectures/qa-lec-1/cover');
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('content-type'), 'image/png');
      assert.equal(r.buffer.length, 10);
      assert.equal((await req(base, '/api/lectures/no-such/cover')).status, 404);
      const sh = await j(base, '/api/covers/sheikhs');
      assert.equal(sh.status, 200);
      assert.equal(sh.data.sheikhs[0].name, 'الشيخ القاسم');
      assert.equal(sh.data.sheikhs[0].key, 'sheikh-qasheikh');
      const img = await req(base, sh.data.sheikhs[0].url);
      assert.equal(img.status, 200);
      assert.equal(img.headers.get('content-type'), 'image/png');
      assert.equal((await req(base, '/api/covers/sheikhs/nope/image')).status, 404);
      // Sheikh fallback cover when no manual cover
      const db = new DatabaseSync(path.join(DATA_DIR, 'archive.sqlite'));
      db.prepare("UPDATE lectures SET cover_path=NULL WHERE id='qa-lec-2'").run();
      db.close();
      const fb = await req(base, '/api/lectures/qa-lec-2/cover');
      assert.equal(fb.status, 404); // qa-lec-2 has no cover_sheikh set
      void files;
    });
    await check(g, 'GET /api/archive/export 200 application/zip', async () => {
      const r = await req(base, '/api/archive/export');
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('content-type'), 'application/zip');
      assert.match(r.headers.get('content-disposition') || '', /attachment/);
      assert.equal(r.buffer.subarray(0, 4).toString('hex'), '504b0304');
      noLeak(r.text, [masterKey, SECRET]);
    });
    await check(g, 'GET /api/lectures/:id/media 200 + no MIME injection', async () => {
      const r = await req(base, '/api/lectures/qa-lec-1/media');
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('content-type'), 'audio/mpeg');
      assert.match(r.headers.get('content-disposition') || '', /^attachment/);
      assert.equal(r.buffer.toString(), '0123456789abcdefghij');
      assert.doesNotMatch(JSON.stringify([...r.headers]), /<script>/);
    });
  } finally { await s.stop(); }
}

/* ============ GROUP 5: RANGE / STREAMING ============ */
async function rangeStreaming() {
  const g = '5. Range / streaming';
  const s = await spawnIsolated('range');
  try {
    const { base, DATA_DIR } = s;
    seed(path.join(DATA_DIR, 'archive.sqlite'), DATA_DIR);
    const p = '/api/lectures/qa-lec-1/media';
    await check(g, 'valid Range bytes=0-9 -> 206 + Content-Range', async () => {
      const r = await req(base, p, { headers: { Range: 'bytes=0-9' } });
      assert.equal(r.status, 206);
      assert.equal(r.headers.get('content-range'), 'bytes 0-9/20');
      assert.equal(r.headers.get('content-length'), '10');
      assert.equal(r.headers.get('accept-ranges'), 'bytes');
      assert.equal(r.text, '0123456789');
    });
    await check(g, 'open-ended Range bytes=10- -> 206', async () => {
      const r = await req(base, p, { headers: { Range: 'bytes=10-' } });
      assert.equal(r.status, 206);
      assert.equal(r.headers.get('content-range'), 'bytes 10-19/20');
      assert.equal(r.text, 'abcdefghij');
    });
    await check(g, 'suffix Range bytes=-5 -> 206', async () => {
      const r = await req(base, p, { headers: { Range: 'bytes=-5' } });
      assert.equal(r.status, 206);
      assert.equal(r.headers.get('content-range'), 'bytes 15-19/20');
      assert.equal(r.text, 'fghij');
    });
    await check(g, 'suffix larger than size -> full 206', async () => {
      const r = await req(base, p, { headers: { Range: 'bytes=-999' } });
      assert.equal(r.status, 206);
      assert.equal(r.headers.get('content-range'), 'bytes 0-19/20');
    });
    for (const range of ['bytes=20-30', 'bytes=500-600', 'bytes=19-5', 'bytes=abc-def',
      'items=0-1', 'bytes=-0', 'bytes=', 'bytes=0-999']) {
      const expected = range === 'bytes=0-999' ? 206 : 416;
      await check(g, `Range ${range} -> ${expected}`, async () => {
        const r = await req(base, p, { headers: { Range: range } });
        assert.equal(r.status, expected, `got ${r.status}`);
        assert.equal(r.headers.get('content-range'), expected === 416 ? 'bytes */20' : 'bytes 0-19/20');
        assert.equal(r.headers.get('accept-ranges'), 'bytes');
      });
    }
    await check(g, 'Content-Type from extension only; no echoed original_mime', async () => {
      const db = new DatabaseSync(path.join(DATA_DIR, 'archive.sqlite'));
      db.prepare("UPDATE lectures SET original_mime=? WHERE id='qa-lec-1'").run('text/html; <script>alert(1)</script>');
      db.close();
      for (const hdrs of [{}, { Range: 'bytes=0-3' }]) {
        const r = await req(base, p, { headers: hdrs });
        assert.equal(r.headers.get('content-type'), 'audio/mpeg');
        assert.match(r.headers.get('content-disposition') || '', /^attachment; filename="media\.mp3"/);
        assert.doesNotMatch(JSON.stringify([...r.headers]), /<script>|text\/html/);
      }
    });
    await check(g, 'Content-Disposition has attachment + RFC5987 filename*', async () => {
      const r = await req(base, p, { headers: { Range: 'bytes=0-3' } });
      assert.equal(r.status, 206);
      const cd = r.headers.get('content-disposition') || '';
      assert.match(cd, /^attachment; filename="media\.mp3"; filename\*=UTF-8''/);
    });
    await check(g, 'kind=audio maps .opus to audio/ogg', async () => {
      const r = await req(base, '/api/lectures/qa-lec-1/media?kind=audio');
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('content-type'), 'audio/ogg');
    });
    await check(g, 'text_only media_state -> 404 on media', async () => {
      assert.equal((await req(base, '/api/lectures/qa-lec-2/media')).status, 404);
    });
  } finally { await s.stop(); }
}

/* ============ GROUP 6: ADVERSARIAL INPUTS ============ */
async function adversarial() {
  const g = '6. Adversarial inputs';
  const s = await spawnIsolated('adversarial');
  try {
    const { base, DATA_DIR } = s;
    const files = seed(path.join(DATA_DIR, 'archive.sqlite'), DATA_DIR);
    const OUTSIDE = path.join(os.tmpdir(), `huwayni-qa-outside-${process.pid}.txt`);
    fs.writeFileSync(OUTSIDE, 'TOP_SECRET_OUTSIDE_DATA_DIR');
    try {
      await check(g, 'oversized JSON >4MB -> 413', async () => {
        const r = await req(base, '/api/notes', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: streamOversizedJson(),
        });
        assert.equal(r.status, 413);
        assert.equal(r.data.error, 'payload too large');
      });
      await check(g, 'malformed JSON -> 400 bounded error', async () => {
        const r = await j(base, '/api/notes', 'POST', '{not valid json');
        assert.ok(r.status === 400 || r.status === 401, `got ${r.status}`);
        assert.deepEqual(Object.keys(r.data || {}), ['error']);
      });
      await check(g, 'bad upload offsets/gaps rejected (400)', async () => {
        const up = (await j(base, '/api/uploads/init', 'POST', { filename: 'chunk.mp3', total_size: 1000 })).data;
        for (const offset of ['-1', 'abc', '1', '1001', '1.5']) {
          const r = await req(base, `/api/uploads/${up.id}/chunk?offset=${offset}`, {
            method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: Buffer.from('abc'),
          });
          assert.equal(r.status, 400, `offset=${offset} -> ${r.status}`);
        }
        assert.equal((await j(base, `/api/uploads/${up.id}`)).data.received, 0);
        await j(base, `/api/uploads/${up.id}`, 'DELETE');
      });
      await check(g, 'chunk exceeding total_size -> 413', async () => {
        const up = (await j(base, '/api/uploads/init', 'POST', { filename: 'small.mp3', total_size: 10 })).data;
        const r = await req(base, `/api/uploads/${up.id}/chunk?offset=0`, {
          method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: Buffer.alloc(11, 1),
        });
        assert.equal(r.status, 413);
        assert.equal((await j(base, `/api/uploads/${up.id}`)).data.received, 0);
        await j(base, `/api/uploads/${up.id}`, 'DELETE');
      });
      await check(g, 'chunk >8MiB -> 413', async () => {
        const up = (await j(base, '/api/uploads/init', 'POST', { filename: 'big.mp3', total_size: 20 * 1024 * 1024 })).data;
        const r = await req(base, `/api/uploads/${up.id}/chunk?offset=0`, {
          method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: streamBytes(8 * 1024 * 1024 + 1, 1),
        });
        assert.equal(r.status, 413);
        assert.equal((await j(base, `/api/uploads/${up.id}`)).data.received, 0);
        await j(base, `/api/uploads/${up.id}`, 'DELETE');
      });
      await check(g, 'path traversal strings in DB cover_path/audio_path -> 404, no file read', async () => {
        const db = new DatabaseSync(path.join(DATA_DIR, 'archive.sqlite'));
        // Clear sheikh fallback so a rejected cover_path cannot be confused with fallback cover.
        db.prepare("UPDATE lectures SET cover_sheikh='' WHERE id='qa-lec-1'").run();
        for (const evil of ['/etc/passwd', '../../../../etc/passwd', '..\\..\\etc\\passwd']) {
          db.prepare('UPDATE lectures SET cover_path=? WHERE id=?').run(evil, 'qa-lec-1');
          const c = await req(base, '/api/lectures/qa-lec-1/cover');
          assert.equal(c.status, 404, `cover_path=${evil} -> ${c.status}`);
          assert.doesNotMatch(c.text, /root:/);
        }
        db.prepare("UPDATE lectures SET original_path=NULL, audio_path=? WHERE id='qa-lec-1'").run('/etc/passwd');
        const m = await req(base, '/api/lectures/qa-lec-1/media');
        assert.equal(m.status, 404);
        assert.doesNotMatch(m.text, /root:/);
        db.prepare('UPDATE lectures SET original_path=?, audio_path=?, cover_path=?, cover_sheikh=? WHERE id=?')
          .run(files.original, files.audio, files.cover, 'الشيخ القاسم', 'qa-lec-1');
        db.close();
      });
      await check(g, 'relative traversal cover_path cannot read outside DATA_DIR (no /etc/passwd)', async () => {
        const db = new DatabaseSync(path.join(DATA_DIR, 'archive.sqlite'));
        db.prepare("UPDATE lectures SET cover_sheikh='', cover_path=? WHERE id='qa-lec-1'").run('../../../etc/passwd');
        const c = await req(base, '/api/lectures/qa-lec-1/cover');
        assert.doesNotMatch(c.text, /root:/);
        assert.ok(c.status === 404 || c.status === 200, `unexpected ${c.status}`);
        db.prepare('UPDATE lectures SET cover_path=?, cover_sheikh=? WHERE id=?')
          .run(files.cover, 'الشيخ القاسم', 'qa-lec-1');
        db.close();
      });
      await check(g, 'symlink escape on cover + delete cannot read/delete outside file', async () => {
        const db = new DatabaseSync(path.join(DATA_DIR, 'archive.sqlite'));
        db.prepare(`INSERT INTO lectures (id,title,created_at,updated_at) VALUES ('qa-sym-lec','sym',?,?)`).run(ts(), ts());
        const link = path.join(DATA_DIR, 'covers', 'escape.png');
        try { fs.symlinkSync(OUTSIDE, link); } catch {}
        db.prepare('UPDATE lectures SET cover_path=? WHERE id=?').run(link, 'qa-sym-lec');
        const c = await req(base, '/api/lectures/qa-sym-lec/cover');
        assert.equal(c.status, 404);
        assert.doesNotMatch(c.text, /TOP_SECRET/);
        const del = await j(base, '/api/lectures/qa-sym-lec', 'DELETE', { confirm: 'DELETE' });
        assert.equal(del.status, 200);
        assert.equal(fs.existsSync(OUTSIDE), true, 'outside file must survive delete');
        assert.equal(fs.readFileSync(OUTSIDE, 'utf8'), 'TOP_SECRET_OUTSIDE_DATA_DIR');
        db.close();
      });
      await check(g, 'zip-slip manifest rejected (400) with no escape', async () => {
        const payload = Buffer.from('PWNED');
        const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
        const evil = new AdmZip();
        evil.addFile('manifest.json', Buffer.from(JSON.stringify({
          app: 'huwayni-archive', schema_version: 1, created_at: ts(), counts: {},
          files: [{ path: '../escaped-qa.txt', size: payload.length, sha256 }],
        })));
        evil.addFile('../escaped-qa.txt', payload);
        const r = await req(base, '/api/archive/import?mode=merge', {
          method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: evil.toBuffer(),
        });
        assert.equal(r.status, 400);
        assert.equal(fs.existsSync(path.join(path.dirname(DATA_DIR), 'escaped-qa.txt')), false);
      });
      await check(g, 'bad ZIP magic rejected (400)', async () => {
        const r = await req(base, '/api/archive/import?mode=merge', {
          method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: Buffer.from('NOT_A_ZIP_FILE'),
        });
        assert.equal(r.status, 400);
      });
      await check(g, 'replace without confirm=DELETE rejected (400)', async () => {
        const zip = new AdmZip();
        zip.addFile('manifest.json', Buffer.from('{}'));
        const r = await req(base, '/api/archive/import?mode=replace', {
          method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: zip.toBuffer(),
        });
        assert.equal(r.status, 400);
        assert.match(r.data.error || '', /confirm/);
      });
      await check(g, 'replace without confirm via DELETE lecture/notes rejected (400)', async () => {
        assert.equal((await j(base, '/api/lectures/qa-lec-1', 'DELETE', {})).status, 400);
        assert.equal((await j(base, '/api/notes/qa-note-1', 'DELETE', {})).status, 400);
      });
    } finally {
      try { fs.unlinkSync(OUTSIDE); } catch {}
    }
  } finally { await s.stop(); }
}

/* ============ GROUP 7: RATE LIMITING (isolated bursts) ============ */
async function rateLimits() {
  const g = '7. Rate limiting';
  const s1 = await spawnIsolated('rl-verify');
  try {
    await check(g, 'POST /api/lock/verify burst: 10 allowed, 11th -> 429 + Retry-After', async () => {
      let allowed = 0;
      for (let i = 0; i < 15; i++) {
        const r = await j(s1.base, '/api/lock/verify', 'POST', { passphrase: 'wrong' });
        if (r.status === 429) {
          assert.ok(Number(r.headers.get('retry-after')) >= 1);
          assert.equal(allowed, 10, `expected 10 allowed, got ${allowed}`);
          return;
        }
        assert.equal(r.status, 200);
        allowed++;
      }
      throw new Error(`no 429 after ${allowed} requests`);
    });
  } finally { await s1.stop(); }
  const s2 = await spawnIsolated('rl-lock');
  try {
    await check(g, 'DELETE /api/settings/lock burst: 5 allowed, 6th -> 429', async () => {
      let allowed = 0;
      for (let i = 0; i < 10; i++) {
        const r = await j(s2.base, '/api/settings/lock', 'DELETE', { passphrase: 'wrong' });
        if (r.status === 429) {
          assert.equal(allowed, 5, `expected 5 allowed, got ${allowed}`);
          return;
        }
        assert.equal(r.status, 403);
        allowed++;
      }
      throw new Error(`no 429 after ${allowed} requests`);
    });
  } finally { await s2.stop(); }
  const s3 = await spawnIsolated('rl-export');
  try {
    await check(g, 'GET /api/archive/export burst: 5 allowed, 6th -> 429', async () => {
      let allowed = 0;
      for (let i = 0; i < 8; i++) {
        const r = await req(s3.base, '/api/archive/export');
        if (r.status === 429) {
          assert.equal(allowed, 5, `expected 5 allowed, got ${allowed}`);
          return;
        }
        assert.equal(r.status, 200);
        allowed++;
      }
      throw new Error(`no 429 after ${allowed} requests`);
    });
  } finally { await s3.stop(); }
}

(async () => {
  console.log('=== HUWAYNI ARCHIVE v1.2.0 BLACK-BOX QA API & SECURITY SUITE ===');
  await liveSanity();
  await authStateMachine();
  await originAndHeaders();
  await getContracts();
  await rangeStreaming();
  await adversarial();
  await rateLimits();
  console.log('\n=== GROUP SUMMARY ===');
  let tp = 0, tf = 0, tsk = 0;
  for (const [name, st] of GROUPS) {
    console.log(`${name}: PASS ${st.pass} | FAIL ${st.fail} | SKIP ${st.skip}`);
    tp += st.pass; tf += st.fail; tsk += st.skip;
    for (const n of st.notes) console.log(`  NOTE: ${n}`);
  }
  console.log(`TOTAL: PASS ${tp} | FAIL ${tf} | SKIP ${tsk}`);
  if (BUGS.length) {
    console.log('\n=== FAILURES / POTENTIAL BUGS ===');
    for (const b of BUGS) console.log(`- [${b.group}] ${b.test}: ${b.error}`);
  }
  if (SKIPS.length) {
    console.log('\n=== SKIPPED ===');
    for (const sk of SKIPS) console.log(`- [${sk.group}] ${sk.test}: ${sk.why}`);
  }
  process.exitCode = tf ? 1 : 0;
})().catch(e => { console.error('QA SUITE CRASHED:', e); process.exitCode = 1; });
