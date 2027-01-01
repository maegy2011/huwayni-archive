# Changelog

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
