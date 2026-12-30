# Changelog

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
