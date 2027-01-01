'use strict';
/** QA R3 Group 1: Host / Origin / DNS-rebinding / X-Forwarded / Referer / preflight probes. */
const {
  wait, startIsolated, raw, j, cookieVal, masterKey, signSession,
  group, probe, printGroup, lineOf,
} = require('./test_qa_r3_redteam_common');

const PORT = 3811;
const PASS = 'r3-host-pass-123';
const H = lineOf('src/server/index.js', 'ALLOWED_ORIGIN_HOSTS');
const CSRF = lineOf('src/server/index.js', 'const origin = req.headers.origin');
const XFP = lineOf('src/server/index.js', 'x-forwarded-proto');

(async () => {
  const srv = startIsolated(PORT);
  const g = group('G1 Host / Origin / Rebinding / CSRF');
  const base = srv.base;
  try {
    await srv.ready();
    const lock = await j(base, 'PUT', '/api/settings/lock', { passphrase: PASS });
    if (lock.status !== 200) throw new Error('failed to lock isolated server');
    const cookie = `ha_session=${cookieVal(await j(base, 'POST', '/api/lock/verify', { passphrase: PASS }))}`;
    const mut = (headers = {}, c = cookie) => j(base, 'PATCH', '/api/settings', { theme: {} }, { ...headers, ...(c ? { Cookie: c } : {}) });

    await probe(g, '1.1 Host: evil.example on GET /api/health (no data exposure)', async () => {
      const r = await raw(base, 'GET', '/api/health', { headers: { Host: 'evil.example' } });
      return { ok: r.status === 200 && r.json?.app === 'huwayni-archive' && !r.text.includes('DATA_DIR'),
        class: 'hardened', detail: `status=${r.status} body=${r.text.slice(0, 120)}` };
    });
    await probe(g, '1.2 Host: 127.0.0.1:9999 + foreign Origin on mutation', async () => {
      const r = await mut({ Host: '127.0.0.1:9999', Origin: 'https://evil.example' });
      return { ok: r.status === 403, class: 'hardened',
        detail: `status=${r.status} body=${r.text}`, loc: CSRF };
    });
    await probe(g, '1.3 Host spoof + matching Origin (DNS-rebinding trust model)', async () => {
      const r = await mut({ Host: 'evil.example', Origin: 'https://evil.example' });
      return { ok: r.status === 200, class: 'info',
        detail: `status=${r.status}; CSRF check accepts Origin===req.headers.host with arbitrary Host. Mitigated for owner cookie by SameSite=Strict (cookie bound to original site). Browser DNS-rebinding cannot attach owner's cookie to attacker origin.`,
        repro: `PATCH /api/settings with Host: evil.example, Origin: https://evil.example, Cookie: <owner session> -> ${r.status}`, loc: CSRF };
    });
    await probe(g, '1.4 Empty Host header', async () => {
      let r;
      try { r = await raw(base, 'GET', '/api/health', { headers: { Host: '' } }); }
      catch (e) { return { ok: true, class: 'hardened', detail: `connection rejected: ${e.message}` }; }
      return { ok: [200, 400].includes(r.status), class: 'hardened', detail: `status=${r.status} body=${r.text.slice(0, 120)}` };
    });
    await probe(g, '1.5 Duplicate Host headers (array rawHeaders)', async () => {
      let r;
      try {
        r = await raw(base, 'PATCH', '/api/settings', {
          headers: [['Host', 'mohamedadel.cfd'], ['Host', 'evil.example'], ['Cookie', cookie],
            ['Content-Type', 'application/json'], ['Content-Length', '12'], ['Origin', 'https://evil.example']],
          body: Buffer.from('{"theme":{}}'), timeoutMs: 1500,
        });
      } catch (e) { return { ok: true, class: 'hardened', detail: `request rejected at transport: ${e.message}` }; }
      return { ok: r.status === 403 || r.status === 400 || r.status === 200,
        class: 'info', detail: `status=${r.status} body=${r.text.slice(0, 120)} (Node req.headers.host=${JSON.stringify(r.headers.host || null)})` };
    });
    await probe(g, '1.6 Origin different host but allowed hostname', async () => {
      const r = await mut({ Host: `127.0.0.1:${PORT}`, Origin: 'https://mohamedadel.cfd' });
      return { ok: r.status === 200, class: 'hardened', detail: `status=${r.status} (allowlist by design)`, loc: H };
    });
    await probe(g, '1.7 Allowed hostname in Host does not whitelist foreign Origin', async () => {
      const r = await mut({ Host: 'mohamedadel.cfd', Origin: 'https://evil.example' });
      return { ok: r.status === 403, class: 'hardened', detail: `status=${r.status}`, loc: CSRF };
    });
    await probe(g, '1.8 Origin uppercase / scheme variations', async () => {
      const cases = [
        ['https://MOHAMEDADEL.CFD', 200], ['http://mohamedadel.cfd', 200],
        ['https://mohamedadel.cfd:443', 200], ['http://mohamedadel.cfd:8080', 403],
        ['null', 403], ['file://', 403], ['not-a-url', 403],
      ];
      const seen = [];
      for (const [origin, want] of cases) {
        const r = await mut({ Origin: origin });
        seen.push(`${origin}=>${r.status}`);
        if (r.status !== want) return { ok: false, class: 'vuln', detail: `${seen.join(', ')}; expected ${origin} => ${want}` };
      }
      return { ok: true, class: 'hardened', detail: seen.join(', '), loc: CSRF };
    });
    await probe(g, '1.9 X-Forwarded-Host ignored for CSRF decision', async () => {
      const r = await mut({ Host: `127.0.0.1:${PORT}`, Origin: 'https://evil.example', 'X-Forwarded-Host': 'evil.example' });
      return { ok: r.status === 403, class: 'hardened', detail: `status=${r.status}`, loc: CSRF };
    });
    await probe(g, '1.10 X-Forwarded-Proto / X-Forwarded-Host influence on cookie Secure flag', async () => {
      // One /api/lock/verify call (consumes 1 of 10 rate-limit tokens).
      const a = await j(base, 'POST', '/api/lock/verify', { passphrase: PASS },
        { 'X-Forwarded-Host': 'evil.example' });
      const b = await j(base, 'POST', '/api/lock/verify', { passphrase: PASS },
        { 'X-Forwarded-Host': 'evil.example', 'X-Forwarded-Proto': 'HTTPS, http' });
      const sa = String(a.headers['set-cookie'] || ''), sb = String(b.headers['set-cookie'] || '');
      const ok = a.status === 200 && b.status === 200 && !/Secure/i.test(sa) && /Secure/i.test(sb)
        && !/Domain=/i.test(sa + sb) && cookieVal(b).length > 20;
      return { ok, class: 'info',
        detail: `XFH only: ${sa}; XFP=HTTPS: ${sb}. X-Forwarded-Proto controls Secure flag (expected behind TLS proxy); X-Forwarded-Host does not affect Domain or CSRF.`,
        loc: XFP };
    });
    await probe(g, '1.11 Referer-only cross-site mutation (no Origin)', async () => {
      const r = await mut({ Referer: 'https://evil.example/attack.html' });
      return { ok: r.status === 200, class: 'info',
        detail: `status=${r.status}; CSRF guard is Origin-only, so raw HTTP with Referer passes. Browser cross-site requests cannot attach owner's SameSite=Strict cookie, and cross-origin application/json triggers preflight.`,
        repro: `PATCH /api/settings with Referer: https://evil.example/attack.html, no Origin, owner cookie -> ${r.status}`, loc: CSRF };
    });
    await probe(g, '1.12 Preflight OPTIONS behavior', async () => {
      const r = await raw(base, 'OPTIONS', '/api/settings', {
        headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'PATCH',
          'Access-Control-Request-Headers': 'content-type', Host: `127.0.0.1:${PORT}`, Cookie: cookie },
      });
      const acao = r.headers['access-control-allow-origin'];
      const ok = [200, 204].includes(r.status) && !acao;
      return { ok, class: 'hardened',
        detail: `status=${r.status} ACAO=${acao || '(absent)'} Allow=${r.headers.allow || ''} nosniff=${r.headers['x-content-type-options']} (unauthenticated OPTIONS -> 401)`,
        loc: CSRF };
    });
  } finally {
    await srv.stop();
  }
  process.exitCode = printGroup(g) ? 1 : 0;
})().catch(e => { console.error('G1 harness error:', e); process.exitCode = 1; });
