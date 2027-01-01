'use strict';
/** QA R3 Group 3: parser & Content-Type confusion, deep JSON, unicode separators, __proto__. */
const { DatabaseSync } = require('node:sqlite');
const {
  startIsolated, raw, j, group, probe, printGroup, lineOf, nowIso,
} = require('./test_qa_r3_redteam_common');

const PORT = 3813;
const LEC = 'r3-parser-lec';
const BODY = lineOf('src/server/index.js', "app.use(express.json({ limit: '4mb' }))");
const PROGRESS = lineOf('src/server/index.js', "app.post('/api/lectures/:id/progress'");
const PATCHLEC = lineOf('src/server/index.js', "app.patch('/api/lectures/:id'");

(async () => {
  const srv = startIsolated(PORT);
  const g = group('G3 Parser / Content-Type / Prototype');
  const base = srv.base;
  try {
    await srv.ready();
    const db = new DatabaseSync(`${srv.dataDir}/archive.sqlite`);
    db.prepare('INSERT INTO lectures (id,title,created_at,updated_at) VALUES (?,?,?,?)')
      .run(LEC, 'parser-lecture', nowIso(), nowIso());
    const settings = () => j(base, 'GET', '/api/settings');
    const lecture = () => j(base, 'GET', `/api/lectures/${LEC}`);

    await probe(g, '3.1 multipart/form-data to JSON mutation endpoints', async () => {
      const body = Buffer.from('--b\r\nContent-Disposition: form-data; name="theme"\r\n\r\n{"mode":"dark"}\r\n--b--\r\n');
      const r = await raw(base, 'PATCH', '/api/settings', {
        headers: { 'Content-Type': 'multipart/form-data; boundary=b', 'Content-Length': String(body.length) }, body,
      });
      const s = await settings();
      const ok = r.status === 200 && !s.json.theme?.mode;
      return { ok, class: 'hardened', detail: `PATCH status=${r.status}; theme unchanged=${JSON.stringify(s.json.theme)}`, loc: BODY };
    });

    await probe(g, '3.2 text/plain to JSON mutation endpoints', async () => {
      const body = Buffer.from('{"theme":{"mode":"dark"},"passphrase":"abcd"}');
      const a = await raw(base, 'PATCH', '/api/settings', {
        headers: { 'Content-Type': 'text/plain', 'Content-Length': String(body.length) }, body,
      });
      const v = await raw(base, 'POST', '/api/lock/verify', {
        headers: { 'Content-Type': 'text/plain', 'Content-Length': String(body.length) }, body,
      });
      const s = await settings();
      const ok = a.status === 200 && v.json?.ok === false && !s.json.theme?.mode && !v.headers['set-cookie'];
      return { ok, class: 'hardened', detail: `PATCH=${a.status} (no-op), verify=${v.status} ok=${v.json?.ok} cookie=${!!v.headers['set-cookie']}`, loc: BODY };
    });

    await probe(g, '3.3 Content-Type charset / case / +json variations', async () => {
      const cases = [
        ['application/json; charset=utf-8', Buffer.from('{"theme":{"mode":"light"}}'), 'parse'],
        ['Application/JSON', Buffer.from('{"theme":{"mode":"dark"}}'), 'parse'],
        ['application/json; charset=utf-16le', Buffer.from('{"theme":{"mode":"utf16"}}', 'utf16le'), 'any'],
        ['application/json; charset=utf-16le', Buffer.from('{"theme":{"mode":"confused"}}'), 'reject'],
        ['application/vnd.api+json', Buffer.from('{"theme":{"mode":"light"}}'), 'any'],
      ];
      const seen = [];
      for (const [ct, body, expect] of cases) {
        const r = await raw(base, 'PATCH', '/api/settings', {
          headers: { 'Content-Type': ct, 'Content-Length': String(body.length) }, body,
        });
        const s = await settings();
        const parsed = r.status < 400 && s.json.theme?.mode !== undefined;
        seen.push(`${ct}[${body.length}B]=>${r.status}(parsed=${parsed})`);
        if (expect === 'parse' && !parsed) return { ok: false, class: 'vuln', detail: seen.join(', ') };
        if (expect === 'reject' && parsed) return { ok: false, class: 'vuln', detail: seen.join(', ') };
        if (r.status >= 500) return { ok: false, class: 'vuln', detail: seen.join(', ') };
      }
      return { ok: true, class: 'hardened', detail: seen.join(', ') + ' (body-parser uses iconv-lite for declared charset; mismatched charset cannot inject a parsed object)', loc: BODY };
    });

    await probe(g, '3.4 Duplicate JSON keys (last-wins semantics)', async () => {
      const body = Buffer.from('{"theme":{"mode":"light"},"theme":{"mode":"duplicate"}}');
      const r = await raw(base, 'PATCH', '/api/settings', {
        headers: { 'Content-Type': 'application/json', 'Content-Length': String(body.length) }, body,
      });
      const s = await settings();
      return { ok: r.status === 200 && s.json.theme?.mode === 'duplicate', class: 'info',
        detail: `status=${r.status}; effective theme.mode=${s.json.theme?.mode}; JSON.parse last-wins, no validation bypass observed`, loc: BODY };
    });

    await probe(g, '3.5 Deep nested JSON (depth 1000, <4MiB) and 4MiB cap', async () => {
      let deep = { leaf: 1 };
      for (let i = 0; i < 1000; i++) deep = { n: deep };
      const a = await j(base, 'PATCH', '/api/settings', { theme: deep });
      const health = await j(base, 'GET', '/api/health');
      const big = await raw(base, 'PATCH', '/api/settings', {
        headers: { 'Content-Type': 'application/json' },
        body: Buffer.from('{"theme":{"pad":"' + 'A'.repeat(4 * 1024 * 1024) + '"}}'), timeoutMs: 8000,
      });
      const ok = a.status === 200 && health.status === 200 && big.status === 413;
      return { ok, class: 'hardened', detail: `depth1000=${a.status}, health=${health.status}, 4MiB+=${big.status}`, loc: BODY };
    });

    await probe(g, '3.6 Unicode line separators U+2028/U+2029 in stored strings', async () => {
      const title = 'a\u2028b\u2029c';
      const r = await j(base, 'PATCH', `/api/lectures/${LEC}`, { title });
      const get = await lecture();
      const s = await j(base, 'GET', '/api/search?q=a');
      const ok = r.status === 200 && get.json?.title === title && s.status === 200;
      return { ok, class: 'hardened', detail: `PATCH=${r.status}, roundtrip=${JSON.stringify(get.json?.title)}, search=${s.status}`, loc: PATCHLEC };
    });

    await probe(g, '3.7 __proto__ in playback_prefs (object spread) and prototype pollution canary', async () => {
      const body = Buffer.from('{"playback_prefs":{"__proto__":{"polluted":true,"authenticated":true,"status":999},"rate":1.5}}');
      const r = await raw(base, 'POST', `/api/lectures/${LEC}/progress`, {
        headers: { 'Content-Type': 'application/json', 'Content-Length': String(body.length) }, body,
      });
      const get = await lecture();
      const health = await j(base, 'GET', '/api/health');
      const settingsAfter = await settings();
      const ok = r.status === 200 && get.json?.playback_prefs?.rate === 1.5
        && health.json?.authenticated === false && !('polluted' in (health.json || {}))
        && !('polluted' in (settingsAfter.json || {}));
      return { ok, class: 'hardened',
        detail: `POST=${r.status}, stored rate=${get.json?.playback_prefs?.rate}, own __proto__ key=${Object.prototype.hasOwnProperty.call(get.json?.playback_prefs || {}, '__proto__')}, canary polluted=${'polluted' in (health.json || {})}, health.authenticated=${health.json?.authenticated}`,
        loc: PROGRESS };
    });

    await probe(g, '3.8 __proto__ / non-array tags handling', async () => {
      const bodyObj = Buffer.from('{"tags":{"__proto__":{"polluted":true},"x":1}}');
      const bad = await raw(base, 'PATCH', `/api/lectures/${LEC}`, {
        headers: { 'Content-Type': 'application/json', 'Content-Length': String(bodyObj.length) }, body: bodyObj,
      });
      const bodyArr = Buffer.from('{"tags":["__proto__","constructor"]}');
      const okArr = await raw(base, 'PATCH', `/api/lectures/${LEC}`, {
        headers: { 'Content-Type': 'application/json', 'Content-Length': String(bodyArr.length) }, body: bodyArr,
      });
      const health = await j(base, 'GET', '/api/health');
      return { ok: bad.status < 500 && okArr.status === 200 && health.status === 200,
        class: bad.status >= 500 ? 'vuln' : 'hardened',
        detail: `tags=object -> ${bad.status} (${bad.text.slice(0, 120)}), tags=array -> ${okArr.status}, health=${health.status}`,
        repro: bad.status >= 500 ? `PATCH /api/lectures/${LEC} with {"tags":{"__proto__":{"polluted":true},"x":1}} -> ${bad.status}` : undefined,
        loc: `${PATCHLEC}, ${lineOf('src/server/db.js', 'function rebuildSearchIndex')}` };
    });

    await probe(g, '3.9 Serialized responses free of prototype pollution', async () => {
      const [h, s, l, n] = await Promise.all([
        j(base, 'GET', '/api/health'), j(base, 'GET', '/api/settings'),
        j(base, 'GET', `/api/lectures/${LEC}`), j(base, 'GET', '/api/notes'),
      ]);
      const all = [h, s, l, n];
      const clean = all.every(r => r.status === 200 && !/^.*"polluted":true/.test(r.text.split('playback_prefs')[0]))
        && h.json?.authenticated === false && !('polluted' in (h.json || {}))
        && !('polluted' in (s.json || {})) && !('polluted' in (n.json?.[0] || {}));
      return { ok: clean, class: 'hardened',
        detail: `no top-level pollution or auth flag; playback_prefs owns inert __proto__ data key; all nosniff=${all.every(r => r.headers['x-content-type-options'] === 'nosniff')}` };
    });
  } finally {
    await srv.stop();
  }
  process.exitCode = printGroup(g) ? 1 : 0;
})().catch(e => { console.error('G3 harness error:', e); process.exitCode = 1; });
