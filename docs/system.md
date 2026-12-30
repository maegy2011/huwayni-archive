# Design System — أرشيف الحويني

**UI title:** أرشيف الحويني — للمحاضرات والخطب
**Status:** ratified 2026-12-30 · Dark default with light option · RTL · WCAG 2.2 AA

## 1. Intent

One person collecting Arabic lectures and khutbas on a local machine. Primary
verbs: find a passage in seconds, listen from that second, record a timed note,
correct a transcript explicitly, export the text verbatim. The product must feel
like a **quiet, warm, well-indexed library** — not a SaaS dashboard, not a
video-streaming app.

## 2. Direction: "Library of Evidence" (مكتبة بمنطق السند)

**Domain vocabulary:** majlis · library shelf/row · paper and ink · sanad
(isnad / chain of trust) · index and series · pause marks · timestamp as a
position in the lecture.

**Color world:** dark walnut shelving, warm cream paper, brown-black ink, muted
olive bookbinding, restrained brass for time markers, warm lamp glow for the
active element.

**Signature element — `SanadStrip`:** one thin timeline object combining actual
playback progress, note markers, skipped silence gaps, and the «تطابق الكلمات ✓»
word-fidelity seal. It appears in five places: library cards, player deck, note
cards, review editor, and the PDF/DOCX export footer.

**Rejected defaults:**
- YouTube-style thumbnails → wide cards in horizontal **rows** (no cover art exists).
- Slate + blue SaaS palette with heavy shadows → warm paper surfaces + hairline borders.
- Separate upload / search / results pages → one global search + contextual sheets.

## 3. Tokens (oklch, no magic numbers)

### Semantic layers — dark (default)

| Token | Value | Role |
|---|---|---|
| `--paper-0` | `oklch(0.13 0.012 75)` | canvas (warm night paper, never `#000`) |
| `--paper-1` | `oklch(0.17 0.014 75)` | cards, sidebar |
| `--paper-2` | `oklch(0.21 0.015 75)` | dropdowns, floating sheets |
| `--paper-3` | `oklch(0.25 0.015 75)` | modals, toasts |
| `--ink-1` | `oklch(0.93 0.015 80)` | primary text |
| `--ink-2` | `oklch(0.76 0.015 80)` | secondary text |
| `--ink-3` | `oklch(0.58 0.012 80)` | metadata, timestamps |
| `--ink-4` | `oklch(0.42 0.010 80)` | disabled, placeholders |
| `--sand-line-subtle` | `oklch(1 0 0 / 0.06)` | dividers |
| `--sand-line` | `oklch(1 0 0 / 0.10)` | default borders |
| `--sand-line-strong` | `oklch(1 0 0 / 0.16)` | hover, focus containment |
| `--olive` | `oklch(0.62 0.10 155)` | brand / sanad structure |
| `--brass` | `oklch(0.76 0.11 80)` | timestamps & note markers only |
| `--seal` | `oklch(0.70 0.13 155)` | word-match ✓ |
| `--warn` | `oklch(0.78 0.12 85)` | `[غير مسموع]` |
| `--destructive` | `oklch(0.65 0.18 25)` | delete |

### Semantic layers — light (day paper)

| Token | Value |
|---|---|
| `--paper-0` | `oklch(0.98 0.008 85)` |
| `--paper-1` | `oklch(1.0 0.004 85)` |
| `--paper-2` | `oklch(1.0 0.004 85)` + `--shadow-float` |
| `--ink-1..4` | `0.18 / 0.36 / 0.50 / 0.62` (hue 75) |
| `--sand-line-*` | `oklch(0 0 0 / 0.05 / 0.08 / 0.14)` |
| `--olive` | `oklch(0.46 0.09 155)` |
| `--brass` | `oklch(0.55 0.11 80)` |

### Scale & typography

- Spacing: `--space-1..8` = `4 · 8 · 12 · 16 · 24 · 32 · 48 · 64` (base 4px).
- Radius: `--radius-card: 10px`, `--radius-control: 8px`, `--radius-pill: 999px`.
- Depth: **surface lightness shifts + hairline borders only**; shadows restricted
  to floating sheets (`--shadow-float: 0 4px 12px oklch(0 0 0 / 0.08)`).
- `--font-ui: "IBM Plex Sans Arabic"` (self-hosted; UI, labels, Hindi-Indic numerals).
- `--font-read: "Noto Naskh Arabic"` (self-hosted; long-form transcript & PDF/DOCX body).
- `--font-time: "IBM Plex Mono"` with `font-variant-numeric: tabular-nums`.
- `--leading-reading: 1.8`, `--measure: 68ch`, fluid `clamp()` for headings.

## 4. Theme customization & contrast guard

- Display modes: **dark (default) · light · system**.
- Presets: «زيتوني ونحاسي» (default) + 3 same-spirit presets; free color picking
  for `--olive` and `--brass` via oklch.
- **AA contrast guard:** derive `--on-brand` automatically; block or warn and
  offer "ضبط تلقائي" whenever a chosen accent drops body text below 4.5:1
  (large text 3:1, UI boundaries 3:1). One meaningful accent at a time.
- Reading comfort: 3 body sizes; `--measure` and `--leading-reading` follow.
- Preferences persist locally and are optionally included in `archive.zip`.
- PDF/DOCX cover follows the selected sanad color, with a "print monochrome"
  override.

## 5. Layout & components

- Header 56px sticky across all screens; sidebar 260px (collapsible 64px) on
  ≥1024px; bottom nav 64px + safe-area on <1024px, 5 items max, replaced by
  lecture tools on the lecture screen.
- Library = **horizontal rows of wider cards** (grouped by recency / continue
  listening / series / category), each card showing `SanadStrip` in full width.
- Components: `AppShell`, `SanadStrip`, `LibraryRow`, `LectureCard`, `PlayerDeck`,
  `NoteRecorderButton`, `NoteCard`, `NoteLoopBar`, `BlockEditor`, `DiffPanel`,
  `SeriesDrawer`, `ReviewQueue`, `SearchOverlay`, `SettingsSheet`, `ExportSheet`.
- Interactive states required everywhere: default, hover, active, focus-visible,
  disabled, loading (skeleton), empty, error.
- Motion: 150ms standard transitions, 200-250ms sheets, `prefers-reduced-motion`
  respected; GPU-friendly `transform`/`opacity` only.
- RTL via logical CSS properties only; touch targets ≥44px; keyboard order
  matches visual order; escape closes sheets; focus trapped in modals.

## 6. Critique checks (before shipping UI)

- Swap test: IBM Plex/Noto Naskh vs Inter, warm paper vs slate+blue, rows of
  wide cards vs YouTube grid — each swap must visibly change the product's feel.
- Squint test: `SanadStrip` + primary action must remain identifiable blurred.
- Signature test: five concrete appearances of `SanadStrip`.
- Token test: token names (`paper`, `ink`, `sand-line`, `olive`, `brass`, `seal`)
  must read as this product's world, not a generic template.
