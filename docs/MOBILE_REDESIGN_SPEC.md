# Mobile Visual Redesign — أرشيف الحويني

## Concept: «مخطوطة السند» (Manuscript of the Chain)

Commit `219b7da` fixed responsive *layout*. This pass builds a distinct mobile *visual identity*:
a scholarly notebook / manuscript system where every screen reads like a folio from a
well-kept library rather than a stack of dark cards.

### Surface hierarchy (3 planes)
- **Desk (`--paper-0`)** — screen ground, editorial headers, inset wells.
- **Folio (`--paper-1`)** — raised cards, with a quiet brass top hairline and soft lift shadow.
- **Well (`--paper-0` + inset shadow + hairline)** — recessed control wells, timelines,
  filter trays, progress ledgers, nested form blocks.

### Component grammar (unified across all 6 screens + shared components)
- **Kicker**: brass hairline + `IBM Plex Sans Arabic` 500 small label ("مكتبة علم بمنطق السند").
- **Display title**: `Noto Naskh Arabic` Bold, larger mobile scale, brass underline rule.
- **Section head**: brass vertical tick + Naskh title + 1px hairline + count token.
- **Status chip / seal**: olive (active/open), brass (pending/queued), seal (done/verified),
  destructive (error), all with 1px tinted border and `--ink-1`/`--ink-2` readable text.
- **Action bar**: full-width 44px+ targets; olive primary with hairline brass rim;
  quiet secondary folio buttons; destructive outline only.
- **Card**: folio shadow, brass top hairline, clearly separated header / body / inset foot.
- **Bottom nav**: 3px brass top indicator on active item + olive wash + olive icon; no shift.
- **Sheets**: mobile grab handle, brass top hairline, Naskh sheet title, pinned brass-ruled foot.
- **Empty / loading**: unified brass-ring medallion + Naskh title + muted explanation.

### Per-screen above-the-fold composition
1. **Library**: unboxed editorial masthead + seal ribbon → 2×2 stat ledger well →
   brass-ruled filter rail → section head → 21:9 cover folio with inset footer well (sanad).
2. **Lecture** (locked order preserved): slim brass-ruled action bar → status ribbon →
   listening folio (media in inset well + `SentenceBox` roll directly below, fixed height) →
   source dossier header → brass-underlined segmented tabs → manuscript reading folio.
3. **Series**: editorial masthead + primary action strip → volume folios with brass spine,
   inset search well, ordered rows with brass step tokens and ruled action rail.
4. **Notes**: editorial masthead + sort segmented chip → brass-underlined segmented tabs →
   note folios with brass time seal and olive play seal; session tab = review deck well + queue.
5. **Ingest**: editorial masthead → upload folio with capacity ledger well →
   queue section head + refresh → filter well → ledger rows with inset progress well.
6. **Settings**: editorial masthead → folio cards with brass-ringed olive icon medallions,
   Naskh titles, inset `.stg-block` wells, segmented choice rows.

### Constraints & invariants
- CSS-only over existing tokens: no new images, fonts, dependencies, or `:root` token edits.
- No desktop (`>=1024px`) rules touched; all changes live in `<=1023.98px` media blocks.
- Breakpoint ladder: `1023.98` (system) → `640` (phone) → `480` (compact) → `360` (tiny) →
  `max-height:480px` (short landscape). Narrower blocks only override with *different* values.
- 44px touch targets, AA contrast in dark AND light, RTL, safe areas, no horizontal overflow,
  no layout shift, `prefers-reduced-motion` respected.
- Locked: media + roll above fold, ruled lines move with text, fixed roll height, no page scroll
  on sentence change, no `scrollIntoView`, `Link2`/`Unlink` auto_follow persisted, manual swipe
  freezes, prev/next moves frozen roll, re-enable snaps to spoken sentence, note marker +
  «علامة على هذه الجملة» opens NoteEditorSheet at active sentence range, `secInitRef`/`initialSec`
  untouched, every feature/control/label/API call preserved.
- No server/API/build/package changes, no PM2 restart, no commit/push, no headless Chrome.
