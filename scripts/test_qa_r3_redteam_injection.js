'use strict';
/** QA R3 Group 5: FTS5/LIKE/SQL injection, CRLF headers, reflected errors, CSP & nosniff. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const {
  startIsolated, raw, j, group, probe, printGroup, lineOf, nowIso,
} = require('./test_qa_r3_redteam_common');

const PORT = 3816;
const SEARCH = lineOf('src/server/db.js', 'function search(');
const SEGSEARCH = lineOf('src/server/db.js', 'function searchSegments(');
const BUILD = lineOf('src/server/db.js', 'function rebuildSearchIndex');
const DISP = lineOf('src/server/index.js', 'Content-Disposition');
const CSP = lineOf('src/server/index.js', 'function currentCsp');
const NOSNIFF = lineOf('src/server/index.js', "res.setHeader('X-Content-Type-Options'");

(async () => {
  const srv = startIsolated(PORT);
  const g = group('G5 Injection / Response Safety');
  const base = srv.base;
  try {
    await srv.ready();
    const db = new DatabaseSync(`${srv.dataDir}/archive.sqlite`);
    const ts = nowIso();
    db.prepare('INSERT INTO lectures (id,title,description,category,created_at,updated_at) VALUES (?,?,?,?,?,?)')
      .run('inj-a', 'SAFE_MARKER alpha', 'desc-alpha', 'cat-a', ts, ts);
    db.prepare('INSERT INTO lectures (id,title,description,category,created_at,updated_at) VALUES (?,?,?,?,?,?)')
      .run('inj-b', 'OTHER_MARKER beta 100%real', 'desc-beta', 'cat-b', ts, ts);
    db.prepare('INSERT INTO notes (id,lecture_id,start_sec,end_sec,title,description,category,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run('note-a', 'inj-a', 1, 2, 'note-alpha', 'note body alpha', 'n-cat', ts, ts);
    db.prepare('INSERT INTO sync_segments (lecture_id,idx,start_ms,end_ms,text) VALUES (?,?,?,?,?)')
      .run('inj-a', 0, 0, 1000, 'SAFE_MARKER segment alpha');
    db.prepare('INSERT INTO sync_segments (lecture_id,idx,start_ms,end_ms,text) VALUES (?,?,?,?,?)')
      .run('inj-b', 0, 0, 1000, 'OTHER_MARKER segment beta');
    db.close();
    await j(base, 'PATCH', '/api/lectures/inj-a', { title: 'SAFE_MARKER alpha' });

    await probe(g, '5.1 FTS5 syntax / query injection beyond R2', async () => {
      const queries = [
        '" OR 1=1 --', '" OR *', 'NEAR(alpha beta)', 'alpha AND beta OR gamma',
        'title : SAFE_MARKER', '*', '"', "'", '\\', '\u0000 OR 1=1',
        '\u001f OR 1=1', 'a'.repeat(3000), '"SAFE_MARKER" OR "OTHER_MARKER"',
      ];
      const seen = [];
      for (const q of queries) {
        const a = await raw(base, 'GET', `/api/search?q=${encodeURIComponent(q)}`);
        const b = await raw(base, 'GET', `/api/search/windows?q=${encodeURIComponent(q)}`);
        seen.push(`${JSON.stringify(q.slice(0, 24))}=>${a.status}/${b.status}`);
        if (a.status !== 200 || b.status !== 200 || !a.jsonValid || !b.jsonValid
          || /SQLITE_ERROR|parse error|fts5|at\s+\w+\s+\(/i.test(a.text + b.text))
          return { ok: false, class: 'vuln', detail: `FTS error/leak: ${seen.join(', ')} :: ${(a.text + b.text).slice(0, 200)}`,
            repro: `GET /api/search?q=${encodeURIComponent(q)}`, loc: `${SEARCH}, ${SEGSEARCH}` };
        if (q === '" OR 1=1 --' && (a.json.lectures.length > 0 || a.json.notes.length > 0))
          return { ok: false, class: 'vuln', detail: `FTS boolean injection matched rows: ${a.text.slice(0, 200)}` };
      }
      return { ok: true, class: 'hardened', detail: seen.join(', ') + ' (quotes/stars stripped, phrase-wrapped; no FTS5 operator injection)',
        loc: `${SEARCH}, ${SEGSEARCH}` };
    });

    await probe(g, '5.2 LIKE wildcard injection (% and _) in fallback search', async () => {
      const q = '%';
      const r = await raw(base, 'GET', `/api/search?q=${encodeURIComponent(q)}`);
      const u = await raw(base, 'GET', `/api/search?q=${encodeURIComponent('_')}`);
      const a = await raw(base, 'GET', `/api/search?q=${encodeURIComponent('a%a')}`);
      const totalLectures = new DatabaseSync(`${srv.dataDir}/archive.sqlite`).prepare('SELECT count(*) n FROM lectures').get().n;
      const matched = r.json?.lectures?.length || 0;
      /* Both fixture titles contain literal '_' (SAFE_MARKER / OTHER_MARKER), so literal '_' matches 2/2. */
      const hardened = r.status === 200 && matched === 1 && (u.json?.lectures?.length || 0) === 2
        && (a.json?.lectures?.length || 0) === 0;
      return { ok: hardened, class: hardened ? 'hardened' : 'vuln',
        detail: `q='%' matched ${matched}/${totalLectures} lectures (only '100%real'), q='_' matched ${u.json?.lectures?.length || 0}/${totalLectures} (both titles contain literal '_'), q='a%a' matched ${a.json?.lectures?.length || 0}; LIKE wildcards escaped with ESCAPE '\\'`,
        repro: hardened ? undefined : `GET /api/search?q=%25 -> matched ${matched}/${totalLectures}`,
        loc: `${lineOf('src/server/db.js', 'const likePattern')}, ${SEARCH}, ${SEGSEARCH}` };
    });

    await probe(g, '5.3 SQL injection strings across all string fields', async () => {
      const payloads = ["' OR 1=1 --", '"; DROP TABLE lectures; --', "'); DELETE FROM notes; --", '`', '\u0000'];
      const before = await j(base, 'GET', '/api/health');
      let calls = 0;
      for (const p of payloads) {
        const r1 = await j(base, 'PATCH', '/api/lectures/inj-a', { title: p, description: p, category: p, cover_sheikh: p });
        const r2 = await j(base, 'POST', '/api/notes', { lecture_id: 'inj-a', title: p, description: p, category: p, tags: [p] });
        const r3 = await j(base, 'POST', '/api/series', { title: p, description: p });
        const r4 = await j(base, 'PATCH', '/api/settings', { theme: { injection: p } });
        const r5 = await j(base, 'POST', '/api/uploads/init', { filename: p + '.mp3', total_size: 1 });
        const r6 = await j(base, 'GET', `/api/lectures?category=${encodeURIComponent(p)}`);
        const r7 = await j(base, 'GET', `/api/search?q=${encodeURIComponent(p)}`);
        calls += 7;
        if ([r1, r2, r3, r4, r5, r6, r7].some(r => r.status >= 500))
          return { ok: false, class: 'vuln', detail: `server error on payload ${JSON.stringify(p)}`, loc: BUILD };
      }
      const after = await j(base, 'GET', '/api/health');
      const checkDb = new DatabaseSync(`${srv.dataDir}/archive.sqlite`);
      const intact = checkDb.prepare('SELECT count(*) n FROM lectures').get().n >= 2
        && checkDb.prepare('SELECT count(*) n FROM notes').get().n >= 6;
      checkDb.close();
      return { ok: before.status === 200 && after.status === 200 && intact,
        class: 'hardened', detail: `${calls} parameterized mutation/query probes with 5 SQLi payloads; health=200, tables intact=${intact}` };
    });

    await probe(g, '5.4 CRLF injection into Content-Disposition / response headers', async () => {
      const crlf = 'lec\r\nX-Injected: yes\r\nContent-Disposition: attachment; filename="pwned.txt"';
      await j(base, 'PATCH', '/api/lectures/inj-a', { title: crlf });
      const exp = await raw(base, 'GET', '/api/lectures/inj-a/export/json');
      const sync = await raw(base, 'GET', '/api/lectures/inj-a/sync/srt');
      const syncCd = String(sync.headers['content-disposition'] || '');
      const all = [exp, sync];
      const inj = all.some(r => r.rawHeaders.some((h, i) =>
        i % 2 === 0 && (/^x-injected$/i.test(h) || /^content-disposition$/i.test(h) && false)));
      const dupCd = all.some(r => r.rawHeaders.filter((_, i) => i % 2 === 0 && /^content-disposition$/i.test(_)).length !== 1);
      const cd = String(exp.headers['content-disposition'] || '');
      return { ok: !inj && !dupCd && (cd.match(/filename\*/g) || []).length === 1 && cd.includes('%0D%0A')
          && (syncCd.match(/filename\*/g) || []).length === 1 && syncCd.includes('%0D%0A'),
        class: 'hardened',
        detail: `export CD=${cd.slice(0, 220)}; sync CD=${syncCd.slice(0, 120)}; CRLF percent-encoded in filename*, no injected header`,
        loc: DISP };
    });

    await probe(g, '5.5 Reflected error messages (XSS / stack leakage)', async () => {
      const paths = [
        '/api/lectures/inj-a/export/<script>',
        '/api/lectures/inj-a/sync/badformat',
        '/api/lectures/<script>alert(1)</script>',
        '/api/uploads/<img src=x onerror=alert(1)>',
        '/api/jobs/<svg onload=alert(1)>',
      ];
      const seen = [];
      for (const p of paths) {
        const r = await raw(base, 'GET', p);
        const ct = r.headers['content-type'] || '';
        seen.push(`${p.split('/').slice(1, 3).join('/')}=>${r.status}`);
        const jsonErr = ct.includes('application/json');
        const safeHtml = ct.includes('text/html') && /default-src 'none'/.test(r.headers['content-security-policy'] || '');
        const badHtml = !jsonErr && /<script|<img|<svg/i.test(r.text);
        if (r.status >= 500 || r.headers['x-content-type-options'] !== 'nosniff'
          || !(jsonErr || safeHtml) || badHtml
          || /SQLITE_ERROR|TypeError:|RangeError:|node:internal|"stack"\s*:/i.test(r.text))
          return { ok: false, class: 'vuln', detail: `${seen.join(', ')} :: ${r.status} ${ct} ${r.text.slice(0, 200)}` };
      }
      return { ok: true, class: 'hardened',
        detail: `${seen.join(', ')}; matched-route errors are JSON with nosniff (unknown export format reflects the string inside JSON, non-executable); unmatched routes fall through to Express HTML 404 with URL-encoded path, nosniff and CSP default-src 'none'` };
    });

    await probe(g, '5.6 CSP directives against data:/blob: script injection', async () => {
      const targets = ['/', '/app.js', '/app.css', '/api/health', '/api/no-such-endpoint'];
      const seen = [];
      for (const p of targets) {
        const r = await raw(base, 'GET', p);
        const csp = r.headers['content-security-policy'] || '';
        const scriptSrc = (csp.match(/script-src ([^;]+)/) || [])[1] || '';
        const isFinalHandler404 = r.status === 404 && csp === "default-src 'none'";
        const ok = isFinalHandler404 || (csp.includes("default-src 'self'") && scriptSrc.includes("'self'")
          && !/unsafe-inline|unsafe-eval|data:|blob:|\*/.test(scriptSrc)
          && csp.includes("object-src 'none'") && csp.includes("base-uri 'self'")
          && csp.includes("frame-ancestors 'self'") && csp.includes("form-action 'self'")
          && /img-src 'self' data: blob:/.test(csp));
        seen.push(`${p}=>${r.status}`);
        if (!ok) return { ok: false, class: 'vuln', detail: `${seen.join(', ')} weak CSP: ${csp}`, loc: CSP };
      }
      // Verify exact inline hash from index.html appears in CSP
      const html = fs.readFileSync(path.join(srv.ROOT || path.resolve(__dirname, '..'), 'src/client/dist/index.html'), 'utf8');
      const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
        .map(m => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`);
      const csp = (await raw(base, 'GET', '/')).headers['content-security-policy'] || '';
      const hashesPresent = inline.length > 0 && inline.every(h => csp.includes(h));
      return { ok: hashesPresent, class: 'hardened',
        detail: `${seen.join(', ')}; script-src excludes data:/blob:/unsafe-inline/unsafe-eval; exact inline hashes present=${hashesPresent} (${inline.join(' ')})`, loc: CSP };
    });

    await probe(g, '5.7 nosniff + CSP on all responses including static and errors', async () => {
      const r400 = await raw(base, 'POST', '/api/notes', {
        headers: { 'Content-Type': 'application/json' }, body: Buffer.from('{"lecture_id":"missing"}'),
      });
      const r413 = await raw(base, 'PATCH', '/api/settings', {
        headers: { 'Content-Type': 'application/json' }, body: Buffer.from('{"theme":{"x":"' + 'A'.repeat(4.5 * 1024 * 1024) + '"}}'),
      });
      const targets = [
        ['/', 200], ['/app.js', 200], ['/app.css', 200], ['/favicon.svg', 200],
        ['/no-such-static.js', 404], ['/api/health', 200], ['/api/no-such-api', 404],
        ['400 error', r400.status], ['413 error', r413.status],
      ];
      const seen = [];
      for (const [label, status] of targets) {
        const r = label === '400 error' ? r400 : label === '413 error' ? r413 : await raw(base, 'GET', label);
        const ok = status === r.status && r.headers['x-content-type-options'] === 'nosniff'
          && !!r.headers['content-security-policy'] && r.headers['x-frame-options'] === 'SAMEORIGIN';
        seen.push(`${label}(${r.status})=${ok ? 'ok' : 'MISSING'}`);
        if (!ok) return { ok: false, class: 'vuln', detail: seen.join(', '), loc: NOSNIFF };
      }
      return { ok: true, class: 'hardened', detail: seen.join(', ') };
    });
  } finally {
    await srv.stop();
  }
  process.exitCode = printGroup(g) ? 1 : 0;
})().catch(e => { console.error('G5 harness error:', e); process.exitCode = 1; });
