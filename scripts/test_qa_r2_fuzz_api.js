/* QA R2 — deterministic seeded API input fuzz + post-fuzz invariants on an ISOLATED instance.
 * SAFETY: live server is NEVER contacted; isolated child uses DATA_DIR=<mkdtemp /tmp>, PORT=3801,
 * NODE_OPTIONS=--max-old-space-size=32 and is always killed in finally.
 * Run: NODE_OPTIONS=--max-old-space-size=32 node scripts/test_qa_r2_fuzz_api.js
 */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const {
  mulberry32, rndInt, pick, group, check, checkAsync, skip, printGroup,
  startIsolated, req, assertResponseClean, lineOf,
} = require('./test_qa_r2_fuzz_common');
const { signSession, loadOrCreateMasterKey } = require('../src/server/crypto');

const PORT = 3801;
const CANARY = `QA_R2_CANARY_${process.pid}`;
const SUGGESTED = {
  search: `${lineOf('src/server/db.js', 'WHERE fts_segments MATCH ?')} & ${lineOf('src/server/db.js', 'WHERE fts_lectures MATCH ?')} (FTS5 MATCH phrase needs NUL/FTS quoting guard)`,
  windows: lineOf('src/server/index.js', "app.get('/api/search/windows'"),
  progress: lineOf('src/server/index.js', "app.post('/api/lectures/:id/progress'"),
  notesPost: lineOf('src/server/index.js', 'const end = Math.max(start + 0.2'),
  notesPatch: lineOf('src/server/index.js', 'const end = req.body?.end_sec !== undefined'),
  series: lineOf('src/server/index.js', "app.post('/api/series'"),
  upload: lineOf('src/server/index.js', "app.post('/api/uploads/init'"),
  chunk: lineOf('src/server/index.js', "app.put('/api/uploads/:id/chunk'"),
  range: lineOf('src/server/index.js', "app.get('/api/lectures/:id/media'"),
  cookie: lineOf('src/server/crypto.js', 'function verifySession'),
  proto: lineOf('src/server/index.js', 'app.use(express.json'),
};
const G = {
  search: group('2A. search q FTS5/unicode fuzz (45 seeds)'),
  windows: group('2B. /api/search/windows limit/top fuzz (25 seeds)'),
  progress: group('2C. progress position_sec fuzz (20 seeds)'),
  notes: group('2D. notes start_sec/end_sec fuzz (25 seeds)'),
  series: group('2E. series title/description fuzz (15 seeds)'),
  upload: group('2F. upload filename fuzz (20 seeds)'),
  chunk: group('2G. chunk offset/order fuzz (25 seeds + 5 sequence steps)'),
  range: group('2H. Range header fuzz (25 seeds)'),
  cookie: group('2I. malformed/expired/oversized Cookie fuzz (15 seeds)'),
  proto: group('2J. __proto__/constructor/prototype JSON keys (15 seeds)'),
  invariant: group('3. Post-fuzz invariants (DB, FTS, orphans, headers)'),
};

const cleanups = [];
let srv;

/** Wrap each API fuzz request with universal no-500 / no-stack-leak / JSON / baseline-header checks. */
async function runCase(g, seed, label, method, urlPath, opts = {}, extra = null, suspected = '', repro = '') {
  const r = await req(srv.base, method, urlPath, opts);
  await checkAsync(g, seed, label, async () => {
    try { assertResponseClean(r); }
    catch (e) {
      throw new Error(`${e.message} [suspected ${suspected || 'src/server/index.js'}]` +
        (repro ? ` [minimal repro: ${repro}]` : ''));
    }
    if (extra) {
      try { await extra(r); }
      catch (e) {
        throw new Error(`${e.message} [suspected ${suspected || 'src/server/index.js'}]` +
          (repro ? ` [minimal repro: ${repro}]` : ''));
      }
    }
  });
  return r;
}

function seedFixtures(dataDir) {
  const dbPath = path.join(dataDir, 'archive.sqlite');
  const db = new DatabaseSync(dbPath);
  const ts = new Date().toISOString();
  const mediaDir = path.join(dataDir, 'media', 'fuzz-lec');
  fs.mkdirSync(mediaDir, { recursive: true });
  fs.writeFileSync(path.join(mediaDir, 'original.mp3'), Buffer.from('0123456789abcdefghij'));
  fs.writeFileSync(path.join(dataDir, 'uploads', 'fuzz-up.part'), '');
  db.prepare(`INSERT INTO lectures (id,title,description,category,tags_json,media_state,original_path,
    original_mime,duration_sec,last_position_sec,created_at,updated_at) VALUES (?,?,?,?,?,'full',?,'',120,0,?,?)`)
    .run('fuzz-lec', 'محاضرة الاختبار التجريبية', 'نص تجريبي للبحث في الفقه', 'عام', '["تجربة"]',
      path.join(mediaDir, 'original.mp3'), ts, ts);
  const seg = db.prepare('INSERT INTO sync_segments (lecture_id,idx,start_ms,end_ms,text) VALUES (?,?,?,?,?)');
  seg.run('fuzz-lec', 0, 0, 2000, 'الجزء الأول من المحاضرة التجريبية');
  seg.run('fuzz-lec', 1, 2000, 5000, 'الجزء الثاني في الفقه');
  seg.run('fuzz-lec', 2, 5000, 9000, 'الجزء الثالث الحديث الشريف');
  db.prepare(`INSERT INTO notes (id,lecture_id,start_sec,end_sec,title,description,tags_json,category,origin,created_at,updated_at)
    VALUES ('fuzz-note','fuzz-lec',2,4,'ملاحظة تجريبية','وصف الملاحظة','[]','عام','manual',?,?)`).run(ts, ts);
  db.prepare('INSERT INTO series (id,title,description,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?)')
    .run('fuzz-series', 'سلسلة الاختبار', 'وصف السلسلة', 0, ts, ts);
  db.prepare('INSERT INTO uploads (id,filename,total_size,received,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)')
    .run('fuzz-up', 'chunk.mp3', 32, 0, 'open', ts, ts);
  db.close();
}

function canaryFilesOutside(dataDir) {
  const spots = ['/tmp', os.tmpdir(), process.cwd(), path.dirname(dataDir), path.resolve(process.cwd(), '..')];
  const hits = [];
  for (const dir of spots) {
    try {
      for (const name of fs.readdirSync(dir)) if (name.includes(CANARY)) hits.push(path.join(dir, name));
    } catch {}
  }
  return hits;
}

function walk(dir) {
  const out = [];
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) out.push(...walk(p));
      else out.push(p);
    }
  } catch {}
  return out;
}

(async () => {
  srv = await startIsolated(PORT);
  console.log(`=== QA R2 FUZZ — ISOLATED API (${srv.base}, DATA_DIR=${srv.dataDir}) ===`);
  try {
    seedFixtures(srv.dataDir);
    /* Rebuild FTS5 against seeded rows via an ordinary API call. */
    const reindex = await req(srv.base, 'PATCH', '/api/lectures/fuzz-lec', { body: {} });
    assertResponseClean(reindex);
    const sanity = await req(srv.base, 'GET', '/api/search?q=' + encodeURIComponent('الفقه'));
    assertResponseClean(sanity);
    if (!sanity.json.lectures.some(l => l.id === 'fuzz-lec')) throw new Error('seeded FTS fixture not indexed');

    /* ---------- 2A: search q ---------- */
    const Q_PARTS = ['"', '*', 'OR', 'NEAR', 'NOT', 'AND', 'NEAR/3', '^0.5', 'ا', 'ال',
      '\u0301', '\u064B\u0651', '\u202E', '\u202A', '\u202C', '%', '_', '\\', '""', '**',
      'الشيخ', 'الفقه', 'حديث', 'a', '\u0000', '🎉', '+', '-', '(', ')', '{', '}', ':', '~', '!', ' '];
    for (let seed = 10000; seed < 10045; seed++) {
      const r = mulberry32(seed);
      const len = seed === 10000 ? 1 : seed === 10001 ? 1000 : rndInt(r, 1, 60);
      let q = '';
      while (q.length < len) q += pick(r, Q_PARTS);
      q = Array.from(q).slice(0, len).join('');
      const p = (seed % 2 === 0 ? '/api/search?q=' : '/api/search/windows?q=') + encodeURIComponent(q);
      await runCase(G.search, seed, `q len=${len} preview=${JSON.stringify(q.slice(0, 48))}`, 'GET', p, {},
        res => {
          if (res.json && res.json.windows && !Array.isArray(res.json.windows))
            throw new Error('windows not array');
        }, SUGGESTED.search,
        q.includes('\u0000') ? "GET /api/search?q=%D8%A7%00%D8%A8 (any q containing U+0000 with >=3 normalized chars)" : '');
    }

    /* ---------- 2B: windows limit/top ---------- */
    const NUM_PARAMS = ['-5', '0', '1', '100', '1e9', '1e300', 'abc', '', 'NaN', '12.5', '   ',
      '999999999999999999999999', '40', '30', '1.9', '+5', '-0', 'Infinity', '[]', '{}', '%20',
      '-2147483648', '2147483648', '0x10', '7.999'];
    for (let i = 0; i < 25; i++) {
      const seed = 11000 + i;
      const r = mulberry32(seed);
      const limit = NUM_PARAMS[i % NUM_PARAMS.length];
      const top = NUM_PARAMS[(i * 7 + 3) % NUM_PARAMS.length];
      const p = `/api/search/windows?q=${encodeURIComponent('الفقه')}&limit=${encodeURIComponent(limit)}&top=${encodeURIComponent(top)}`;
      await runCase(G.windows, seed, `limit=${JSON.stringify(limit)} top=${JSON.stringify(top)}`, 'GET', p, {},
        res => {
          if (res.status !== 200) return;
          if (!Array.isArray(res.json.windows)) throw new Error('windows missing on 200');
          if (res.json.windows.length > 30) throw new Error(`top clamp broken: ${res.json.windows.length} > 30`);
          for (const w of res.json.windows) {
            if (!Number.isFinite(w.start_sec) || !Number.isFinite(w.end_sec))
              throw new Error('non-finite window coordinate');
          }
        }, SUGGESTED.windows);
    }

    /* ---------- 2C: progress position_sec ---------- */
    const POS = [-5, 0, 119.9999, 120.0001, 1e9, 1e300, 'abc', null, {}, [], 60, 0.5,
      'NaN', 'Infinity', 119.999999999, '1e5', -1e100, true];
    for (let i = 0; i < 20; i++) {
      const seed = 12000 + i;
      let body, label;
      if (i < 16) {
        body = { position_sec: POS[i], ...(i === 15 ? { playback_prefs: { rate: 1.5 } } : {}) };
        label = `position_sec=${JSON.stringify(POS[i])}`;
      } else if (i === 16) {
        body = undefined;
        label = 'raw 1e999 (JSON Infinity)';
      } else if (i === 17) {
        body = undefined;
        label = 'raw NaN (invalid JSON)';
      } else {
        body = undefined;
        label = `raw ${i === 18 ? '-1e999' : 'playback_prefs proto'}`;
      }
      const opts = body === undefined
        ? { rawBody: i === 16 ? '{"position_sec":1e999}'
          : i === 17 ? '{"position_sec":NaN}'
          : i === 18 ? '{"position_sec":-1e999}'
          : '{"position_sec":10,"playback_prefs":{"__proto__":{"polluted":true},"rate":1.25}}' }
        : { body };
      await runCase(G.progress, seed, label, 'POST', '/api/lectures/fuzz-lec/progress', opts,
        async () => {
          const lec = await req(srv.base, 'GET', '/api/lectures/fuzz-lec');
          assertResponseClean(lec);
          if (!Number.isFinite(lec.json.last_position_sec) || lec.json.last_position_sec < 0 || lec.json.last_position_sec > 120)
            throw new Error(`bad persisted last_position_sec=${lec.json.last_position_sec}`);
        }, SUGGESTED.progress);
    }

    /* ---------- 2D: notes start_sec/end_sec ---------- */
    const NOTE_VALS = [-5, 0, 2, 10, 1e300, 'abc', null, {}, 'NaN', 'Infinity', 1e6, 1e-9, true, 1e999];
    const resetSeedNote = () => {
      const db = new DatabaseSync(path.join(srv.dataDir, 'archive.sqlite'));
      try { db.prepare('UPDATE notes SET start_sec=2, end_sec=4 WHERE id=?').run('fuzz-note'); }
      finally { db.close(); }
    };
    for (let i = 0; i < 25; i++) {
      const seed = 13000 + i;
      const r = mulberry32(seed);
      const patch = i >= 15 && i < 22;
      const start = i === 14 ? 10 : i === 13 ? 1e999 : pick(r, NOTE_VALS);
      const end = i === 14 ? 5 : i === 13 ? 2 : pick(r, NOTE_VALS);
      let opts;
      if (i === 22) opts = { rawBody: '{"lecture_id":"fuzz-lec","start_sec":NaN,"end_sec":2}' };
      else if (i === 23) opts = { rawBody: '{"lecture_id":"fuzz-lec","start_sec":10,"end_sec":1e999}' };
      else if (i === 24) opts = { rawBody: '{"start_sec":1e999,"end_sec":2}' };
      else if (patch) opts = { body: { start_sec: start, end_sec: end } };
      else opts = { body: { lecture_id: 'fuzz-lec', start_sec: start, end_sec: end, title: `note-${i}` } };
      const p = patch ? '/api/notes/fuzz-note' : '/api/notes';
      const label = `${patch ? 'PATCH' : 'POST'} start=${JSON.stringify(start)} end=${JSON.stringify(end)}`;
      const repro = patch
        ? `PATCH /api/notes/fuzz-note ${opts.rawBody || JSON.stringify(opts.body)}`
        : `POST /api/notes ${opts.rawBody || JSON.stringify(opts.body)}`;
      const res = await runCase(G.notes, seed, label,
        patch ? 'PATCH' : 'POST', p, opts, async r => {
          const notes = await req(srv.base, 'GET', '/api/notes');
          assertResponseClean(notes);
          for (const n of notes.json) {
            if (!Number.isFinite(n.start_sec) || !Number.isFinite(n.end_sec))
              throw new Error(`non-finite persisted note times: ${n.id} ${n.start_sec}/${n.end_sec}`);
            if (n.end_sec < n.start_sec)
              throw new Error(`reversed persisted note times: ${n.id} ${n.start_sec}/${n.end_sec}`);
          }
        }, patch ? SUGGESTED.notesPatch : SUGGESTED.notesPost, repro);
      /* Isolate every seed: remove created note / restore seeded note immediately. */
      if (!patch && res.status === 201 && res.json?.id) {
        const d = await req(srv.base, 'DELETE', `/api/notes/${res.json.id}?confirm=DELETE`);
        if (d.status !== 200) console.log(`  note cleanup ${res.json.id}: HTTP ${d.status}`);
      }
      if (patch) resetSeedNote();
    }

    /* ---------- 2E: series title/description ---------- */
    const SERIES_VALS = ['\u202Eتجربة', 'a\u0000b', 'ع'.repeat(5000), '🎉\u0301', '" OR 1=1 --',
      '"; DROP TABLE series;--', '\u202E'.repeat(20), '   ', 'A'.repeat(3000), 'محاضرة \u064B\u0651'];
    const createdSeriesIds = [];
    for (let i = 0; i < 15; i++) {
      const seed = 14000 + i;
      const r = mulberry32(seed);
      const title = SERIES_VALS[i % SERIES_VALS.length];
      const description = SERIES_VALS[(i * 3 + 5) % SERIES_VALS.length];
      const patch = i % 2 === 1;
      const opts = i === 14
        ? { rawBody: `{"title":${JSON.stringify(title)},"description":${JSON.stringify(description)},"__proto__":{"isAdmin":true}}` }
        : { body: { title, description } };
      const res = await runCase(G.series, seed, `${patch ? 'PATCH' : 'POST'} title len=${title.length} desc len=${description.length}`,
        patch ? 'PATCH' : 'POST', patch ? '/api/series/fuzz-series' : '/api/series', opts,
        res => {
          if (res.status < 400 && res.json?.title !== undefined && typeof res.json.title !== 'string')
            throw new Error('non-string persisted title');
        }, SUGGESTED.series);
      if (!patch && res.status === 201 && res.json?.id) createdSeriesIds.push(res.json.id);
    }
    try {
      for (const id of createdSeriesIds) {
        const d = await req(srv.base, 'DELETE', `/api/series/${id}?confirm=DELETE`);
        if (d.status !== 200) console.log(`  series cleanup ${id}: HTTP ${d.status}`);
      }
    } finally { createdSeriesIds.length = 0; }

    /* ---------- 2F: upload filename ---------- */
    const FILENAMES = ['../../etc/passwd', `../${CANARY}`, `/tmp/${CANARY}`,
      '..\\..\\windows\\system32\\cmd.exe', '', 'noext', 'محاضرة الشيخ.mp3', 'A'.repeat(300),
      'a\u0000b.mp3', '\u202Egpj.mp3', `./${CANARY}`, 'a/b/c.mp3', 'CON', '...',
      `%2e%2e%2f${CANARY}`, '\r\nX-Injected: 1', ' '.repeat(20), 'file.MP3',
      '\uFEFFbom.mp3', `nested/../../${CANARY}`];
    for (let i = 0; i < 20; i++) {
      const seed = 15000 + i;
      const filename = FILENAMES[i];
      const r = await runCase(G.upload, seed, `filename=${JSON.stringify(filename.slice(0, 60))}`,
        'POST', '/api/uploads/init', { body: { filename, total_size: 16 } },
        res => {
          if (res.status === 200) {
            if (typeof res.json.filename !== 'string' || res.json.filename.length > 255)
              throw new Error('filename not bounded to 255 chars');
            if (!/^[a-f0-9-]{36}$/.test(res.json.id)) throw new Error('unsafe upload id');
          }
          const escapes = canaryFilesOutside(srv.dataDir);
          if (escapes.length) throw new Error(`path escape: ${escapes.join(', ')}`);
        }, SUGGESTED.upload);
      if (r.status === 200 && r.json?.id) {
        cleanups.push(['DELETE', `/api/uploads/${r.json.id}`]);
        const d = await req(srv.base, 'DELETE', `/api/uploads/${r.json.id}`);
        assertResponseClean(d);
      }
    }

    /* ---------- 2G: chunk offsets ---------- */
    const chunkInit = await req(srv.base, 'POST', '/api/uploads/init',
      { body: { filename: 'chunk-fuzz.mp3', total_size: 1024 } });
    assertResponseClean(chunkInit);
    const chunkId = chunkInit.json.id;
    cleanups.push(['DELETE', `/api/uploads/${chunkId}`]);
    const OFFSETS = [-1, -0.5, 0, 0.5, 1, 2.5, '0', '1', 'NaN', 'abc', '', 31, 32, 33,
      1e9, 1e300, '0x10', '1e0', ' 2 ', 1.9, '0&offset=5', '+3', '-0', '1e2', '999999999999999999999'];
    for (let i = 0; i < 25; i++) {
      const seed = 16000 + i;
      const offset = OFFSETS[i];
      const ov = String(offset);
      const q = ov.includes('&offset=') ? `?offset=${ov}` : `?offset=${encodeURIComponent(ov)}`;
      const size = i % 5 === 0 ? 0 : rndInt(mulberry32(seed), 1, 40);
      await runCase(G.chunk, seed, `offset=${JSON.stringify(ov)} bytes=${size}`,
        'PUT', `/api/uploads/${chunkId}/chunk${q}`,
        { headers: { 'Content-Type': 'application/octet-stream' }, rawBody: Buffer.alloc(size, 0x41) },
        async res => {
          const up = await req(srv.base, 'GET', `/api/uploads/${chunkId}`);
          assertResponseClean(up);
          if (up.json.received > 1024) throw new Error(`received exceeded total_size: ${up.json.received}`);
          const part = path.join(srv.dataDir, 'uploads', `${chunkId}.part`);
          if (fs.existsSync(part) && fs.statSync(part).size > 1024) throw new Error('.part file exceeded total_size');
          if (canaryFilesOutside(srv.dataDir).length) throw new Error('path escape during chunk write');
        }, SUGGESTED.chunk);
    }
    /* Deliberate out-of-order sequence on a fresh upload. */
    const seqInit = await req(srv.base, 'POST', '/api/uploads/init',
      { body: { filename: 'seq.mp3', total_size: 64 } });
    assertResponseClean(seqInit);
    const seqId = seqInit.json.id;
    cleanups.push(['DELETE', `/api/uploads/${seqId}`]);
    const seq = [[0, 5], [5, 3], [2, 2], [7, 4], [0, 70]];
    for (let i = 0; i < seq.length; i++) {
      const [off, len] = seq[i];
      await runCase(G.chunk, 16900 + i, `sequence step ${i}: offset=${off} len=${len}`,
        'PUT', `/api/uploads/${seqId}/chunk?offset=${off}`,
        { headers: { 'Content-Type': 'application/octet-stream' }, rawBody: Buffer.alloc(len, 0x42) },
        async () => {
          const up = await req(srv.base, 'GET', `/api/uploads/${seqId}`);
          assertResponseClean(up);
          if (up.json.received > 64) throw new Error('out-of-order sequence exceeded total_size');
        }, SUGGESTED.chunk);
    }

    /* ---------- 2H: Range headers ---------- */
    const RANGES = ['bytes=0-0', 'bytes=0-9', 'bytes=5-2', 'bytes=-5', 'bytes=-0', 'bytes=-100',
      'bytes=1000000000000000000000-', 'bytes=0-100', 'bytes=abc', 'items=0-1', 'bytes=',
      'bytes=-', 'bytes=0-1,2-3', 'bytes=%20', 'bytes=1e2-1e3', 'bytes=+0-+5', 'bytes=0-9 ',
      'bytes=19-19', 'bytes=20-20', 'bytes=0-19', 'bytes=-20', 'bytes=00-0009', 'BYTES=0-1',
      'bytes=0-999999999999999999999999999999'];
    for (let i = 0; i < 25; i++) {
      const seed = 17000 + i;
      const val = i < RANGES.length ? RANGES[i]
        : `bytes=${rndInt(mulberry32(seed), -10, 40)}-${rndInt(mulberry32(seed + 7), -10, 40)}`;
      await runCase(G.range, seed, `Range: ${val}`, 'GET', '/api/lectures/fuzz-lec/media',
        { headers: { Range: val } },
        res => {
          if (![200, 206, 416].includes(res.status)) throw new Error(`unexpected Range status ${res.status}`);
          if (res.status === 416 && res.headers.get('content-range') !== 'bytes */20')
            throw new Error('416 missing Content-Range bytes */20');
        }, SUGGESTED.range);
    }

    /* ---------- 2I: Cookie fuzz (lock isolated server first) ---------- */
    const locked = await req(srv.base, 'PUT', '/api/settings/lock', { body: { passphrase: 'qa-r2-pass' } });
    assertResponseClean(locked);
    if (locked.status !== 200) throw new Error(`failed to lock isolated instance: HTTP ${locked.status}`);
    const verify = await req(srv.base, 'POST', '/api/lock/verify', { body: { passphrase: 'qa-r2-pass' } });
    assertResponseClean(verify);
    const validCookie = (verify.headers.get('set-cookie') || '').match(/ha_session=([^;]*)/)?.[1] || '';
    if (!validCookie) throw new Error('failed to obtain valid session cookie');
    const masterKey = loadOrCreateMasterKey(srv.dataDir);
    const expired = signSession(masterKey, -1000);
    const wrongKey = signSession(crypto.randomBytes(32), 60 * 60 * 1000);
    const COOKIES = [
      'ha_session=', 'ha_session=tampered.token', `ha_session=${'A'.repeat(9000)}`,
      'ha_session=%E0%A4%A', '; ; ;', 'ha_session=a=b=c',
      `ha_session=${expired}`, `ha_session=${wrongKey}`, 'other=1; ha_session=bad',
      `ha_session=${validCookie}; ha_session=bad`, 'ha_session=محمد',
      'ha_session={"__proto__":1}', `ha_session=${'%FF'.repeat(100)}`,
      `ha_session=${validCookie}`, 'ha_session=; ha_session=',
    ];
    for (let i = 0; i < COOKIES.length; i++) {
      const seed = 18000 + i;
      const val = COOKIES[i];
      const label = `Cookie=${JSON.stringify(val.slice(0, 55))} (len=${val.length})`;
      const valid = i === 13;
      const first = await req(srv.base, 'GET', '/api/lectures', { headers: { Cookie: val } });
      if (first.networkError && /ByteString/i.test(first.networkError)) {
        skip(G.cookie, seed, label,
          'client-side undici rejects non-ByteString header (>U+00FF) before the request reaches the server');
        continue;
      }
      await checkAsync(G.cookie, seed, label, () => {
        assertResponseClean(first);
        const want = valid ? 200 : 401;
        if (first.status !== want) throw new Error(`HTTP ${first.status}, want ${want} [suspected ${SUGGESTED.cookie}]`);
      });
      const health = await req(srv.base, 'GET', '/api/health', { headers: { Cookie: val } });
      await checkAsync(G.cookie, seed, `${label} :: /api/health`, () => {
        assertResponseClean(health);
        if (health.json.authenticated !== valid) throw new Error(`authenticated=${health.json.authenticated}, want ${valid}`);
      });
    }
    const unlock = await req(srv.base, 'DELETE', '/api/settings/lock',
      { body: { passphrase: 'qa-r2-pass' }, headers: { Cookie: `ha_session=${validCookie}` } });
    assertResponseClean(unlock);
    if (unlock.status !== 200) throw new Error(`failed to unlock isolated instance: HTTP ${unlock.status}`);

    /* ---------- 2J: prototype pollution keys ---------- */
    const PROTO_BODIES = [
      ['POST', '/api/series', '{"__proto__":{"isAdmin":true},"title":"pollute-1"}'],
      ['POST', '/api/series', '{"constructor":{"prototype":{"isAdmin":true}},"title":"pollute-2"}'],
      ['POST', '/api/series', '{"prototype":{"isAdmin":true},"title":"pollute-3"}'],
      ['POST', '/api/lectures/fuzz-lec/progress', '{"__proto__":{"isAdmin":true},"position_sec":10}'],
      ['POST', '/api/notes', '{"__proto__":{"isAdmin":true},"lecture_id":"fuzz-lec","start_sec":1,"end_sec":2,"title":"pollute-note"}'],
      ['POST', '/api/uploads/init', '{"__proto__":{"isAdmin":true},"filename":"p.mp3","total_size":16}'],
      ['PATCH', '/api/settings', '{"__proto__":{"isAdmin":true},"theme":{"mode":"light"}}'],
      ['PATCH', '/api/series/fuzz-series', '{"title":"a","__proto__":{"isAdmin":true}}'],
      ['PATCH', '/api/notes/fuzz-note', '{"start_sec":1,"end_sec":2,"__proto__":{"isAdmin":true}}'],
      ['POST', '/api/lectures/fuzz-lec/media-state', '{"__proto__":{"isAdmin":true},"media_state":"full"}'],
      ['GET', '/api/search?q=test&__proto__=polluted', null],
      ['GET', '/api/search/windows?constructor=polluted&prototype=polluted', null],
      ['GET', '/api/lectures?__proto__=polluted', null],
      ['POST', '/api/uploads/init', '{"constructor":{"prototype":{"polluted":true}},"filename":"q.mp3","total_size":16}'],
      ['PATCH', '/api/settings', '{"constructor":{"prototype":{"polluted":true}},"theme":{}}'],
    ];
    for (let i = 0; i < PROTO_BODIES.length; i++) {
      const seed = 19000 + i;
      const [method, p, body] = PROTO_BODIES[i];
      const res = await runCase(G.proto, seed, `${method} ${p} ${body || ''}`, method, p,
        body ? { rawBody: body } : {},
        () => {
          if (Object.prototype.isAdmin !== undefined || Object.prototype.polluted !== undefined)
            throw new Error('global Object.prototype pollution detected');
          if (({}).isAdmin !== undefined || ({}).polluted !== undefined)
            throw new Error('polluted property visible on plain objects');
        }, SUGGESTED.proto);
      if (p === '/api/uploads/init' && res.status === 200 && res.json?.id) {
        cleanups.push(['DELETE', `/api/uploads/${res.json.id}`]);
      }
      if (p === '/api/notes' && res.status === 201 && res.json?.id) {
        cleanups.push(['DELETE', `/api/notes/${res.json.id}?confirm=DELETE`]);
      }
    }
    for (const [method, p] of cleanups) {
      const r = await req(srv.base, method, p);
      if (r.status >= 500) throw new Error(`cleanup ${method} ${p} -> HTTP ${r.status}`);
    }

    /* ---------- 3: post-fuzz invariants ---------- */
    await checkAsync(G.invariant, 30001, 'server alive + health', async () => {
      const r = await req(srv.base, 'GET', '/api/health');
      assertResponseClean(r);
      if (r.json.locked !== false) throw new Error('isolated instance left locked');
    });
    for (let i = 0; i < 7; i++) {
      const p = ['/api/lectures', '/api/notes', '/api/series', '/api/queue', '/api/settings',
        '/api/search?q=' + encodeURIComponent('الفقه'),
        '/api/search/windows?q=' + encodeURIComponent('الفقه') + '&limit=40&top=12'][i];
      await checkAsync(G.invariant, 30002 + i, `DB readable + baseline headers: ${p}`, async () => {
        const r = await req(srv.base, 'GET', p);
        assertResponseClean(r);
        if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
        if (p.startsWith('/api/search?q=') && !r.json.lectures.some(l => l.id === 'fuzz-lec'))
          throw new Error('FTS5 lecture search broken after fuzz');
        if (p.startsWith('/api/search/windows') && !Array.isArray(r.json.windows))
          throw new Error('FTS5 window search broken after fuzz');
      });
    }
    await checkAsync(G.invariant, 30010, 'direct SQLite integrity', () => {
      const db = new DatabaseSync(path.join(srv.dataDir, 'archive.sqlite'));
      try {
        for (const t of ['lectures', 'notes', 'series', 'uploads', 'sync_segments', 'fts_lectures', 'fts_notes', 'fts_segments']) {
          const n = db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n;
          if (!Number.isInteger(n) || n < 0) throw new Error(`bad count for ${t}: ${n}`);
        }
        if (!db.prepare("SELECT id FROM lectures WHERE id='fuzz-lec'").get()) throw new Error('seeded lecture vanished');
      } finally { db.close(); }
    });
    await checkAsync(G.invariant, 30011, 'no orphan .part / .f32 files', () => {
      const db = new DatabaseSync(path.join(srv.dataDir, 'archive.sqlite'));
      let openIds;
      try { openIds = db.prepare("SELECT id FROM uploads WHERE status='open'").all().map(r => r.id); }
      finally { db.close(); }
      const expectedParts = new Set(openIds.map(id => path.join(srv.dataDir, 'uploads', `${id}.part`)));
      const files = walk(srv.dataDir);
      const parts = files.filter(f => f.endsWith('.part'));
      const f32 = files.filter(f => f.endsWith('.f32'));
      const orphans = parts.filter(p => !expectedParts.has(p));
      const missing = [...expectedParts].filter(p => !parts.includes(p));
      if (orphans.length) throw new Error(`orphan .part files: ${orphans.join(', ')}`);
      if (missing.length) throw new Error(`missing .part files: ${missing.join(', ')}`);
      if (f32.length) throw new Error(`transient .f32 files left behind: ${f32.join(', ')}`);
    });
    await checkAsync(G.invariant, 30012, 'no path escape / canary files', () => {
      const escapes = canaryFilesOutside(srv.dataDir);
      if (escapes.length) throw new Error(`canary files outside DATA_DIR: ${escapes.join(', ')}`);
    });
    await checkAsync(G.invariant, 30013, 'no unhandled server crash', () => {
      const bad = /UnhandledPromiseRejection|uncaughtException|ERR_INVALID_ARG_TYPE|RangeError:/i;
      if (bad.test(srv.stderr)) throw new Error(`server stderr shows crash: ${srv.stderr.slice(-800)}`);
    });
    const logged5xx = (srv.stderr.match(/API error:/g) || []).length;
    console.log(`  note: server logged ${logged5xx} 5xx stack(s) during fuzz (each already counted above)`);
  } finally {
    await srv.stop();
  }

  let totalFail = 0;
  for (const g of Object.values(G)) totalFail += printGroup(g);
  const pass = Object.values(G).reduce((n, g) => n + g.pass, 0);
  const skipCount = Object.values(G).reduce((n, g) => n + g.skip, 0);
  console.log(`TOTAL: PASS=${pass} FAIL=${totalFail} SKIP=${skipCount}`);
  process.exitCode = totalFail ? 1 : 0;
})().catch(err => {
  console.error('HARNESS ERROR:', err.stack || err.message);
  if (srv) srv.stop().catch(() => {});
  process.exitCode = 2;
});
