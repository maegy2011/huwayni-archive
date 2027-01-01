'use strict';
/** QA R3 Group 2: auth/cookie parsing, verify timing, token malleability, lock state transitions. */
const crypto = require('node:crypto');
const {
  startIsolated, raw, j, cookieVal, masterKey, signSession,
  group, probe, printGroup, lineOf,
} = require('./test_qa_r3_redteam_common');

const PORT = 3812;
const PASS = 'r3-auth-pass-123';
const NEW_PASS = 'r3-auth-new-pass-456';
const PARSE = lineOf('src/server/index.js', 'function parseCookies');
const VERIFY = lineOf('src/server/index.js', "app.post('/api/lock/verify'");
const PUTLOCK = lineOf('src/server/index.js', "app.put('/api/settings/lock'");
const DELLOCK = lineOf('src/server/index.js', "app.delete('/api/settings/lock'");
const SIGN = lineOf('src/server/crypto.js', 'function signSession');

(async () => {
  const srv = startIsolated(PORT);
  global.__r3srv = srv;
  const g = group('G2 Auth / Cookie / Session');
  const base = srv.base;
  try {
    await srv.ready();
    const set = await j(base, 'PUT', '/api/settings/lock', { passphrase: PASS });
    if (set.status !== 200) throw new Error('lock setup failed');
    const key = masterKey(srv.dataDir);
    /* Use a genuine epoch-bound cookie issued by /api/lock/verify. */
    const tok = cookieVal(await j(base, 'POST', '/api/lock/verify', { passphrase: PASS }));
    const health = cookieHeader => j(base, 'GET', '/api/health', undefined, { Cookie: cookieHeader });
    const auth = c => health(`ha_session=${c}`);

    await probe(g, '2.1 Cookie parsing ambiguities (duplicate/quoted/semicolon/encoded/whitespace)', async () => {
      const cases = [
        ['duplicate valid then invalid', `ha_session=${tok}; ha_session=invalid.sig`, false],
        ['duplicate invalid then valid', `ha_session=invalid.sig; ha_session=${tok}`, true],
        ['quoted value', `ha_session="${tok}"`, false],
        ['leading other cookie', `foo=bar; ha_session=${tok}`, true],
        ['trailing other cookie', `ha_session=${tok}; evil=1`, true],
        ['percent-encoded leading space', `ha_session=%20${tok}`, false],
        ['percent-encoded trailing space (base64url ignores whitespace)', `ha_session=${tok}%20`, true],
        ['percent-encoded semicolon', `ha_session=${tok}%3Badmin=1`, false],
        ['trailing raw whitespace', `ha_session=${tok}   `, true],
        ['surrounding spaces around =', `  ha_session = ${tok}  `, true],
        ['uppercase cookie name', `HA_SESSION=${tok}`, false],
        ['duplicate valid then empty', `ha_session=${tok}; ha_session=`, false],
      ];
      const seen = [];
      for (const [label, val, want] of cases) {
        const r = await health(val);
        const got = !!r.json?.authenticated;
        seen.push(`${label}=>${got}`);
        if (got !== want) return { ok: false, class: 'vuln', detail: `${seen.join(', ')}; expected ${label}=>${want}`,
          repro: `GET /api/health Cookie: ${val}`, loc: PARSE };
      }
      return { ok: true, class: 'hardened', detail: seen.join(', '), loc: PARSE };
    });

    await probe(g, '2.2 Oversized 64KB Cookie header', async () => {
      let status = 'ECONNRESET';
      try {
        const r = await raw(base, 'GET', '/api/health', { headers: { Cookie: 'ha_session=' + 'A'.repeat(65536) }, timeoutMs: 3000 });
        status = String(r.status);
      } catch (e) { status = e.message; }
      const after = await health(`ha_session=${tok}`);
      const ok = (status === '431' || status === '400' || status.includes('ECONNRESET'))
        && after.status === 200 && after.json.authenticated === true;
      return { ok, class: 'hardened', detail: `oversized status=${status}; follow-up health=${after.status} authenticated=${after.json?.authenticated}`, loc: PARSE };
    });

    await probe(g, '2.3 /api/lock/verify scrypt timing distribution (5 wrong vs 1 correct)', async () => {
      const wrong = [], correct = [];
      for (let i = 0; i < 5; i++) {
        const t0 = performance.now();
        const r = await j(base, 'POST', '/api/lock/verify', { passphrase: `wrong-${i}` });
        wrong.push(+(performance.now() - t0).toFixed(1));
        if (r.json?.ok !== false || r.headers['set-cookie']) return { ok: false, class: 'vuln', detail: 'wrong passphrase accepted or set cookie' };
      }
      const t0 = performance.now();
      const okResp = await j(base, 'POST', '/api/lock/verify', { passphrase: PASS });
      correct.push(+(performance.now() - t0).toFixed(1));
      const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
      const wAvg = avg(wrong), cMs = correct[0];
      const ratio = Math.max(wAvg, cMs) / Math.min(wAvg, cMs);
      const ok = okResp.json?.ok === true && !!cookieVal(okResp) && ratio < 1.6;
      return { ok, class: 'hardened',
        detail: `wrong=[${wrong.join(',')}]ms avg=${wAvg.toFixed(1)}ms; correct=${cMs}ms; ratio=${ratio.toFixed(2)}; scryptSync+timingSafeEqual`,
        loc: VERIFY };
    });

    await probe(g, '2.4 Session token signature malleability / expiry', async () => {
      const [payload, sig] = tok.split('.');
      const flip = s => s.slice(0, 3) + (s[3] === 'A' ? 'B' : 'A') + s.slice(4);
      // Last base64url char of a 32-byte HMAC has 2 unused low bits; alternative char yields identical bytes.
      const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
      const lastIdx = alphabet.indexOf(sig[sig.length - 1]);
      const altChar = alphabet[lastIdx ^ 1];
      const malleableSig = sig.slice(0, -1) + altChar;
      const wrongKey = crypto.createHmac('sha256', crypto.randomBytes(32)).update(payload).digest('base64url');
      const epoch = (() => {
        const d = new (require('node:sqlite').DatabaseSync)(`${srv.dataDir}/archive.sqlite`, { readOnly: true });
        try { return String(d.prepare("SELECT value FROM settings WHERE key='lock_hash'").get()?.value || '').slice(0, 32); }
        finally { d.close(); }
      })();
      const signPayload = obj => {
        const p = Buffer.from(JSON.stringify(obj)).toString('base64url');
        return `${p}.${crypto.createHmac('sha256', key).update(p).digest('base64url')}`;
      };
      const future = signPayload({ v: 1, exp: Date.now() + 10 * 365 * 86400000, e: epoch });
      const past = signPayload({ v: 1, exp: Date.now() - 1000, e: epoch });
      const futurePayload = future.split('.')[0], futureSig = future.split('.')[1];
      const pastPayload = past.split('.')[0], pastSig = past.split('.')[1];
      const v2Payload = Buffer.from(JSON.stringify({ v: 2, exp: Date.now() + 86400000, e: epoch })).toString('base64url');
      const v2Sig = crypto.createHmac('sha256', key).update(v2Payload).digest('base64url');
      const cases = [
        ['valid', tok, true],
        ['flipped sig char', `${payload}.${flip(sig)}`, false],
        ['flipped payload char', `${flip(payload)}.${sig}`, false],
        ['truncated sig', `${payload}.${sig.slice(0, -2)}`, false],
        ['truncated payload', `${payload.slice(0, -2)}.${sig}`, false],
        ['wrong signing key', `${payload}.${wrongKey}`, false],
        ['past exp (signed)', `${pastPayload}.${pastSig}`, false],
        ['future exp +10y (signed)', `${futurePayload}.${futureSig}`, true],
        ['v=2 (signed)', `${v2Payload}.${v2Sig}`, false],
        ['extra dot segment', `${tok}.extra`, false],
      ];
      const seen = [];
      for (const [label, value, want] of cases) {
        const r = await auth(value);
        const got = !!r.json?.authenticated;
        seen.push(`${label}=>${got}`);
        if (got !== want) return { ok: false, class: 'vuln', detail: `${seen.join(', ')}`, loc: SIGN };
      }
      const nonCanon = await auth(`${payload}.${malleableSig}`);
      return { ok: true, class: 'hardened',
        detail: `${seen.join(', ')}; base64url-unused-bits malleability accepted=${!!nonCanon.json?.authenticated} (decodes to identical HMAC bytes, no privilege change)`,
        loc: SIGN };
    });

    await probe(g, '2.5 PUT /api/settings/lock while locked (with/without session, old passphrase ignored)', async () => {
      const noSess = await j(base, 'PUT', '/api/settings/lock', { passphrase: NEW_PASS });
      const withSessWrongOld = await j(base, 'PUT', '/api/settings/lock',
        { passphrase: NEW_PASS, old_passphrase: 'totally-wrong' }, { Cookie: `ha_session=${tok}` });
      const ok = noSess.status === 401 && withSessWrongOld.status === 200;
      return { ok, class: 'info',
        detail: `observed no-session=${noSess.status}, session+wrong-old-passphrase=${withSessWrongOld.status}; session is treated as full owner authority; old passphrase not required by design (no old_passphrase field).`,
        repro: `PUT /api/settings/lock {"passphrase":"${NEW_PASS}","old_passphrase":"totally-wrong"} with owner Cookie -> ${withSessWrongOld.status}`,
        loc: PUTLOCK };
    });

    await probe(g, '2.6 Session revocation on passphrase change and unlock/re-lock', async () => {
      // tok was issued before the passphrase change in 2.5.
      const afterChange = await auth(tok);
      const unlock = await j(base, 'DELETE', '/api/settings/lock', { passphrase: NEW_PASS }, { Cookie: `ha_session=${tok}` });
      const relock = await j(base, 'PUT', '/api/settings/lock', { passphrase: 'r3-third-pass-789' }, { Cookie: `ha_session=${tok}` });
      const afterRelock = await auth(tok);
      const hardened = afterChange.json?.authenticated === false && unlock.status === 401
        && relock.status === 401 && afterRelock.json?.authenticated === false;
      return { ok: hardened, class: hardened ? 'hardened' : 'vuln',
        detail: `statuses: afterChange=${afterChange.status} auth=${afterChange.json?.authenticated}, unlock=${unlock.status}, relock=${relock.status}, afterRelock=${afterRelock.status} auth=${afterRelock.json?.authenticated}; session tokens are bound to the lock epoch and revoked on passphrase change`,
        repro: hardened ? undefined : `old cookie survived passphrase change: afterChange.auth=${afterChange.json?.authenticated}`,
        loc: `${PUTLOCK}, ${DELLOCK}, ${SIGN}` };
    });
  } finally {
    await srv.stop();
  }
  process.exitCode = printGroup(g) ? 1 : 0;
})().catch(e => { console.error('G2 harness error:', e); console.error('server stderr tail:', (global.__r3srv || { stderr: '' }).stderr?.slice(-1500)); process.exitCode = 1; });
