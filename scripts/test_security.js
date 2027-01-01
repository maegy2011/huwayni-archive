'use strict';
/** Isolated security verification: auth/cookies, CSRF, MIME sanitization, path containment,
 *  Range 416, chunk caps, zip-slip rejection and rate limiting. Never touches live data. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const AdmZip = require('adm-zip');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'huwayni-security-test-'));
const OUTSIDE = path.join(os.tmpdir(), `huwayni-outside-${process.pid}.txt`);
const PORT = 3795;
const BASE = `http://127.0.0.1:${PORT}`;
const wait = ms => new Promise(r => setTimeout(r, ms));

async function call(p, opts = {}, cookie = '') {
  const headers = { ...(opts.headers || {}) };
  if (cookie) headers.Cookie = cookie;
  const r = await fetch(BASE + p, { ...opts, headers });
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await r.json() : Buffer.from(await r.arrayBuffer());
  return { status: r.status, data, headers: r.headers, setCookie: r.headers.get('set-cookie') || '' };
}
const j = (p, method = 'GET', body, cookie = '', headers = {}) => call(p, {
  method, headers: { 'Content-Type': 'application/json', ...headers },
  body: body === undefined ? undefined : JSON.stringify(body),
}, cookie);
const cookieValue = (setCookie) => (setCookie.match(/ha_session=([^;]*)/) || [])[1] || '';
const ts = () => new Date().toISOString();

(async () => {
  fs.writeFileSync(OUTSIDE, 'TOP_SECRET_OUTSIDE_DATA_DIR');
  const srv = spawn(process.execPath, [path.join(ROOT, 'src/server/index.js')], {
    env: { ...process.env, DATA_DIR, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  srv.stderr.on('data', d => { stderr += d.toString(); });
  try {
    let serverUp = false;
    for (let i = 0; i < 60; i++) {
      try { if ((await j('/api/health')).status === 200) { serverUp = true; break; } } catch {}
      await wait(100);
    }
    assert.ok(serverUp, `server did not start: ${stderr}`);
    console.log('1. isolated server up');

    /* --- Lock / auth / CSRF --- */
    let h = (await j('/api/health')).data;
    assert.equal(h.locked, false);
    assert.equal(h.authenticated, false);
    assert.equal((await j('/api/settings/lock', 'PUT', { passphrase: 'x'.repeat(257) })).status, 400);
    assert.equal((await j('/api/settings/lock', 'PUT', { passphrase: 'owner-pass-123' })).status, 200);
    h = (await j('/api/health')).data;
    assert.equal(h.locked, true);
    assert.equal(h.authenticated, false);
    assert.equal((await j('/api/lectures')).status, 401, 'locked API must require session');
    assert.equal((await j('/api/notes', 'POST', { lecture_id: 'x' })).status, 401);
    const hijack = await j('/api/settings/lock', 'PUT', { passphrase: 'attacker-pass' });
    assert.equal(hijack.status, 401, 'unauthenticated passphrase replacement must be rejected');

    const badVerify = await j('/api/lock/verify', 'POST', { passphrase: 'wrong' });
    assert.equal(badVerify.data.ok, false);
    assert.equal(badVerify.setCookie, '', 'failed verify must not set cookie');
    const goodVerify = await j('/api/lock/verify', 'POST', { passphrase: 'owner-pass-123' });
    assert.equal(goodVerify.data.ok, true);
    assert.match(goodVerify.setCookie, /ha_session=/);
    assert.match(goodVerify.setCookie, /HttpOnly/);
    assert.match(goodVerify.setCookie, /SameSite=Strict/);
    assert.match(goodVerify.setCookie, /Path=\//);
    assert.doesNotMatch(goodVerify.setCookie, /Secure/, 'local http must not set Secure');
    const cookie = `ha_session=${cookieValue(goodVerify.setCookie)}`;
    assert.equal((await j('/api/health', 'GET', undefined, cookie)).data.authenticated, true);
    assert.equal((await j('/api/lectures', 'GET', undefined, cookie)).status, 200);
    assert.equal((await j('/api/lectures', 'GET', undefined, 'ha_session=tampered.token')).status, 401);

    const csrfBad = await j('/api/settings', 'PATCH', { theme: { mode: 'light' } }, cookie, { Origin: 'https://evil.example' });
    assert.equal(csrfBad.status, 403, 'foreign Origin must be rejected');
    const csrfOk = await j('/api/settings', 'PATCH', { theme: { mode: 'light' } }, cookie, { Origin: 'https://mohamedadel.cfd' });
    assert.equal(csrfOk.status, 200, 'allowed Origin must pass');
    assert.equal((await j('/api/settings', 'PATCH', { theme: {} }, cookie, { Origin: `http://127.0.0.1:${PORT}` })).status, 200);
    console.log('2. lock bypass, signed cookie, CSRF origin guard ok');

    const unlock = await j('/api/settings/lock', 'DELETE', { passphrase: 'owner-pass-123' }, cookie);
    assert.equal(unlock.status, 200);
    assert.match(unlock.setCookie, /Max-Age=0/, 'unlock must clear session cookie');
    assert.equal((await j('/api/health')).data.locked, false);
    assert.equal((await j('/api/lectures')).status, 200);
    console.log('3. unlock + cookie clearing ok');

    /* --- Security headers & MIME sanitization --- */
    const health = await j('/api/health');
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(health.headers.get('referrer-policy'), 'same-origin');
    assert.match(health.headers.get('content-security-policy'), /default-src 'self'/);

    const db = new DatabaseSync(path.join(DATA_DIR, 'archive.sqlite'));
    const secDir = path.join(DATA_DIR, 'media', 'sec-lec');
    fs.mkdirSync(secDir, { recursive: true });
    const mediaFile = path.join(secDir, 'original.mp3');
    fs.writeFileSync(mediaFile, Buffer.alloc(100, 0x41));
    db.prepare(`INSERT INTO lectures (id,title,created_at,updated_at) VALUES (?,?,?,?)`)
      .run('sec-lec', 'محاضرة أمن', ts(), ts());
    /* Tamper stored MIME with a payload that would be XSS if echoed as Content-Type. */
    db.prepare('UPDATE lectures SET original_path=?, original_mime=? WHERE id=?')
      .run(mediaFile, 'text/html; <script>alert(1)</script>', 'sec-lec');
    const media = await call('/api/lectures/sec-lec/media');
    assert.equal(media.status, 200);
    assert.equal(media.headers.get('content-type'), 'audio/mpeg', 'MIME must come from extension');
    assert.match(media.headers.get('content-disposition') || '', /^attachment/);
    assert.doesNotMatch(JSON.stringify([...media.headers]), /<script>/);
    assert.equal(media.data.length, 100);
    const opusFile = path.join(secDir, 'audio.opus');
    fs.writeFileSync(opusFile, Buffer.alloc(30, 0x42));
    db.prepare('UPDATE lectures SET audio_path=?, original_path=NULL, original_mime=? WHERE id=?')
      .run(opusFile, 'text/html', 'sec-lec');
    const opus = await call('/api/lectures/sec-lec/media?kind=audio');
    assert.equal(opus.headers.get('content-type'), 'audio/ogg', '.opus must map to audio/ogg');

    /* Upload complete must ignore client-supplied mime and whitelist by extension. */
    const payloadBytes = Buffer.from('<script>1</script>');
    const up = (await j('/api/uploads/init', 'POST', { filename: 'xss.html', total_size: payloadBytes.length })).data;
    assert.equal((await call(`/api/uploads/${up.id}/chunk?offset=0`, {
      method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: payloadBytes,
    })).status, 200);
    const done = (await j(`/api/uploads/${up.id}/complete`, 'POST', { mime: 'text/html' })).data;
    const uploaded = (await j(`/api/lectures/${done.lectureId}`)).data;
    assert.equal(uploaded.original_mime || '', '', 'unwhitelisted extension stores no MIME');
    assert.equal(uploaded.has_original, true, 'unwhitelisted extension stored on disk');
    const stored = db.prepare('SELECT original_path FROM lectures WHERE id=?').get(done.lectureId);
    assert.ok(stored?.original_path?.endsWith('original.bin'));
    console.log('4. security headers + MIME sanitization ok');

    /* --- Path containment (direct paths + symlink escape) --- */
    db.prepare('UPDATE lectures SET cover_path=?, original_path=?, original_mime=? WHERE id=?')
      .run(OUTSIDE, OUTSIDE, 'text/html', 'sec-lec');
    assert.equal((await call('/api/lectures/sec-lec/cover')).status, 404);
    assert.equal((await call('/api/lectures/sec-lec/media')).status, 404);
    assert.equal((await j('/api/lectures/sec-lec/media-state', 'POST', { media_state: 'text_only' })).status, 200);
    assert.equal(fs.existsSync(OUTSIDE), true, 'media-state must not delete outside file');
    const link = path.join(DATA_DIR, 'covers', 'escape.png');
    try { fs.symlinkSync(OUTSIDE, link); } catch {}
    db.prepare('UPDATE lectures SET cover_path=? WHERE id=?').run(link, 'sec-lec');
    assert.equal((await call('/api/lectures/sec-lec/cover')).status, 404);
    const del = await j('/api/lectures/sec-lec', 'DELETE', { confirm: 'DELETE' });
    assert.equal(del.status, 200);
    assert.equal(fs.existsSync(OUTSIDE), true, 'lecture delete must not follow symlink or escape DATA_DIR');
    fs.unlinkSync(link);
    console.log('5. path containment + symlink escape rejection ok');

    /* --- 416 Range handling --- */
    const rangeLec = 'range-lec';
    const rangeFile = path.join(DATA_DIR, 'media', rangeLec, 'original.mp3');
    fs.mkdirSync(path.dirname(rangeFile), { recursive: true });
    fs.writeFileSync(rangeFile, Buffer.from('0123456789abcdefghij'));
    db.prepare(`INSERT INTO lectures (id,title,media_state,original_path,created_at,updated_at) VALUES (?,?,'full',?,?,?)`)
      .run(rangeLec, 'range', rangeFile, ts(), ts());
    for (const badRange of ['bytes=500-600', 'bytes=abc-def', 'bytes=19-5', 'items=0-1']) {
      const r = await call(`/api/lectures/${rangeLec}/media`, { headers: { Range: badRange } });
      assert.equal(r.status, 416, `${badRange} must return 416`);
      assert.equal(r.headers.get('content-range'), 'bytes */20');
    }
    const okRange = await call(`/api/lectures/${rangeLec}/media`, { headers: { Range: 'bytes=0-9' } });
    assert.equal(okRange.status, 206);
    assert.equal(okRange.headers.get('content-range'), 'bytes 0-9/20');
    assert.equal(okRange.data.toString(), '0123456789');
    const suffix = await call(`/api/lectures/${rangeLec}/media`, { headers: { Range: 'bytes=-5' } });
    assert.equal(suffix.status, 206);
    assert.equal(suffix.data.toString(), 'fghij');
    console.log('6. Range 416 / 206 handling ok');

    /* --- Chunk cap, sparse offset rejection, /search/windows clamping --- */
    const big = (await j('/api/uploads/init', 'POST', { filename: 'big.mp3', total_size: 10 * 1024 * 1024 })).data;
    const sparse = await call(`/api/uploads/${big.id}/chunk?offset=100`, {
      method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: Buffer.from('abc'),
    });
    assert.equal(sparse.status, 400, 'offset ahead of received must be rejected');
    const huge = await call(`/api/uploads/${big.id}/chunk?offset=0`, {
      method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: Buffer.alloc(9 * 1024 * 1024, 1),
    });
    assert.equal(huge.status, 413, 'chunk >8 MiB must return 413');
    assert.equal((await j(`/api/uploads/${big.id}`)).data.received, 0);
    assert.equal((await j('/api/search/windows?limit=-5&top=999')).status, 200);
    console.log('7. chunk cap + no sparse gaps + bounded search params ok');

    /* --- Import zip-slip, ZIP magic, replace confirmation --- */
    const payload = Buffer.from('PWNED');
    const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
    const evil = new AdmZip();
    evil.addFile('manifest.json', Buffer.from(JSON.stringify({
      app: 'huwayni-archive', schema_version: 1, created_at: ts(), counts: {},
      files: [{ path: '../escaped.txt', size: payload.length, sha256 }],
    })));
    evil.addFile('../escaped.txt', payload);
    const evilResp = await call('/api/archive/import?mode=merge', {
      method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: evil.toBuffer(),
    });
    assert.equal(evilResp.status, 400, 'zip-slip manifest must be rejected');
    assert.equal(fs.existsSync(path.join(path.dirname(DATA_DIR), 'escaped.txt')), false);
    const badMagic = await call('/api/archive/import?mode=merge', {
      method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: Buffer.from('NOT_A_ZIP_FILE'),
    });
    assert.equal(badMagic.status, 400, 'invalid ZIP magic must be rejected');
    const replaceNoConfirm = await call('/api/archive/import?mode=replace', {
      method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: evil.toBuffer(),
    });
    assert.equal(replaceNoConfirm.status, 400, 'replace requires confirm=DELETE');
    console.log('8. import zip-slip + magic + replace confirmation ok');

    /* --- Rate limits --- */
    let verifyHits = 0;
    for (let i = 0; i < 15; i++) {
      const r = await j('/api/lock/verify', 'POST', { passphrase: 'nope' });
      if (r.status === 429) break;
      verifyHits++;
    }
    assert.ok(verifyHits <= 10 && verifyHits >= 1, `verify limiter tripped after ${verifyHits}`);
    let aiHits = 0;
    for (let i = 0; i < 25; i++) {
      const r = await j('/api/nim/test', 'POST', {});
      if (r.status === 429) break;
      aiHits++;
    }
    assert.equal(aiHits, 20, `AI limiter should allow exactly 20/min, allowed ${aiHits}`);
    console.log('9. rate limiting ok (lock/verify + AI endpoints)');

    console.log('ALL SECURITY CHECKS PASSED');
  } finally {
    srv.kill('SIGTERM');
    await wait(200);
    try { fs.unlinkSync(OUTSIDE); } catch {}
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
  }
})().catch(e => { console.error('SECURITY TEST FAILED:', e); process.exitCode = 1; });
