'use strict';
/** QA R3 Group 4: advanced path / sheikh-cover keys / ZIP import attacks / lock_hash merge. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const {
  startIsolated, raw, j, cookieVal, masterKey, signSession, deriveLock,
  group, probe, printGroup, lineOf, nowIso, zipStore,
} = require('./test_qa_r3_redteam_common');

const PORT = 3814;
const PORT2 = 3815;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const RESOLVE = lineOf('src/server/exporters.js', 'function resolveArchiveRel');
const SYMLINK = lineOf('src/server/exporters.js', 'function isSymlinkEntry');
const NOESC = lineOf('src/server/exporters.js', 'function assertNoSymlinkEscape');
const IMPORT = lineOf('src/server/exporters.js', 'async function importArchiveZip');
const SHEIKH = lineOf('src/server/index.js', "app.get('/api/covers/sheikhs/:key/image'");
const SHEIKHDEL = lineOf('src/server/index.js', "app.delete('/api/covers/sheikhs/:key'");

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    t[n] = c >>> 0;
  }
  return t;
})();
function crcUpdate(crc, buf) {
  let c = crc ^ 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
/** Deflate repeated 1MiB chunks without ever allocating the full uncompressed size. */
function packDeflate(chunk, times) {
  return new Promise((resolve, reject) => {
    const def = zlib.createDeflateRaw({ level: 9 });
    const out = [];
    let crc = 0xffffffff;
    def.on('data', c => out.push(c));
    def.on('error', reject);
    def.on('end', () => resolve({
      crc: (crc ^ 0xffffffff) >>> 0,
      uncompressed: chunk.length * times,
      compressed: Buffer.concat(out),
    }));
    for (let i = 0; i < times; i++) {
      crc = crcUpdate(crc, chunk);
      def.write(chunk);
    }
    def.end();
  });
}
function zipMixed(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const e of entries) {
    const nb = Buffer.from(e.name, 'utf8');
    const method = e.deflate ? 8 : 0;
    const crc = e.deflate ? e.deflate.crc : (crcUpdate(0xffffffff, e.data) >>> 0);
    const payload = e.deflate ? e.deflate.compressed : e.data;
    const compSize = payload.length;
    const uncompSize = e.deflate ? e.deflate.uncompressed : e.data.length;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(method, 8); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(compSize, 18); lh.writeUInt32LE(uncompSize, 22);
    lh.writeUInt16LE(nb.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(compSize, 20); ch.writeUInt32LE(uncompSize, 24);
    ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    ch.writeUInt32LE(offset, 42);
    locals.push(lh, nb, payload); centrals.push(ch, nb);
    offset += lh.length + nb.length + payload.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const manifest = files => Buffer.from(JSON.stringify({
  app: 'huwayni-archive', schema_version: 1, created_at: nowIso(), counts: {}, files,
}));
const imp = (base, zipBuf, mode = 'merge') => raw(base, 'POST', `/api/archive/import?mode=${mode}`, {
  headers: { 'Content-Type': 'application/zip', 'Content-Length': String(zipBuf.length) }, body: zipBuf, timeoutMs: 30000,
});

(async () => {
  const srv = startIsolated(PORT);
  const g = group('G4 Path / Archive Advanced');
  const base = srv.base;
  try {
    await srv.ready();
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'huwayni-r3-outside-'));
    const outsideFile = path.join(outsideDir, 'outside.txt');
    fs.writeFileSync(outsideFile, 'TOP_SECRET');

    const cover = await raw(base, 'POST', '/api/covers/sheikhs?name=r3sheikh', {
      headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(PNG.length) }, body: PNG,
    });
    const validKey = cover.json?.key;
    if (!validKey) throw new Error(`cover setup failed: ${cover.status} ${cover.text}`);

    await probe(g, '4.1 Percent/double-encoded traversal, backslash and NUL in sheikh cover key (GET + DELETE)', async () => {
      const keys = [
        '%2e%2e%2f%2e%2e%2fetc%2fpasswd',
        '..%2f..%2f..%2fetc%2fpasswd',
        '%252e%252e%252f%252e%252e%252fetc%252fpasswd',
        '..%5c..%5csecret',
        '..%00.jpg',
      ];
      const seen = [];
      for (const k of keys) {
        const r = await raw(base, 'GET', `/api/covers/sheikhs/${k}/image`);
        const d = await raw(base, 'DELETE', `/api/covers/sheikhs/${k}?confirm=DELETE`);
        seen.push(`${k}=>G${r.status}/D${d.status}`);
        if (r.status !== 404 || d.status !== 404)
          return { ok: false, class: 'vuln', detail: seen.join(', '), loc: `${SHEIKH}, ${SHEIKHDEL}` };
      }
      const still = await raw(base, 'GET', `/api/covers/sheikhs/${validKey}/image`);
      return { ok: still.status === 200, class: 'hardened', detail: seen.join(', ') + `; valid cover intact=${still.status}`,
        loc: `${SHEIKH}, ${SHEIKHDEL}` };
    });

    await probe(g, '4.2 Null byte / CRLF in upload filename and sheikh cover name', async () => {
      const up = await j(base, 'POST', '/api/uploads/init', { filename: 'bad\u0000name.mp3', total_size: 10 });
      const del = up.json?.id ? await j(base, 'DELETE', `/api/uploads/${up.json.id}`) : null;
      const name = 'evil\u0000\r\nX-Injected: 1';
      const coverRes = await raw(base, 'POST', `/api/covers/sheikhs?name=${encodeURIComponent(name)}`, {
        headers: { 'Content-Type': 'image/png', 'Content-Length': String(PNG.length) }, body: PNG,
      });
      const list = await raw(base, 'GET', '/api/covers/sheikhs');
      const ok = up.status === 200 && del?.status === 200 && coverRes.status === 200 && list.status === 200
        && !fs.existsSync(path.join(srv.dataDir, 'covers', 'bad\u0000name.mp3'))
        && !/[\r\n]/.test(list.text.replace(/\\r|\\n/g, ''));
      return { ok, class: 'hardened', detail: `upload=${up.status}, uploadDelete=${del?.status}, sheikhCreate=${coverRes.status}, list=${list.status}; filename never used in disk path; CRLF/NUL kept in DB setting but JSON.stringify escapes them (no header reflection)`,
        loc: lineOf('src/server/index.js', 'app.post(\'/api/uploads/init\'') };
    });

    await probe(g, '4.3 ZIP declared size smaller than actual uncompressed + checksum mismatch', async () => {
      const real = Buffer.alloc(100, 0x41);
      const small = zipStore([
        { name: 'manifest.json', data: manifest([{ path: 'media/small.bin', size: 5, sha256: sha(real.subarray(0, 5)) }]) },
        { name: 'media/small.bin', data: real },
      ]);
      const badHash = zipStore([
        { name: 'manifest.json', data: manifest([{ path: 'media/hash.bin', size: 50, sha256: sha('0'.repeat(50)) }]) },
        { name: 'media/hash.bin', data: Buffer.alloc(50, 0x42) },
      ]);
      const a = await imp(base, small), b = await imp(base, badHash);
      return { ok: a.status === 400 && b.status === 400, class: 'hardened',
        detail: `undersized-declared=${a.status} (${a.text.slice(0, 100)}), bad-sha256=${b.status}`, loc: IMPORT };
    });

    await probe(g, '4.4 ZIP symlink ancestor (ZIP mode + pre-existing DATA_DIR symlink dir)', async () => {
      // (a) symlink entry in ZIP (mode 0120777)
      const payload = Buffer.from('SYMLINK_PWN');
      const zipLink = zipStore([
        { name: 'manifest.json', data: manifest([
          { path: 'media/linkdir', size: 0, sha256: sha(Buffer.alloc(0)) },
          { path: 'media/linkdir/escape.txt', size: payload.length, sha256: sha(payload) },
        ]) },
        { name: 'media/linkdir', data: Buffer.from(outsideDir), mode: 0o120777 },
        { name: 'media/linkdir/escape.txt', data: payload },
      ]);
      const a = await imp(base, zipLink);
      // (b) symlink ancestor directory already present inside DATA_DIR
      const linkDir = path.join(srv.dataDir, 'media', 'esc-dir');
      fs.mkdirSync(path.dirname(linkDir), { recursive: true });
      try { fs.symlinkSync(outsideDir, linkDir); } catch {}
      const zipAnc = zipStore([
        { name: 'manifest.json', data: manifest([{ path: 'media/esc-dir/escape.txt', size: payload.length, sha256: sha(payload) }]) },
        { name: 'media/esc-dir/escape.txt', data: payload },
      ]);
      const b = await imp(base, zipAnc);
      try { fs.unlinkSync(linkDir); } catch {} // restore DATA_DIR for later probes
      return { ok: a.status === 400 && b.status >= 400 && b.status < 500 && !fs.existsSync(path.join(outsideDir, 'escape.txt')),
        class: 'hardened', detail: `zip-symlink-entry=${a.status} (${a.text.slice(0, 100)}), fs-symlink-ancestor=${b.status} (${b.text.slice(0, 100)}), outside untouched=${!fs.existsSync(path.join(outsideDir, 'escape.txt'))}`,
        loc: `${SYMLINK}, ${NOESC}` };
    });

    await probe(g, '4.5 ZIP absolute / drive / parent-traversal entry paths', async () => {
      const data = Buffer.from('ABS');
      const targets = [`/tmp/huwayni-r3-abs-${process.pid}.txt`, 'C:\\evil.txt', 'media/../abs.txt', 'media\\..\\abs.txt'];
      const seen = [];
      for (const p of targets) {
        const z = zipStore([
          { name: 'manifest.json', data: manifest([{ path: p, size: data.length, sha256: sha(data) }]) },
          { name: p, data },
        ]);
        const r = await imp(base, z);
        seen.push(`${p}=>${r.status}`);
        if (r.status !== 400 || fs.existsSync(p))
          return { ok: false, class: 'vuln', detail: seen.join(', '), loc: RESOLVE };
      }
      return { ok: true, class: 'hardened', detail: seen.join(', '), loc: RESOLVE };
    });

    await probe(g, '4.6 ZIP bomb ratio: 100 MiB highly compressible declared entry', async () => {
      const chunk = Buffer.alloc(1024 * 1024, 0); // 1 MiB zeros, reused 100 times
      const times = 100;
      const deflated = await packDeflate(chunk, times);
      // sha256 of 100 MiB zeros computed streaming from the same 1 MiB chunk
      const h = crypto.createHash('sha256');
      for (let i = 0; i < times; i++) h.update(chunk);
      const mCorrect = manifest([{ path: 'media/bomb.bin', size: deflated.uncompressed, sha256: h.digest('hex') }]);
      const zip = zipMixed([
        { name: 'manifest.json', data: mCorrect },
        { name: 'media/bomb.bin', deflate: deflated },
      ]);
      const r = await imp(base, zip);
      const onDisk = fs.existsSync(path.join(srv.dataDir, 'media', 'bomb.bin'))
        ? fs.statSync(path.join(srv.dataDir, 'media', 'bomb.bin')).size : 0;
      return { ok: r.status === 200 && onDisk === deflated.uncompressed, class: 'info',
        detail: `100MiB zeros compressed to ${deflated.compressed.length} bytes (ratio ${(deflated.uncompressed / deflated.compressed.length).toFixed(0)}:1); import=${r.status} (${r.text.slice(0, 160)}), disk=${onDisk}; caps are 512MiB/entry and 4GiB total, so bounded but generous`,
        repro: `POST /api/archive/import?mode=merge with 100MiB zero-run ZIP -> ${r.status} (writes 100MiB to DATA_DIR)`,
        loc: `${lineOf('src/server/exporters.js', 'MAX_ZIP_ENTRY_BYTES')}, ${IMPORT}` };
    });

    await probe(g, '4.7 Import with lock_hash in settings (merge into unlocked install -> owner lockout)', async () => {
      const attackerPass = 'r3-attacker-takeover';
      const salt = crypto.randomBytes(16).toString('hex');
      const lockHash = `${salt}:${deriveLock(attackerPass, salt)}`;
      const tmp = path.join(srv.dataDir, 'crafted.sqlite');
      const sdb = new DatabaseSync(tmp);
      const tables = ['lectures', 'text_state', 'text_revisions', 'sync_segments', 'sync_revisions',
        'notes', 'series', 'series_items', 'settings'];
      for (const t of tables) sdb.exec(`CREATE TABLE ${t} ${t === 'settings' ? '(key TEXT, value TEXT, updated_at TEXT)' : '(id TEXT, key TEXT, value TEXT)'}`);
      sdb.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)').run('lock_hash', lockHash, nowIso());
      sdb.close();
      const dbBytes = fs.readFileSync(tmp);
      const z = zipStore([
        { name: 'manifest.json', data: manifest([{ path: 'archive.sqlite', size: dbBytes.length, sha256: sha(dbBytes) }]) },
        { name: 'archive.sqlite', data: dbBytes },
      ]);
      const before = await j(base, 'GET', '/api/health');
      const r = await imp(base, z);
      const after = await j(base, 'GET', '/api/health');
      const api = await j(base, 'GET', '/api/lectures');
      const attacker = await j(base, 'POST', '/api/lock/verify', { passphrase: attackerPass });
      const owner = await j(base, 'POST', '/api/lock/verify', { passphrase: 'owner-pass' });
      const hardened = before.json?.locked === false && r.status === 200 && after.json?.locked === false
        && api.status === 200 && attacker.json?.ok === false;
      return { ok: hardened, class: hardened ? 'hardened' : 'vuln',
        detail: `before.locked=${before.json?.locked}, import=${r.status}, after.locked=${after.json?.locked}, /api/lectures=${api.status}, attackerVerify=${attacker.json?.ok}, ownerVerify=${owner.json?.ok}; imported lock_hash is ignored so an archive cannot lock out an unlocked owner`,
        repro: hardened ? undefined : `POST /api/archive/import?mode=merge with settings row ('lock_hash','<salt>:<scrypt(attacker-pass)>') -> after.locked=${after.json?.locked}`,
        loc: `${IMPORT}, ${lineOf('src/server/exporters.js', 'lock_hash')}` };
    });

    // Second isolated instance: locked install should NOT have its lock_hash overwritten by merge.
    const srv2 = startIsolated(PORT2);
    try {
      await srv2.ready();
      const ownerPass = 'r3-owner-pass-999';
      await j(srv2.base, 'PUT', '/api/settings/lock', { passphrase: ownerPass });
      const salt = crypto.randomBytes(16).toString('hex');
      const dbBytes = (() => {
        const p = path.join(srv2.dataDir, 'crafted2.sqlite');
        const sdb = new DatabaseSync(p);
        for (const t of ['lectures', 'text_state', 'text_revisions', 'sync_segments', 'sync_revisions', 'notes', 'series', 'series_items', 'settings'])
          sdb.exec(`CREATE TABLE ${t} ${t === 'settings' ? '(key TEXT, value TEXT, updated_at TEXT)' : '(id TEXT, key TEXT, value TEXT)'}`);
        sdb.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)').run('lock_hash', `${salt}:${deriveLock('r3-attacker', salt)}`, nowIso());
        sdb.close();
        return fs.readFileSync(p);
      })();
      const z = zipStore([
        { name: 'manifest.json', data: manifest([{ path: 'archive.sqlite', size: dbBytes.length, sha256: sha(dbBytes) }]) },
        { name: 'archive.sqlite', data: dbBytes },
      ]);
      const ownerVerify = await j(srv2.base, 'POST', '/api/lock/verify', { passphrase: ownerPass });
      const sess2 = { Cookie: `ha_session=${cookieVal(ownerVerify) || signSession(masterKey(srv2.dataDir))}` };
      const r = await raw(srv2.base, 'POST', '/api/archive/import?mode=merge', {
        headers: { 'Content-Type': 'application/zip', 'Content-Length': String(z.length), ...sess2 }, body: z, timeoutMs: 30000,
      });
      const ownerCheck = await j(srv2.base, 'POST', '/api/lock/verify', { passphrase: ownerPass });
      const attackerCheck = await j(srv2.base, 'POST', '/api/lock/verify', { passphrase: 'r3-attacker' });
      await probe(g, '4.8 Merge into already-locked install does not overwrite owner lock_hash (INSERT OR IGNORE)', async () => {
        const ok = r.status === 200 && ownerCheck.json?.ok === true && attackerCheck.json?.ok === false;
        return { ok, class: 'hardened',
          detail: `import=${r.status} (${r.text.slice(0, 160)}), owner verify=${ownerCheck.json?.ok}, attacker verify=${attackerCheck.json?.ok}`, loc: IMPORT };
      });
    } finally {
      await srv2.stop();
    }
    fs.rmSync(outsideDir, { recursive: true, force: true });
  } finally {
    await srv.stop();
  }
  process.exitCode = printGroup(g) ? 1 : 0;
})().catch(e => { console.error('G4 harness error:', e); process.exitCode = 1; });
