# Implemented 2027-01-01 — Release 1.2.0 (Security & Reliability) <!-- project: github.com/maegy2011/huwayni-archive -->

**Trigger:** gateway-owner delegated specialist subagents after a full audit of 60 server endpoints, server functions/features, and the entire client. <!-- project: github.com/maegy2011/huwayni-archive -->

## Two independent implementation workers (non-overlapping write scopes) <!-- project: github.com/maegy2011/huwayni-archive -->

- `security_hardening_server` → `src/server/{index,exporters,db,nim,crypto}.js`, `scripts/test_api.js`, new `scripts/test_security.js`. <!-- project: github.com/maegy2011/huwayni-archive -->
- `functional_accessibility_client` → `src/client/src/**` only (13 files). <!-- project: github.com/maegy2011/huwayni-archive -->

## Locked security decisions <!-- project: github.com/maegy2011/huwayni-archive -->

- The app is publicly proxied at `https://mohamedadel.cfd/AlHuwainiArchive/` → `127.0.0.1:3780`, so loopback binding is NOT a security boundary; the lock must be enforced server-side. <!-- project: github.com/maegy2011/huwayni-archive -->
- `GET /api/health` returns `{ok, app, time, locked, authenticated}`; `POST /api/lock/verify` sets HMAC-signed `ha_session` (HttpOnly, SameSite=Strict, 30-day TTL, Secure via `x-forwarded-proto=https`); all `/api/*` except health/verify require the cookie when `lock_hash` exists. `PUT /api/settings/lock` requires an existing session when already locked. Existing `lock_hash` is untouched. <!-- project: github.com/maegy2011/huwayni-archive -->
- Client `api.js` sends `credentials:'same-origin'` and `X-Requested-With: huwayni-archive` on mutations; `App.jsx` sets `locked = !!(h.locked && !h.authenticated)`. <!-- project: github.com/maegy2011/huwayni-archive -->
- MIME derived only from an audio/video extension allowlist; `/api/lectures/:id/media` never echoes `original_mime`, always `Content-Disposition: attachment` + `nosniff`. <!-- project: github.com/maegy2011/huwayni-archive -->
- `assertWithinData()` (realpath containment + symlink rejection) on all DB-stored paths; `removeWithinData()` uses `lstatSync`. Chunk upload ≤8 MiB with sequential offsets + atomic completion; archive import ≤2 GiB, ZIP magic, `confirm=DELETE` for replace, manifest path containment, 512 MiB/entry + 4 GiB total zip-bomb caps, staged `import.sqlite`. <!-- project: github.com/maegy2011/huwayni-archive -->
- Baseline headers (`nosniff`, `SAMEORIGIN`, `same-origin`, hash-pinned CSP), CSRF Origin check, per-IP rate limits (lock 10/5min, lock change 5/5min, AI 20/min, export 5/min, upload init 60/min), sanitized NIM errors, 416 Range, 413 payload, generic 500, transactional `rebuildSearchIndex()`, `jobQueue.stop()` before lecture deletion. <!-- project: github.com/maegy2011/huwayni-archive -->

## Client functional & accessibility fixes <!-- project: github.com/maegy2011/huwayni-archive -->

- `PlayerDeck.jsx`: one-time `onLoadedMetadata`/`onCanPlay` seek to `lecture.last_position_sec` / `initialSec` per lecture id (deep links now actually start audio at target second); removed pref-change persist race; `n` shortcut guarded against modifiers; A→B safe when `duration_sec=0`. <!-- project: github.com/maegy2011/huwayni-archive -->
- `NotesScreen.jsx`: fixed numeric-timer `unlisten()` TypeError, bounded attach retries, consistent refs/state on queue edits/removals, `playAt` delegates to `onOpen` instead of DOM media query. <!-- project: github.com/maegy2011/huwayni-archive -->
- `Library.jsx` + `Lecture.jsx`: `paused` included in live polling; `Lecture.jsx` `suggestNote` busy guard. <!-- project: github.com/maegy2011/huwayni-archive -->
- `SentenceBox.jsx`: frozen-roll prev/next derived from displayed `anchorIdx`; `--lec-soft` ≥4.5:1 in dark and light. <!-- project: github.com/maegy2011/huwayni-archive -->
- `jobStatus.js` `newest` sort; `Ingest.jsx` cancel/preflight guards + 44px tablet buttons; `Sheets.jsx` focus trap/Escape + paused/cancelled re-ASR handling + cover validation; `SettingsScreen.jsx` 4.5:1 AA guard applied to presets and system mode; `theme.css` focus rings restored; `App.jsx` lock screen busy/inline error/show-password. <!-- project: github.com/maegy2011/huwayni-archive -->

## Verification <!-- project: github.com/maegy2011/huwayni-archive -->

- All 7 suites pass under `NODE_OPTIONS=--max-old-space-size=48`: `test_reassembly`, `test_queue_status`, `test_parallel_queue`, `test_search_p0`, `test_delete`, `test_covers`, `test_security` (9 groups: lock bypass/CSRF, MIME, path containment/symlink escape, 416/206, chunk cap, zip-slip, rate limits). <!-- project: github.com/maegy2011/huwayni-archive -->
- `test_asr.js /tmp/fatiha.mp3` EXIT 0; `test_api.js` isolated unlocked run EXIT 0. <!-- project: github.com/maegy2011/huwayni-archive -->
- Low-memory esbuild bundle: `app.js 911.2kb`, `app.css 26.1kb`. <!-- project: github.com/maegy2011/huwayni-archive -->
- Owner note: first load after restart requires entering the existing passphrase once to receive the signed session cookie. <!-- project: github.com/maegy2011/huwayni-archive -->
