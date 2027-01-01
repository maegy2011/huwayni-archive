'use strict';
/** End-to-end API verification with a real Arabic audio file. */
const fs = require('node:fs');
const assert = require('node:assert/strict');
const BASE = process.env.API_BASE || 'http://127.0.0.1:3780';
const file = process.argv[2] || '/tmp/fatiha.mp3';
let cookie = '';

const j = async (url, opts = {}) => {
  const headers = { ...(opts.headers || {}) };
  if (cookie) headers.Cookie = cookie;
  const r = await fetch(BASE + url, { ...opts, headers });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${opts?.method || 'GET'} ${url} -> ${r.status}: ${JSON.stringify(body)}`);
  return body;
};
const f = async (url, opts = {}) => {
  const headers = { ...(opts.headers || {}) };
  if (cookie) headers.Cookie = cookie;
  return fetch(BASE + url, { ...opts, headers });
};

(async () => {
  const health = await j('/api/health'); assert.equal(health.ok, true);
  if (health.locked) {
    const passphrase = process.env.TEST_PASSPHRASE || '';
    if (!passphrase) throw new Error('archive is locked: set TEST_PASSPHRASE to authenticate');
    const verify = await fetch(BASE + '/api/lock/verify', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passphrase }),
    });
    const vb = await verify.json();
    if (!vb.ok) throw new Error('lock verification failed');
    const setCookie = verify.headers.get('set-cookie') || '';
    cookie = (setCookie.match(/ha_session=([^;]*)/) || [])[0] || '';
    if (!cookie) throw new Error('missing session cookie');
    assert.equal((await j('/api/health')).authenticated, true);
  }
  console.log('1. health ok');

  let lectureId = process.argv.find(a => a.startsWith('--lecture-id='))?.split('=')[1];
  if (!lectureId) {
    const buf = fs.readFileSync(file);
    const up = await j('/api/uploads/init', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'الفاتحة-اختبار.mp3', total_size: buf.length, mime: 'audio/mpeg' }),
    });
    await j(`/api/uploads/${up.id}/chunk?offset=0`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: buf });
    const done = await j(`/api/uploads/${up.id}/complete`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}),
    });
    lectureId = done.lectureId;
    console.log('2. upload complete ->', lectureId);
  }

  let lec;
  for (let i = 0; i < 90; i++) {
    await new Promise(r => setTimeout(r, 1000));
    lec = await j(`/api/lectures/${lectureId}`);
    const job = lec.jobs?.[0];
    if (job?.status === 'done') { console.log('3. pipeline done ->', job.message); break; }
    if (job?.status === 'error') throw new Error('pipeline error: ' + job.error);
  }
  assert.ok(lec.text.raw_text.includes('الحمد'), 'raw_text should contain Arabic');
  assert.ok(lec.segments.length > 10, 'segments present');
  assert.ok(lec.has_audio, 'opus audio preserved');
  assert.equal(lec.text.formatted_text, lec.text.approved_text);
  console.log('4. raw/formatted/approved + segments + opus verified:', lec.segments.length, 'segments');

  const note = await j('/api/notes', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lecture_id: lec.id, start_sec: 6.5, end_sec: 9.4, title: 'الحمد لله رب العالمين', tags: ['افتتاح'] }),
  });
  const search = await j('/api/search?q=' + encodeURIComponent('العالمين'));
  assert.ok(search.lectures.length > 0 || search.notes.length > 0);
  console.log('5. note + full-text search verified:', search.lectures.length, 'lecture hits,', search.notes.length, 'note hits');

  const srt = await f(`/api/lectures/${lec.id}/sync/srt`).then(r => r.text());
  assert.ok(srt.includes('-->'));
  const sync = await j(`/api/lectures/${lec.id}/sync/json`);
  assert.ok(sync.chapters.some(c => c.id === note.id));
  console.log('6. SRT + sync JSON (with note chapters) verified');

  for (const fmt of ['pdf', 'docx', 'json', 'srt']) {
    const r = await f(`/api/lectures/${lec.id}/export/${fmt}`);
    assert.equal(r.status, 200, `export ${fmt}`);
    const bytes = (await r.arrayBuffer()).byteLength;
    assert.ok(bytes > 100, `export ${fmt} size`);
    console.log(`7. export ${fmt}: ${bytes} bytes`);
  }

  const series = await j('/api/series', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'سلسلة اختبار' }) });
  await j(`/api/series/${series.id}/items`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lecture_ids: [lec.id] }) });
  const seriesList = await j('/api/series');
  assert.ok(seriesList.find(s => s.id === series.id).items.length === 1);
  console.log('8. series CRUD verified');

  await j(`/api/lectures/${lec.id}/progress`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ position_sec: 12.5 }) });
  assert.equal((await j(`/api/lectures/${lec.id}`)).last_position_sec, 12.5);
  console.log('9. playback progress verified');

  const { Readable } = require('node:stream');
  const { pipeline } = require('node:stream/promises');
  const zipPath = '/tmp/huwayni-api-test.zip';
  const r = await f('/api/archive/export');
  assert.equal(r.status, 200);
  await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(zipPath));
  const zipSize = fs.statSync(zipPath).size;
  assert.ok(zipSize > 1000);
  const imp = await f('/api/archive/import?mode=merge', {
    method: 'POST', headers: { 'Content-Type': 'application/zip' },
    body: Readable.toWeb(fs.createReadStream(zipPath)), duplex: 'half',
  });
  assert.equal(imp.status, 200, await imp.text().catch(() => ''));
  console.log('10. one-click archive export + import verified:', zipSize, 'bytes');

  console.log('ALL API CHECKS PASSED');
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
