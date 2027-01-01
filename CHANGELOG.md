# Changelog

## 1.2.1 — 2027-01-01

Patch release driven by three independent specialist QA workers (API/security
black-box, end-to-end lifecycle, client logic/contract/a11y): 252 QA assertions
now pass with zero failures.

- **No host-path leakage:** `serializeLecture` removes duplicate spread and drops
  `original_path`, `audio_path`, `cover_path`, `original_mime`; `serializeNote`
  drops `tags_json`; relative DB paths in `assertWithinData` are anchored to
  `DATA_DIR`.
- **Archive portability:** import rewrites `original_path`/`audio_path`/`cover_path`
  into the target `DATA_DIR`, so exported and re-imported archives keep working
  audio/video media instead of 404.
- **Data integrity:** `/progress` clamps `position_sec` to `[0, duration_sec]`;
  lecture deletion re-sequences `series_items.sort_order` contiguously; short
  note search fallback is Arabic-normalized; `/sync/json` serves the canonical
  `transcript.json` verbatim so `generated_at` matches disk.
- **Accessibility:** 44px interactive chips in `RetranscribeSheet` and
  `CoverSheet`; `role="tabpanel"`/`aria-controls`/`aria-labelledby` on Lecture
  and Notes tabs; roll peek text no longer loses AA contrast via opacity.
- **QA suites added:** `scripts/test_qa_api_suite.js` (125 PASS),
  `scripts/test_qa_e2e_lifecycle.js` + helpers/shim (42 PASS),
  `scripts/test_qa_client_*.js` (85 PASS). All seven original suites pass too.

## 1.2.0 — 2027-01-01

Security hardening and playback/session reliability release following a full
API/function/feature/security audit of all 60 endpoints and the client.

- **Real authentication gate (P0):** signed HMAC-SHA256 HttpOnly `SameSite=Strict`
  session cookie issued by `/api/lock/verify`, required on all `/api/*` when
  `lock_hash` exists; `/api/health` now reports `authenticated`. Enabling/changing
  the passphrase while locked requires an existing session. CSRF `Origin`
  validation, `nosniff`, `X-Frame-Options`, `Referrer-Policy`, and a hash-pinned
  CSP. Existing passphrase hash is preserved.
- **XSS & MIME:** upload MIME derived only from an audio/video extension
  allowlist; `/api/lectures/:id/media` never echoes client-supplied MIME and
  always sends `Content-Disposition: attachment`.
- **Path & archive safety:** `assertWithinData()` (realpath + symlink rejection)
  on every DB-stored path; `removeWithinData()` uses `lstatSync`; chunk uploads
  capped at 8 MiB with strict sequential offsets and atomic completion; archive
  import capped at 2 GiB with ZIP magic, `confirm=DELETE` for replace mode,
  manifest path containment and zip-bomb limits, staged `import.sqlite`.
- **Protocol & resilience:** 416 for invalid `Range` (was malformed 206/crash),
  413 for oversized bodies, generic 500 without error leakage, per-IP rate limits
  on lock/NIM/export/upload, sanitized NIM upstream errors, transactional
  `rebuildSearchIndex()`, `jobQueue.stop()` before lecture deletion, DB-first
  ordering on media-state and cover replacement.
- **Playback & features:** media now seeks once on load to saved/deep-link
  position (`initialSec`); review-session `unlisten` TypeError and unbounded
  polling fixed; `paused` included in live polling; frozen-roll prev/next uses
  displayed index; `newest` job sort implemented; Ctrl+N no longer hijacked;
  A→B safe when duration unknown; upload cancel/pref persist races removed.
- **Accessibility:** visible `:focus-visible` rings restored, AA text contrast
  4.5:1 guard applied to custom colors and presets (system-mode aware),
  `--lec-soft` raised to ≈8:1, Escape + focus trap on all sheets, 44px tablet
  controls, hardened lock screen (busy state, inline error, show/hide password).
- **Verification:** all seven suites pass, including new `scripts/test_security.js`
  (lock bypass, CSRF, MIME, path containment, symlink escape, Range, chunk cap,
  zip-slip, rate limits); low-memory esbuild bundle `app.js 911.2kb`,
  `app.css 26.1kb`.

## 1.1.0 — 2027-01-01

Major transcription reliability, parallel queue, and mobile reading experience
release, live at <https://mohamedadel.cfd/AlHuwainiArchive/>.

- **ASR sentence reassembly v2:** `reassemblePieces()` now uses `[.؟!]` as the
  primary boundary with a 3 s pause fallback and clause-aware caps at `[،:]`
  (`gapMs:3000, maxMs:30000, maxWords:60, minSoftWords:8`), calibrated against
  real 90 s audio where intra-sentence pauses reach 2.04 s; word order and
  `wordFingerprint` are unchanged. All full ingests and retranscriptions use
  unified ≤90 s `batchedAsrSegments()` with open-sentence carry-over.
- **Multi-file upload & live transcription queue:** batch file selection,
  material `transcript_status` / `segment_count` / `job` in `/api/lectures`,
  `lecture_title` and Arabic-normalized filter/sort/search in `/api/jobs`.
- **Parallel ASR sessions:** `src/server/queue.js` runs 2 concurrent TinyASR
  sessions by default (`ASR_CONCURRENCY` 1–3, ≥350 MB free-memory guard),
  cooperative pause/resume using `jobs.resume_json` (`cursor_sec` + carry),
  stop that kills ffmpeg/ASR, and confirmed job-only deletion. `/api/queue`
  exposes capacity, load, and free memory.
- **Notebook roll («رول الدفتر»):** fixed-height synced sentence roll under the
  media with moving ruled lines, previous/active/next peek, creamy paper by day
  and warm parchment by night, brass margin rule, sentence counter, active
  sentence progress, note dot, and «علامة على هذه الجملة» opening the note
  editor on the active range. No page-level scrolling; `scrollIntoView` removed
  from `SyncView`.
- **Ghost auto-follow toggle:** semi-transparent `Link2`/`Unlink` button toggles
  roll follow without stopping audio; `auto_follow` persists with
  `last_position_sec` in `playback_prefs`; manual swipe freezes follow,
  prev/next still navigates the frozen roll, re-enabling snaps to the spoken
  sentence. Deep-link `initialSec` is preserved against saved position.
- **Mobile-first visual redesign («مخطوطة السند»):** cohesive manuscript
  identity across all six screens and shared sheets — three surface planes,
  Naskh editorial titles with brass rules, active brass bottom-nav indicator,
  brass grab handles, recessed control wells, 44 px touch targets, AA contrast
  in dark and light, 320 px→1440 px and short-landscape safe, CSS-only over
  existing tokens with desktop rules and `:root` tokens untouched.
  Spec in `docs/MOBILE_REDESIGN_SPEC.md`.
- **Text-state UPSERT fix:** `applyApprovedText()` upserts `text_state` so a
  lecture interrupted during ingest can still have its approved text applied.
- **Search P0 live:** `fts_segments` + `bm25()` + `fts_notes.body` +
  `/api/search/windows` and «مقاطع مطابقة» results; P1/P2 await embeddings.
- **Docs & memory:** `memory.md` and `MEMORY.md` synced with the 31 Dec delivery
  log, review lessons, and `memory/IMPLEMENTED-2027-01-01.md`.
- **Verification:** `test_reassembly.js`, `test_queue_status.js`,
  `test_parallel_queue.js`, `test_search_p0.js`, `test_delete.js`,
  `test_covers.js` all pass; low-memory esbuild bundle `v=1798747780879`
  verified live with matching JS/CSS MD5.

## 1.0.0 — 2026-12-30

First production release of **أرشيف الحويني — للمحاضرات والخطب**, live at
<https://mohamedadel.cfd/AlHuwainiArchive/>.

- Arabic-only on-device ASR via TinyASR `ar` INT4 (`TelegramMessenger/TinyASR`,
  Apache-2.0) using the official prebuilt WASM in an isolated child process;
  streaming `ffmpeg → f32le 16 kHz → tinyasr_file_push`.
- Permanent Opus audio preservation, resumable chunked uploads with no size cap,
  silence-gap detection, A→B repeat, skip-silence, speed 0.5x–3x, listen-only mode.
- Immutable `raw_text` with deterministic word-fidelity guard on AI formatting,
  revision ledger (`manual` / `re_asr`), Tiptap RTL block editor, Diff view,
  sentence-level sync review, and range re-transcription.
- Timestamped note cards (dual start/stop button + `N` hotkey), optional AI
  title/description/tags/category, loop modes (once / N / forever), collapsed
  notes list, global search, and multi-lecture review session.
- NVIDIA NIM integration: encrypted key in app settings, full live searchable
  model list, real `/v1/chat/completions` connection test, graceful offline fallback.
- SQLite + FTS5 trigram Arabic search, series CRUD with ordering, wider-card rows
  in «المكتبة», `SanadStrip` signature component, dark/light + customizable
  olive/brass theme with AA contrast guard, ornamental Kufic logo + favicon.ico.
- PDF/DOCX export with cover, notes index, Arabic RTL shaping and Hindi-Indic
  footer page numbers; canonical `transcript.json` + derived `.srt`/`.vtt`.
- One-click portable `archive.zip` export/import with SHA-256 verification and
  automatic pre-import safety backup; local passphrase lock.
- Deployed under `/AlHuwainiArchive` via nginx + Cloudflare Tunnel and supervised
  by PM2; verified end-to-end with real Arabic audio and the full API suite.
