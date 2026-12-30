'use strict';
/** Isolated verification of manual + sheikh default cover images (never touches live data). */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'huwayni-covers-test-'));
const PORT = 3792;
const BASE = `http://127.0.0.1:${PORT}`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
const wait = ms => new Promise(r => setTimeout(r, ms));

async function call(p, opts = {}) {
  const r = await fetch(BASE + p, opts);
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await r.json() : Buffer.from(await r.arrayBuffer());
  return { status: r.status, data, ct };
}
const j = (p, method = 'GET', body) => call(p, {
  method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
});
const img = (p, method = 'POST') => call(p, {
  method, headers: { 'Content-Type': 'image/png' }, body: PNG,
});

(async () => {
  const srv = spawn(process.execPath, [path.join(ROOT, 'src/server/index.js')], {
    env: { ...process.env, DATA_DIR, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  srv.stderr.on('data', d => process.stderr.write(d));
  try {
    let up = false;
    for (let i = 0; i < 40; i++) {
      try { if ((await j('/api/health')).status === 200) { up = true; break; } } catch {}
      await wait(100);
    }
    assert.ok(up, 'server did not start');
    console.log('1. health ok (isolated DATA_DIR)');

    const name = 'الحويني';
    const bad = await call(`/api/covers/sheikhs?name=${encodeURIComponent(name)}`, {
      method: 'POST', headers: { 'Content-Type': 'image/png' }, body: Buffer.from('not an image'),
    });
    assert.equal(bad.status, 400, 'invalid image must be rejected');
    const add = await img(`/api/covers/sheikhs?name=${encodeURIComponent(name)}`);
    assert.equal(add.status, 200, JSON.stringify(add.data));
    const list = await j('/api/covers/sheikhs');
    assert.equal(list.data.sheikhs.length, 1);
    console.log('2. sheikh cover upload + validation ok');

    const shImg = await call(add.data.url);
    assert.equal(shImg.status, 200);
    assert.ok(shImg.ct.includes('image/png'));
    assert.equal(Buffer.compare(shImg.data, PNG), 0);
    console.log('3. sheikh cover serve ok');

    const lid = 'lec-cover-test';
    const db = new DatabaseSync(path.join(DATA_DIR, 'archive.sqlite'));
    const ts = new Date().toISOString();
    db.prepare(`INSERT INTO lectures (id,title,created_at,updated_at) VALUES (?,?,?,?)`).run(lid, 'محاضرة اختبار', ts, ts);
    db.close();

    const patchRes = await j(`/api/lectures/${lid}`, 'PATCH', { cover_sheikh: name });
    assert.equal(patchRes.status, 200);
    assert.ok(patchRes.data.cover_url?.includes('/api/covers/sheikhs/'));
    assert.equal(patchRes.data.cover_sheikh, name);
    console.log('4. lecture sheikh-default binding ok');

    const unlink = await j(`/api/lectures/${lid}`, 'PATCH', { cover_sheikh: '' });
    assert.equal(unlink.status, 200);
    const orphan = await call(add.data.url);
    assert.equal(orphan.status, 200, 'sheikh image must survive when no lecture references it');
    await j(`/api/lectures/${lid}`, 'PATCH', { cover_sheikh: name });
    console.log('5. unlinked sheikh image preserved');

    const manual = await img(`/api/lectures/${lid}/cover`, 'PUT');
    assert.equal(manual.status, 200, JSON.stringify(manual.data));
    assert.equal(manual.data.has_manual_cover, true);
    assert.ok(manual.data.cover_url.includes(`/api/lectures/${lid}/cover`));
    const lecImg = await call(manual.data.cover_url);
    assert.equal(lecImg.status, 200);
    assert.equal(Buffer.compare(lecImg.data, PNG), 0);
    console.log('6. manual lecture cover upload + serve ok');

    const rmGuard = await j(`/api/lectures/${lid}/cover`, 'DELETE');
    assert.equal(rmGuard.status, 400);
    const rm = await j(`/api/lectures/${lid}/cover`, 'DELETE', { confirm: 'DELETE' });
    assert.equal(rm.status, 200);
    assert.equal(rm.data.has_manual_cover, false);
    assert.ok(rm.data.cover_url?.includes('/api/covers/sheikhs/'), 'should revert to sheikh default');
    console.log('7. manual cover removal + fallback ok');

    assert.ok(/\/api\/covers\/sheikhs\/[A-Za-z0-9_-]+\/image/.test(add.data.url), 'sheikh URL must be ASCII-only');
    const shRm = await j(`/api/covers/sheikhs/${encodeURIComponent(add.data.key)}`, 'DELETE', { confirm: 'DELETE' });
    assert.equal(shRm.status, 200);
    assert.equal((await j('/api/covers/sheikhs')).data.sheikhs.length, 0);
    assert.equal(fs.readdirSync(path.join(DATA_DIR, 'covers')).length, 0, 'cover files not cleaned');
    console.log('8. sheikh data deletion removes its image ok');
    console.log('ALL COVER CHECKS PASSED');
  } finally {
    srv.kill('SIGTERM');
    await wait(200);
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
  }
})().catch(e => { console.error('COVER TEST FAILED:', e); process.exitCode = 1; });
