# Information Architecture — أرشيف الحويني

**Status:** ratified 2026-12-30 · Mobile-first · RTL · 7 screens + contextual sheets

## 1. Chrome (shell)

| Element | Desktop (≥1024px) | Mobile (<1024px) |
|---|---|---|
| **Header** (56px, sticky, all screens) | Title «أرشيف الحويني — للمحاضرات والخطب» · global search `/` · theme toggle · quick export/import · settings | Same, title shortens to «أرشيف الحويني» |
| **Sidebar** (260px, collapsible 64px) | المكتبة · السلاسل · الملاحظات · الرفع والطابور · الإعدادات + «أكمل الاستماع» (3 items) + NIM status + disk space | Hidden |
| **Bottom nav** (64px + safe-area) | Hidden | المكتبة · السلاسل · [central raise/upload FAB] · الملاحظات · الإعدادات — replaced by lecture tools on the lecture screen |

Sidebar uses same canvas background + hairline border (no color fragmentation).
Max 7 top-level destinations (Miller's law); advanced items disclosed from
header/library.

## 2. Screens

1. **المكتبة (Library — home)**
   - Global search bar (body text, raw, notes, titles, tags) + filters
     (continue listening / category / tags / media state / series).
   - **Rows of wider cards** (horizontal, scrollable per row), grouped by:
     «أكمل الاستماع» · «الأحدث» · series · category. Each wide card shows title,
     2-line description, full-width `SanadStrip` (live progress + note dots +
     word-match seal), tags, media-state badge.
   - Compact archive summary at top (counts, total hours, latest additions);
     detailed stats reachable from the summary.
   - Floating upload button (thumb reach).

2. **شاشة المادّة (Lecture workspace)**
   - Player (video or audio-only) + tools: skip silence (off / ≥2s / ≥4s),
     speed 0.5x–3x, A→B repeat, listen-only mode.
   - **Dual `SanadStrip`**: lecture progress + active note `[start → end]`
     progress + clickable/draggable note markers.
   - **Dual note button** («ابدأ ملاحظة» / «إيقاف الملاحظة», hotkey `N`) at
     thumb reach; live elapsed timer while recording.
   - Three tabs: **المتن** (Tiptap block editor with audio-proof sync),
     **الملاحظات** (collapsed by default, note cards + loop modes),
     **المراجعة والتصدير** (Diff, sync review, re-transcribe range, PDF/DOCX/JSON/SRT).

3. **السلاسل (Series)**
   - Full CRUD: add, edit, reorder (drag / up-down), save, delete.
   - Series detail: reorder lectures inside the series.
   - Deleting a series unlinks its lectures; lectures are never deleted.

4. **الملاحظات (Notes & Review Session — two tabs)**
   - Tab 1 «كل الملاحظات»: collapsed list of note cards across the whole archive,
     global search, sort by time / recency / category.
   - Tab 2 «جلسة المراجعة»: sequential playback queue of notes from multiple
     lectures with the same loop modes (once / N times / forever).

5. **الرفع والطابور (Ingest & Queue)**
   - Resumable chunked upload, progress, pause/resume, cancel + `.part` cleanup.
   - Job states: upload → ffmpeg audio/Opus → TinyASR `ar` → NIM formatting &
     metadata → SRT/JSON/PDF generation. Survives reload.

6. **الإعدادات (Settings)**
   - NIM: encrypted key (masked), full live `/v1/models` searchable dropdown,
     Test Connection via real `/v1/chat/completions`, manual model ID.
   - Appearance: dark / light / system, palettes, `--olive` + `--brass` custom
     colors with AA contrast guard, reading size.
   - One-click export / import (`archive.zip`) + lock + default playback prefs.

7. **القفل (Lock)** — only when local passphrase lock is enabled.

## 3. Contextual sheets (no separate route)

New note card (after dual button) · Diff (`raw` / `formatted` / `approved`) ·
sync review with clip · re-transcribe range · export options (cover, Hindi-Indic
footer page numbers) · media state management (full / audio-only / text-only) ·
quick search `/`.

**Rule:** anything needing the lecture context opens as a sheet above it;
anything needing long browsing/entity management gets its own screen.

## 4. Locked navigation decisions

- «الرف» renamed to **«المكتبة»**; library uses **rows of wider cards**.
- Notes & Review Session are **two tabs in one screen**.
- Archive stats: compact summary in المكتبة + optional detail view.
- Bottom nav is **replaced by lecture tools** on the lecture screen.
