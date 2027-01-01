/* QA R2 — Live asset integrity (GET-only, read-only) against https://mohamedadel.cfd/AlHuwainiArchive/ */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ROOT, read, Suite, assert, eq, md5File, md5Buffer } = require('./test_qa_client_lib');

const BASE = 'https://mohamedadel.cfd/AlHuwainiArchive/';

async function get(rel) {
  const url = new URL(rel, BASE);
  assert(url.protocol === 'https:', `unsafe scheme ${url.protocol}`);
  const r = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(12000) });
  const buf = Buffer.from(await r.arrayBuffer());
  return { url: url.href, status: r.status, headers: r.headers, buf, text: () => buf.toString('utf8') };
}

const seq = [];
const s2 = {
  check(name, fn) { seq.push({ name, fn }); },
  async run() {
    const suite = new Suite('R2-D. Live asset integrity (GET-only)');
    for (const { name, fn } of seq) {
      try {
        const out = await fn();
        const ok = out === true || out === undefined;
        suite.results.push({ name, ok, detail: ok ? '' : String(out || 'assertion failed') });
      } catch (e) { suite.results.push({ name, ok: false, detail: String(e.message) }); }
    }
    return suite.report();
  },
};

let indexRes = null;
async function liveIndex() {
  if (!indexRes) indexRes = await get('');
  return indexRes;
}

s2.check('GET / returns 200 HTML and CSP script-src contains exact sha256 of inline index.html script', async () => {
  const r = await liveIndex();
  eq(r.status, 200, 'GET / status');
  const html = r.text();
  assert(/<!doctype html>/i.test(html) && /<html[^>]*dir="rtl"/.test(html), 'RTL HTML document missing');
  const localHtml = read('src/client/dist/index.html');
  const scripts = [...localHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  assert(scripts.length === 1, `expected 1 inline script in local index.html, got ${scripts.length}`);
  const hash = `'sha256-${crypto.createHash('sha256').update(scripts[0][1]).digest('base64')}'`;
  const csp = r.headers.get('content-security-policy') || '';
  const scriptSrc = (csp.split(';').map(x => x.trim()).find(x => x.startsWith('script-src')) || '');
  assert(scriptSrc.includes(hash), `CSP script-src missing ${hash}: ${scriptSrc}`);
  assert(scriptSrc.includes("'self'") && !scriptSrc.includes("'unsafe-inline'") && !scriptSrc.includes("'unsafe-eval'"),
    `unsafe script-src: ${scriptSrc}`);
  return true;
});

s2.check('live index.html uses current bundle version query (no deprecated/stale ?v= token)', async () => {
  const live = (await liveIndex()).text();
  const local = read('src/client/dist/index.html');
  const vOf = h => [/src="\.\/app\.js\?v=(\d+)"/, /href="\.\/app\.css\?v=(\d+)"/].map(re => re.exec(h)?.[1]);
  const [liveJs, liveCss] = vOf(live), [localJs, localCss] = vOf(local);
  assert(liveJs && liveCss, `live versioned asset tags missing (js=${liveJs}, css=${liveCss})`);
  eq(liveJs, liveCss, 'live js/css version token match');
  eq(liveJs, localJs, 'live version equals local dist version (no deprecated bundle query)');
  eq(liveCss, localCss, 'live css version equals local dist css version');
  const maxM = Math.max(
    fs.statSync(path.join(ROOT, 'src/client/dist/app.js')).mtimeMs,
    fs.statSync(path.join(ROOT, 'src/client/dist/app.css')).mtimeMs,
    fs.statSync(path.join(ROOT, 'src/client/dist/index.html')).mtimeMs,
  );
  const v = Number(liveJs);
  assert(v >= maxM - 50 && v - maxM < 60000,
    `version ${v} outside local build mtime window [${maxM - 50}, ${maxM + 60000}]`);
  const allVersions = [...live.matchAll(/[?&]v=(\d+)/g)].map(m => m[1]);
  assert(allVersions.every(x => x === localJs), `deprecated version queries present: ${[...new Set(allVersions)].join(',')}`);
  return true;
});

s2.check('GET /, /app.js, /app.css: live MD5 equals local dist MD5', async () => {
  const r = await liveIndex();
  eq(md5Buffer(r.buf), md5File('src/client/dist/index.html'), 'index.html MD5');
  const v = /src="\.\/app\.js\?v=(\d+)"/.exec(read('src/client/dist/index.html'))[1];
  for (const rel of [`app.js?v=${v}`, `app.css?v=${v}`]) {
    const a = await get(rel);
    eq(a.status, 200, `GET ${rel} status`);
    eq(md5Buffer(a.buf), md5File('src/client/dist/' + rel.split('?')[0]), `${rel} MD5`);
  }
  return true;
});

s2.check('PWA manifest.webmanifest reachable, valid, and RTL Arabic', async () => {
  const r = await get('manifest.webmanifest');
  eq(r.status, 200, 'GET manifest.webmanifest status');
  const m = JSON.parse(r.text());
  eq(m.lang, 'ar', 'manifest lang'); eq(m.dir, 'rtl', 'manifest dir');
  eq(m.display, 'standalone', 'manifest display');
  assert(Array.isArray(m.icons) && m.icons.length >= 2, `manifest icons count ${m.icons?.length}`);
  eq(md5Buffer(r.buf), md5File('src/client/dist/manifest.webmanifest'), 'manifest MD5');
  return true;
});

s2.check('favicon.ico, favicon.svg and PWA icon PNGs reachable with matching bytes', async () => {
  for (const rel of ['favicon.ico', 'favicon.svg', 'icons/icon-192.png', 'icons/icon-512.png']) {
    const r = await get(rel);
    eq(r.status, 200, `GET ${rel} status`);
    assert(r.buf.length > 100, `${rel} suspiciously small (${r.buf.length} bytes)`);
    eq(md5Buffer(r.buf), md5File('src/client/dist/' + rel), `${rel} MD5`);
  }
  return true;
});

s2.run().then(r => { process.exitCode = r.fail ? 1 : 0; process.exit(process.exitCode); });
