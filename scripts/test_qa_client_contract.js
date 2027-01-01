/* QA group 2: static client/server API contract, auth contract, live CSP & asset integrity. */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ROOT, read, exists, lines, Suite, assert, eq, bundleModule, md5File, md5Buffer, lineOf } = require('./test_qa_client_lib');

const s = new Suite('2. Client/server static & live contract');
const CLIENT = path.join(ROOT, 'src/client/src');
const SERVER = read('src/server/index.js');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
}
const clientFiles = walk(CLIENT).filter(f => /\.(js|jsx)$/.test(f)).sort();

/* Extract every API call with its HTTP method. */
const calls = [];
for (const abs of clientFiles) {
  const rel = path.relative(ROOT, abs);
  const src = fs.readFileSync(abs, 'utf8');
  const re = /\b(get|post|put|patch|del|api|url|sendBlob)\s*\(\s*(['"`])((?:\\.|(?!\2).)*)\2/g;
  let m;
  while ((m = re.exec(src))) {
    const fn = m[1], raw = m[3];
    const tail = src.slice(m.index, m.index + 400);
    let method = ({ get: 'GET', post: 'POST', put: 'PUT', patch: 'PATCH', del: 'DELETE', url: 'GET' })[fn];
    if (fn === 'api' || fn === 'sendBlob') {
      const mm = /\bmethod\s*:\s*['"]([A-Z]+)['"]/.exec(tail.slice(0, 250));
      if (mm) method = mm[1];
      else if (fn === 'sendBlob') {
        const sm = /,\s*['"](GET|POST|PUT|PATCH|DELETE)['"]/.exec(tail.slice(raw.length, raw.length + 80));
        method = sm ? sm[1] : 'POST';
      }
    }
    const normalized = raw.replace(/\$\{[^}]*\}/g, ':p').replace(/[?#].*$/, '');
    calls.push({
      file: rel, line: src.slice(0, m.index).split('\n').length,
      fn, method, path: normalized, raw,
    });
  }
}

const routes = [...SERVER.matchAll(/app\.(get|post|put|patch|delete)\(\s*'([^']+)'/g)]
  .map((m, i) => ({ method: m[1].toUpperCase(), path: m[2], line: SERVER.slice(0, m.index).split('\n').length }));

function matchesRoute(call, route) {
  if (call.method !== route.method) return false;
  const a = call.path.split('/'), b = route.path.split('/');
  if (a.length !== b.length) return false;
  return a.every((seg, i) => {
    if (b[i].startsWith(':')) return true;
    return seg === b[i];
  });
}

s.check(`all ${calls.length} client API calls resolve to an Express route`, () => {
  assert(calls.length >= 50, 'extracted call count plausible');
  assert(routes.length >= 50, 'extracted route count plausible');
  const bad = [];
  for (const c of calls) {
    /* Expand the single dynamic action placeholder from literal jobAction() call sites. */
    let expanded = [c];
    if (c.raw.includes('/${action}')) {
      const ingest = read('src/client/src/screens/Ingest.jsx');
      const actions = [...ingest.matchAll(/jobAction\([^,]+,\s*'([a-z]+)'/g)].map(m => m[1]);
      assert(actions.length > 0, 'jobAction literal values found');
      expanded = actions.map(a => ({ ...c, path: c.path.replace(/\/api\/jobs\/:p\/:p$/, `/api/jobs/:p/${a}`), raw: `${c.raw} -> ${a}` }));
    }
    for (const e of expanded) {
      if (!routes.some(r => matchesRoute(e, r)))
        bad.push(`${e.method} ${e.path} @ ${e.file}:${e.line}`);
    }
  }
  assert(bad.length === 0, `unmatched routes (${bad.length}): ${bad.join('; ')}`);
  return true;
});
s.check('every extracted client API path starts with /api/', () => {
  const bad = calls.filter(c => !c.path.startsWith('/api/'));
  assert(bad.length === 0, bad.map(c => `${c.file}:${c.line} ${c.path}`).join('; '));
});

/* --- auth contract --- */
s.check('App.jsx GET /api/health derives lock from (locked && !authenticated)', () => {
  const app = read('src/client/src/App.jsx');
  assert(/get\('\/api\/health'\)\.then\(h => setLocked\(!\(!?h\.locked\s*&&\s*!h\.authenticated\)\)\)/.test(app) ||
    /get\('\/api\/health'\)\.then\(h => setLocked\(!!\(h\.locked && !h\.authenticated\)\)\)/.test(app),
    'exact locked && !authenticated check in App.jsx');
  assert(lineOf('src/client/src/App.jsx', "get('/api/health')") != null, 'health call present');
});
s.check('api.js sends credentials:same-origin and X-Requested-With only on mutations (behavioral)', () => {
  const seen = [];
  const stubFetch = async (url, opts) => {
    seen.push({ url, opts });
    return { ok: true, text: async () => '{"ok":true}' };
  };
  const mod = bundleModule('src/client/src/api.js', {
    window: { location: { pathname: '/AlHuwainiArchive/notes' } },
  });
  const origFetch = global.fetch;
  global.fetch = stubFetch;
  try {
    mod.exports.get('/api/health');
    mod.exports.post('/api/lock/verify', { passphrase: 'x' });
    mod.exports.del('/api/notes/1', { confirm: 'DELETE' });
    mod.exports.sendBlob('/api/lectures/1/cover', 'blob', 'PUT', 'image/png');
  } finally { global.fetch = origFetch; }
  eq(seen.length, 4, '4 requests captured');
  for (const r of seen) {
    eq(r.opts.credentials, 'same-origin', `${r.url} credentials`);
    assert(r.url.startsWith('/AlHuwainiArchive/api/'), `${r.url} BASE prefix`);
  }
  eq(seen[0].opts.headers['X-Requested-With'], undefined, 'GET has no X-Requested-With');
  eq(seen[0].opts.headers['Content-Type'], 'application/json', 'GET JSON content type');
  for (let i = 1; i < 4; i++)
    eq(seen[i].opts.headers['X-Requested-With'], 'huwayni-archive', `${seen[i].url} X-Requested-With`);
  eq(seen[3].opts.headers['Content-Type'], 'image/png', 'raw blob keeps custom content type');
  return true;
});
s.check('POST /api/lock/verify sets session cookie server-side before /api auth middleware', () => {
  const verifyLine = lineOf('src/server/index.js', "app.post('/api/lock/verify'");
  const setCookieLine = lineOf('src/server/index.js', 'setSessionCookie(req, res);');
  const mwLine = lineOf('src/server/index.js', "app.use('/api', (req, res, next) => {");
  const healthLine = lineOf('src/server/index.js', "app.get('/api/health'");
  assert(verifyLine && setCookieLine && mwLine && healthLine, 'all auth anchors found');
  assert(healthLine < verifyLine && verifyLine < setCookieLine && setCookieLine < mwLine,
    `order health(${healthLine}) < verify(${verifyLine}) < setCookie(${setCookieLine}) < middleware(${mwLine})`);
  return true;
});
s.check('server auth middleware gates /api on locked && no session', () =>
  /if \(getSetting\('lock_hash'\) && !hasValidSession\(req\)\)\s*return res\.status\(401\)/.test(SERVER));
s.check('server verifies X-Requested-With / Origin gate on mutations', () =>
  /app\.use\(express\.json/.test(SERVER) && /forbidden origin/.test(SERVER));

/* --- live CSP & asset integrity (read-only GETs) --- */
const BASE_URL = 'https://mohamedadel.cfd/AlHuwainiArchive/';
let liveIndex = null, liveHeaders = null;
async function fetchLive() {
  if (liveIndex) return;
  const r = await fetch(BASE_URL);
  assert(r.ok, `live GET ${BASE_URL} => ${r.status}`);
  liveHeaders = r.headers;
  liveIndex = Buffer.from(await r.arrayBuffer());
}
s.check('live CSP allows exact sha256 hash of dist/index.html inline script', async () => {
  await fetchLive();
  const html = read('src/client/dist/index.html');
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  assert(scripts.length === 1, `expected 1 inline script, got ${scripts.length}`);
  const hash = `'sha256-${crypto.createHash('sha256').update(scripts[0][1]).digest('base64')}'`;
  const csp = liveHeaders.get('content-security-policy') || '';
  const scriptSrc = (csp.split(';').map(x => x.trim()).find(x => x.startsWith('script-src')) || '');
  assert(scriptSrc.includes(hash), `CSP script-src missing ${hash}: ${scriptSrc}`);
  assert(scriptSrc.includes("'self'"), 'script-src has self');
  assert(!scriptSrc.includes("'unsafe-inline'") && !scriptSrc.includes("'unsafe-eval'"), 'no unsafe inline/eval');
  return true;
});
s.check('dist/index.html app.js/app.css version query matches local bundle mtimes', () => {
  const html = read('src/client/dist/index.html');
  const jsVer = /href="\.\/app\.js\?v=(\d+)"/.exec(html) || /src="\.\/app\.js\?v=(\d+)"/.exec(html);
  const cssVer = /\.\/app\.css\?v=(\d+)/.exec(html);
  assert(jsVer && cssVer, 'both versioned asset tags present');
  eq(jsVer[1], cssVer[1], 'js and css share build token');
  const v = Number(jsVer[1]);
  const jsM = fs.statSync(path.join(ROOT, 'src/client/dist/app.js')).mtimeMs;
  const cssM = fs.statSync(path.join(ROOT, 'src/client/dist/app.css')).mtimeMs;
  const htmlM = fs.statSync(path.join(ROOT, 'src/client/dist/index.html')).mtimeMs;
  const maxM = Math.max(jsM, cssM, htmlM);
  assert(v >= maxM - 50 && v - maxM < 60000, `version ${v} outside build mtime window [${maxM - 50}, ${maxM + 60000}]`);
  return true;
});
s.check('live index.html / app.js / app.css MD5 equals local MD5', async () => {
  await fetchLive();
  const v = /\.\/app\.js\?v=(\d+)/.exec(read('src/client/dist/index.html'))[1];
  eq(md5Buffer(liveIndex), md5File('src/client/dist/index.html'), 'index.html MD5');
  for (const asset of [`app.js?v=${v}`, `app.css?v=${v}`]) {
    const r = await fetch(BASE_URL + asset);
    assert(r.ok, `GET ${asset} => ${r.status}`);
    const buf = Buffer.from(await r.arrayBuffer());
    eq(md5Buffer(buf), md5File('src/client/dist/' + asset.split('?')[0]), `${asset} MD5`);
  }
  return true;
});

s.reportAsync().then(r => { process.exitCode = r.fail ? 1 : 0; });
