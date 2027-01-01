# Implemented 2027-01-01 — Release 1.1.0 <!-- project: github.com/maegy2011/huwayni-archive -->

**Code commit:** `a333f5a` (`chore(release): bump version to 1.1.0 and sync lockfiles`) <!-- project: github.com/maegy2011/huwayni-archive -->
**Previous feature commits:** `214bdd6` (مخطوطة السند visual redesign), `3cd3fbe` (mobile relayout), `68a36b1` (notebook roll + ghost auto-follow), `abdba28` (parallel ASR queue), `bffb855` (multi-file upload + status), `8acc053` (ASR v2 reassembly). <!-- project: github.com/maegy2011/huwayni-archive -->

## Decisions locked with the owner <!-- project: github.com/maegy2011/huwayni-archive -->

- **Notebook roll («رول الدفتر»):** fixed-height roll under the media, ruled lines move with the text, creamy paper by day / warm parchment by night, brass margin rule, sentence counter, active-sentence progress, note dot, and «علامة على هذه الجملة» opening the note editor on the active range; no page-level scrolling; `scrollIntoView` removed from `SyncView`. <!-- project: github.com/maegy2011/huwayni-archive -->
- **Ghost auto-follow:** semi-transparent `Link2`/`Unlink` toggle persisted with `last_position_sec` in `playback_prefs`; manual swipe freezes follow; prev/next moves the frozen roll; re-enabling snaps to the spoken sentence; deep-link `initialSec` wins over saved position. <!-- project: github.com/maegy2011/huwayni-archive -->
- **Parallel ASR:** 2 concurrent TinyASR sessions by default (`ASR_CONCURRENCY` 1–3), ≥350 MB free-memory guard, cooperative pause/resume via `jobs.resume_json` (`cursor_sec` + carry), stop kills ffmpeg/ASR, confirmed job-only delete. <!-- project: github.com/maegy2011/huwayni-archive -->
- **ASR v2:** `[.؟!]` as primary sentence boundary, ≥3 s gap fallback, clause-aware split at `[،:]`; ≤90 s batched decoding with open-sentence carry; word order and `wordFingerprint` unchanged. <!-- project: github.com/maegy2011/huwayni-archive -->
- **Visual redesign «مخطوطة السند»:** CSS-only mobile identity over existing tokens; `:root` token values and desktop (`>=1024px`) rules untouched; no new images, fonts or dependencies; 44 px targets and AA contrast in dark and light. <!-- project: github.com/maegy2011/huwayni-archive -->

## Files changed in this release pass <!-- project: github.com/maegy2011/huwayni-archive -->

- `package.json`, `src/client/package.json` — 1.0.0 → 1.1.0; `package-lock.json`, `src/client/package-lock.json` synced with `npm install --package-lock-only --ignore-scripts --no-audit --no-fund`. <!-- project: github.com/maegy2011/huwayni-archive -->
- `CHANGELOG.md` — 1.1.0 entry covering every feature and verification result. <!-- project: github.com/maegy2011/huwayni-archive -->
- `README.md` — top summary, version badge, Arabic and English feature bullets, repository structure (including `docs/MOBILE_REDESIGN_SPEC.md` and `memory.md`); repaired a stray full-width comma in the Arabic intro. <!-- project: github.com/maegy2011/huwayni-archive -->
- `docs/MOBILE_REDESIGN_SPEC.md` — visual concept, surface planes, component grammar, per-screen composition and locked invariants. <!-- project: github.com/maegy2011/huwayni-archive -->
- `memory.md` and `MEMORY.md` — mirroring project invariants and the 31 Dec / 1 Jan delivery log. <!-- project: github.com/maegy2011/huwayni-archive -->

## Verification <!-- project: github.com/maegy2011/huwayni-archive -->

- `NODE_OPTIONS=--max-old-space-size=48 node src/client/scripts/build-esbuild.cjs` → `app.js 901.4kb`, `app.css 25.9kb`, bundle `v=1798747780879`. <!-- project: github.com/maegy2011/huwayni-archive -->
- `test_reassembly.js`, `test_queue_status.js`, `test_parallel_queue.js`, `test_search_p0.js`, `test_delete.js`, `test_covers.js` — all pass under `--max-old-space-size=48`. <!-- project: github.com/maegy2011/huwayni-archive -->
- Live JS/CSS MD5 matches `src/client/dist`; `/`, `app.js`, `app.css`, `/api/health`, `/api/lectures`, `/api/queue` all 200 on `https://mohamedadel.cfd/AlHuwainiArchive`. <!-- project: github.com/maegy2011/huwayni-archive -->
- Static audit: 135 added CSS classes and 26 referenced custom properties all resolve in source; `scrollIntoView` count 0; `secInitRef`, `initialSec`, `auto_follow`, `last_position_sec`, `playback_prefs` intact. <!-- project: github.com/maegy2011/huwayni-archive -->
- Parent review fixes: frozen-roll navigation and displayed-sentence time/progress consistency; 56 px roll margin at ≤360 px; `:focus-visible` ring preserved; no-op `.page{padding-inline}` removed. <!-- project: github.com/maegy2011/huwayni-archive -->
