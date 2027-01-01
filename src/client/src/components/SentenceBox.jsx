import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, BookmarkPlus, ChevronLeft, ChevronRight, Link2, Unlink } from 'lucide-react';
import { hms, toHindiDigits } from '../utils';

/** Scoped layout rules: tokens only, no theme.css edits. Unlayered so they extend @layer components. */
const SENTENCE_CSS = `
:root{
  --lec-roll-step:calc(var(--space-6) + var(--space-2));
  --lec-roll-frame:calc(var(--lec-roll-step) * 7);
  --lec-roll-margin:calc(var(--space-12) + var(--space-8));
  --lec-paper:color-mix(in oklch,var(--paper-1) 66%,oklch(0.30 0.055 68));
  --lec-ink:oklch(0.94 0.022 84);
  --lec-soft:color-mix(in oklch,var(--lec-ink) 78%,var(--lec-paper));
  --lec-rule:color-mix(in oklch,var(--brass) 12%,transparent);
}
:root[data-theme="light"]{
  --lec-paper:color-mix(in oklch,var(--paper-1) 74%,oklch(0.93 0.05 86));
  --lec-ink:color-mix(in oklch,var(--ink-1) 94%,oklch(0.28 0.05 62));
  --lec-soft:color-mix(in oklch,var(--lec-ink) 78%,var(--lec-paper));
}
.lec-sentence{--lec-touch:calc(var(--space-10) + var(--space-1));display:flex;flex-direction:column;gap:var(--space-2);
  width:100%;max-width:var(--measure);margin-inline:auto;padding:var(--space-3) var(--space-4);
  background:color-mix(in oklch,var(--brass) 10%,var(--paper-0));
  border:1px solid color-mix(in oklch,var(--brass) 36%,var(--sand-line));
  border-inline-start:var(--space-1) solid var(--brass);border-radius:var(--radius-card);min-width:0}
.lec-sentence-head{display:flex;flex-wrap:nowrap;align-items:center;justify-content:space-between;gap:var(--space-2);min-width:0}
.lec-sentence-label{display:inline-flex;align-items:center;gap:var(--space-2);font-size:var(--text-sm);font-weight:600;
  color:var(--ink-1);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lec-sentence-label svg{color:var(--brass);flex:0 0 auto}
.lec-follow-btn{flex:0 0 auto;display:inline-grid;place-items:center;min-width:var(--lec-touch);min-height:var(--lec-touch);
  padding:var(--space-2);border:1px solid transparent;border-radius:var(--radius-control);background:transparent;
  color:var(--ink-1);opacity:.95;transition:opacity var(--dur-fast) var(--ease-standard),background var(--dur-fast),border-color var(--dur-fast)}
.lec-sentence[data-playing="true"] .lec-follow-btn{opacity:.5}
.lec-follow-btn:hover,.lec-follow-btn:focus-visible,.lec-follow-btn:active{opacity:.95;
  background:color-mix(in oklch,var(--brass) 12%,transparent);border-color:color-mix(in oklch,var(--brass) 30%,transparent)}
.lec-follow-btn[aria-pressed="false"]{color:var(--ink-2)}
/* Fixed-height notebook roll: ruled lines belong to the moving sheet, so paper and text slide together. */
.lec-roll{display:grid;grid-template-columns:var(--lec-roll-margin) minmax(0,1fr);
  width:100%;height:var(--lec-roll-frame);overflow:hidden;min-width:0;
  background:var(--lec-paper);border:1px solid var(--sand-line);border-inline-start:var(--space-1) solid var(--brass);
  border-radius:var(--radius-card);box-shadow:inset 0 0 0 1px var(--sand-line)}
.lec-roll-margin{display:flex;flex-direction:column;align-items:center;justify-content:space-between;gap:var(--space-1);
  min-width:0;padding:var(--space-2) var(--space-1);
  border-inline-end:1px solid color-mix(in oklch,var(--brass) 30%,transparent)}
.lec-roll-counter{font-family:var(--font-time);font-size:calc(var(--text-sm) * 0.85);line-height:1.4;
  text-align:center;color:var(--lec-soft);overflow-wrap:anywhere;max-width:100%}
.lec-roll-counter .num{color:var(--lec-ink);font-weight:600}
.lec-roll-note-dot{width:var(--space-2);height:var(--space-2);border-radius:var(--radius-pill);background:var(--brass);
  box-shadow:0 0 0 var(--space-1) color-mix(in oklch,var(--brass) 22%,transparent)}
.lec-roll-mark{flex:0 0 auto;display:inline-grid;place-items:center;min-width:var(--lec-touch);min-height:var(--lec-touch);
  padding:var(--space-2);border-radius:var(--radius-control);color:var(--brass);
  transition:background var(--dur-fast) var(--ease-standard)}
.lec-roll-mark:hover{background:color-mix(in oklch,var(--brass) 14%,transparent)}
.lec-roll-view{position:relative;height:100%;min-width:0;overflow:hidden;overscroll-behavior:contain;touch-action:none}
.lec-sentence-sheet{position:absolute;inset-block-start:0;inset-inline:0;min-width:0;
  background-image:repeating-linear-gradient(to bottom,
    transparent 0,transparent calc(var(--lec-roll-step) - 1px),
    var(--lec-rule) calc(var(--lec-roll-step) - 1px),var(--lec-rule) var(--lec-roll-step));
  background-size:100% var(--lec-roll-step);will-change:transform}
.lec-roll-block{height:var(--lec-roll-frame);display:flex;flex-direction:column;min-width:0}
.lec-roll-peek{flex:0 0 var(--lec-roll-step);height:var(--lec-roll-step);overflow:hidden;
  padding-inline:var(--space-3);font-family:var(--font-read);font-size:var(--reader-size);
  line-height:var(--lec-roll-step);color:var(--lec-soft);white-space:nowrap;text-align:start;
  text-overflow:ellipsis;opacity:.72;user-select:none}
.lec-roll-peek.top{-webkit-mask-image:linear-gradient(to bottom,transparent,#000 92%);
  mask-image:linear-gradient(to bottom,transparent,#000 92%)}
.lec-roll-peek.bottom{-webkit-mask-image:linear-gradient(to bottom,#000 8%,transparent);
  mask-image:linear-gradient(to bottom,#000 8%,transparent)}
.lec-roll-active{position:relative;flex:0 0 calc(var(--lec-roll-step) * 5);
  height:calc(var(--lec-roll-step) * 5);min-width:0;padding-inline:var(--space-3);
  overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;touch-action:pan-y}
.lec-roll-text{display:block;width:100%;padding:0;border:0;background:transparent;text-align:start;
  color:var(--lec-ink);font-family:var(--font-read);font-size:var(--reader-size);
  line-height:var(--lec-roll-step);overflow-wrap:anywhere;cursor:pointer}
.lec-roll-text:hover{color:color-mix(in oklch,var(--lec-ink) 82%,var(--brass))}
.lec-roll-progress{position:sticky;inset-block-end:0;margin-inline:calc(var(--space-3) * -1);
  height:2px;background:color-mix(in oklch,var(--brass) 18%,transparent);pointer-events:none}
.lec-roll-progress-fill{height:100%;width:calc(var(--lec-progress,0) * 100%);background:var(--brass)}
.lec-roll-empty{height:100%;display:grid;place-items:center;padding:var(--space-4);text-align:center;
  font-size:var(--text-sm);line-height:var(--leading-reading);color:var(--lec-soft)}
.lec-sentence-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--space-2);min-width:0}
.lec-sentence-time{display:inline-flex;align-items:center;gap:var(--space-2);font-size:var(--text-sm);
  color:var(--ink-2);white-space:nowrap}
.lec-sentence-nav{display:inline-flex;align-items:center;gap:var(--space-2);margin-inline-start:auto}
.lec-sentence-nav .icon-btn{min-width:var(--lec-touch);min-height:var(--lec-touch);
  background:var(--paper-1);border:1px solid color-mix(in oklch,var(--brass) 34%,var(--sand-line));color:var(--ink-1)}
.lec-sentence-nav .icon-btn:hover:not(:disabled){background:var(--paper-2);border-color:var(--brass);color:var(--ink-1)}
.lec-sentence-hint{padding-block:var(--space-2);font-size:var(--text-md);line-height:var(--leading-reading);color:var(--ink-2)}
@media(max-width:480px){
  :root{--lec-roll-step:calc(var(--space-6) + var(--space-1));--lec-roll-margin:calc(var(--space-12) + var(--space-4))}
  .lec-sentence{padding:var(--space-3);gap:var(--space-1)}
  .lec-roll-peek,.lec-roll-active{padding-inline:var(--space-2)}
  .lec-roll-progress{margin-inline:calc(var(--space-2) * -1)}
  .lec-sentence-nav .icon-btn{flex:0 0 auto}
}
@media(max-width:360px){
  /* 56px keeps the 44px note-marker button + 4px brass rule + 4px inset intact. */
  :root{--lec-roll-margin:calc(var(--space-10) + var(--space-4))}
  .lec-sentence-label{font-size:var(--text-sm)}
}
@media(max-height:480px){
  :root{--lec-roll-step:calc(var(--space-5) + var(--space-1))}
  .lec-sentence{padding:var(--space-2) var(--space-3);gap:var(--space-1)}
  .lec-roll-text,.lec-roll-peek{font-size:min(var(--reader-size),var(--text-md))}
  .lec-roll-margin{padding-block:var(--space-1)}
  .lec-sentence-foot{min-height:0}
}
@media(prefers-reduced-motion:reduce){
  .lec-sentence-sheet{transition:none !important}
}
/* Roll mechanics untouched: surface treatment only (no height or transform changes). */
@media(max-width:1023.98px){
  .lec-sentence{border-block-color:var(--m-brass-line);border-inline-end-color:var(--m-brass-line);
    box-shadow:var(--m-folio-shadow)}
  .lec-roll{box-shadow:var(--m-well-shadow)}
  .lec-roll-margin{border-inline-end-color:var(--m-brass-line)}
  .lec-sentence-nav .icon-btn{border-color:var(--m-brass-line)}
}
`;

const useReducedMotion = () => {
  const [reduce, setReduce] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const m = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!m) return;
    const on = () => setReduce(m.matches);
    m.addEventListener?.('change', on);
    return () => m.removeEventListener?.('change', on);
  }, []);
  return reduce;
};

/** Fixed-height "Notebook Roll" synced to `activeSec` (seconds from Lecture's `sec` state). */
export default function SentenceBox({ segments = [], activeSec = 0, onSeek, onOpenReader,
  notes = [], autoFollow = true, onAutoFollowChange, onNoteAtSentence, playing = false }) {
  const reduceMotion = useReducedMotion();
  const sorted = useMemo(() => (segments || [])
    .filter(s => s && Number.isFinite(+s.start_ms) && Number.isFinite(+s.end_ms) && String(s.text || '').trim())
    .slice().sort((a, b) => a.start_ms - b.start_ms), [segments]);

  const activeIdx = useMemo(() => {
    const ms = (Number.isFinite(+activeSec) ? +activeSec : 0) * 1000;
    let idx = -1;
    for (let i = 0; i < sorted.length; i++) {
      const s = sorted[i];
      if (ms >= s.start_ms && ms <= s.end_ms + 400) idx = i;
      else if (s.start_ms > ms + 400) break;
    }
    return idx;
  }, [sorted, activeSec]);

  const ms = (Number.isFinite(+activeSec) ? +activeSec : 0) * 1000;

  const [freezeIdx, setFreezeIdx] = useState(null);
  const [view, setView] = useState(null); // { from, to, animating }
  const shownRef = useRef(-1);
  const forceSnapRef = useRef(false);
  const forceFreezeRef = useRef(null);
  const sheetRef = useRef(null);
  const dragRef = useRef(null);

  const focusIdx = autoFollow ? activeIdx : (freezeIdx != null && sorted[freezeIdx] ? freezeIdx : activeIdx);
  const anchorIdx = autoFollow ? activeIdx : (focusIdx != null && sorted[focusIdx] ? focusIdx : activeIdx);

  /* Prev/next follow the displayed sentence when auto-follow is OFF, not the audio position. */
  const navIdx = autoFollow ? activeIdx : anchorIdx;
  const navMs = !autoFollow && navIdx >= 0 && sorted[navIdx] ? sorted[navIdx].start_ms : ms;
  const prevIdx = navIdx > 0
    ? navIdx - 1
    : navIdx === -1 ? sorted.reduce((acc, s, i) => s.start_ms < navMs ? i : acc, -1) : -1;
  const nextIdx = navIdx >= 0
    ? (navIdx + 1 < sorted.length ? navIdx + 1 : -1)
    : sorted.findIndex(s => s.start_ms > navMs);

  useEffect(() => {
    if (autoFollow) { setFreezeIdx(null); forceSnapRef.current = true; }
    else setFreezeIdx(forceFreezeRef.current ?? (shownRef.current >= 0 ? shownRef.current : activeIdx));
    forceFreezeRef.current = null;
  }, [autoFollow]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const current = shownRef.current;
    const target = focusIdx;
    if (target < 0) {
      shownRef.current = -1;
      setView(null);
      return;
    }
    if (current === target) return;
    const snap = forceSnapRef.current || current < 0 || Math.abs(target - current) > 3 || reduceMotion;
    forceSnapRef.current = false;
    shownRef.current = target;
    setView(snap ? { from: target, to: target, animating: false } : { from: current, to: target, animating: true });
  }, [focusIdx, reduceMotion]);

  const first = view?.animating ? Math.min(view.from, view.to) : (view?.to ?? 0);
  const frames = useMemo(() => {
    if (!view) return [];
    if (!view.animating || view.from === view.to) return [view.to];
    const out = [];
    for (let i = Math.min(view.from, view.to); i <= Math.max(view.from, view.to); i++) out.push(i);
    return out;
  }, [view]);

  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet || !view) return;
    const yFor = idx => `translateY(calc(${-1 * (idx - first)} * var(--lec-roll-frame)))`;
    if (!view.animating) {
      sheet.style.transition = 'none';
      sheet.style.transform = yFor(view.to);
      return;
    }
    let done = false;
    let raf = 0;
    let timer = 0;
    sheet.style.transition = 'none';
    sheet.style.transform = yFor(view.from);
    void sheet.offsetHeight;
    const finish = () => {
      if (done) return;
      done = true;
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      sheet.removeEventListener('transitionend', finish);
      setView({ from: view.to, to: view.to, animating: false });
    };
    raf = requestAnimationFrame(() => {
      if (done) return;
      sheet.style.transition = 'transform 250ms var(--ease-standard)';
      sheet.style.transform = yFor(view.to);
      timer = setTimeout(finish, 340);
    });
    sheet.addEventListener('transitionend', finish);
    return () => {
      done = true;
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      sheet.removeEventListener('transitionend', finish);
    };
  }, [view, first]);

  const jump = idx => {
    if (idx < 0 || !sorted[idx]) return;
    /* Prev/next explicitly navigates the roll too, even when auto-follow is OFF. */
    if (!autoFollow) setFreezeIdx(idx);
    onSeek?.(sorted[idx].start_ms / 1000);
  };

  /** Manual swipe/drag browses the roll without seeking audio and turns auto-follow OFF. */
  const onPointerDown = e => {
    if (e.target.closest?.('.lec-roll-active')) {
      const box = e.target.closest('.lec-roll-active');
      if (box.scrollHeight > box.clientHeight + 1) return; // preserve inner scroll valve
    }
    dragRef.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = e => {
    const start = dragRef.current;
    dragRef.current = null;
    if (!start || anchorIdx == null || !sorted[anchorIdx]) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    let delta = 0;
    if (Math.abs(dy) >= 36 && Math.abs(dy) > Math.abs(dx)) delta = dy < 0 ? 1 : -1;
    else if (Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy)) delta = dx < 0 ? 1 : -1; // RTL horizontal
    if (!delta) return;
    const target = Math.min(sorted.length - 1, Math.max(0, anchorIdx + delta));
    if (target === anchorIdx) return;
    forceFreezeRef.current = target;
    onAutoFollowChange?.(false);
    setFreezeIdx(target);
  };

  const anchor = anchorIdx != null && sorted[anchorIdx] ? sorted[anchorIdx] : null;
  const progress = (anchor && (autoFollow || anchorIdx === activeIdx))
    ? Math.min(1, Math.max(0, (ms - anchor.start_ms) / Math.max(1, anchor.end_ms - anchor.start_ms)))
    : 0;
  const hasNote = anchor && (notes || []).some(n => n &&
    Number(n.start_sec) * 1000 <= anchor.end_ms &&
    (n.end_sec == null ? Infinity : Number(n.end_sec) * 1000) >= anchor.start_ms);
  const followLabel = autoFollow ? 'إيقاف المتابعة التلقائية' : 'تشغيل المتابعة التلقائية';

  return (
    <section className="lec-sentence" data-playing={playing ? 'true' : 'false'} aria-label="رول الدفتر">
      <style>{SENTENCE_CSS}</style>
      <div className="lec-sentence-head">
        <span className="lec-sentence-label"><BookOpen size={16} aria-hidden="true" /> الجملة المتزامنة</span>
        <button type="button" className="lec-follow-btn" aria-pressed={autoFollow}
          aria-label={followLabel} title={followLabel}
          onClick={() => onAutoFollowChange?.(!autoFollow)}>
          {autoFollow ? <Link2 size={18} aria-hidden="true" /> : <Unlink size={18} aria-hidden="true" />}
        </button>
      </div>

      <div className="lec-roll">
        <div className="lec-roll-margin">
          {anchor && <span className="lec-roll-counter" aria-label="ترقيم الجملة">
            الجملة <span className="num">{toHindiDigits(anchorIdx + 1)}</span> من <span className="num">{toHindiDigits(sorted.length)}</span>
          </span>}
          {hasNote && <span className="lec-roll-note-dot" title="توجد ملاحظة على هذه الجملة"
            aria-label="توجد ملاحظة على هذه الجملة" />}
          {anchor && <button type="button" className="lec-roll-mark" title="علامة على هذه الجملة"
            aria-label="علامة على هذه الجملة"
            onClick={() => onNoteAtSentence?.({ start_sec: anchor.start_ms / 1000, end_sec: anchor.end_ms / 1000 })}>
            <BookmarkPlus size={18} aria-hidden="true" />
          </button>}
        </div>

        <div className="lec-roll-view" onPointerDown={onPointerDown} onPointerUp={onPointerUp}
          onPointerCancel={() => { dragRef.current = null; }}>
          {!sorted.length ? (
            <div className="lec-roll-empty" aria-live="polite">
              لا يوجد نص متزامن لهذه المادة بعد · ستظهر الجملة هنا فور تفريغها.
            </div>
          ) : (
            <div className="lec-sentence-sheet" ref={sheetRef}>
              {frames.map(i => {
                const s = sorted[i];
                if (!s) return null;
                const isAnchor = i === anchorIdx;
                return (
                  <div className="lec-roll-block" key={i}>
                    <div className="lec-roll-peek top" aria-hidden="true">{sorted[i - 1]?.text || ''}</div>
                    <div className="lec-roll-active">
                      <button type="button" className="lec-roll-text" onClick={onOpenReader}
                        aria-live={isAnchor ? 'polite' : undefined} title="فتح المتن الكامل">{s.text}</button>
                      {isAnchor && <div className="lec-roll-progress" aria-hidden="true">
                        <div className="lec-roll-progress-fill" style={{ '--lec-progress': progress }} />
                      </div>}
                    </div>
                    <div className="lec-roll-peek bottom" aria-hidden="true">{sorted[i + 1]?.text || ''}</div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="lec-sentence-foot">
        <span className="lec-sentence-time num">
          {anchor ? `${hms(anchor.start_ms / 1000)} – ${hms(anchor.end_ms / 1000)}` : ''}
        </span>
        <div className="lec-sentence-nav" role="group" aria-label="التنقل بين الجمل">
          <button type="button" className="icon-btn" onClick={() => jump(prevIdx)}
            disabled={prevIdx < 0} title="الجملة السابقة" aria-label="الجملة السابقة">
            <ChevronRight size={18} aria-hidden="true" />
          </button>
          <button type="button" className="icon-btn" onClick={() => jump(nextIdx)}
            disabled={nextIdx < 0} title="الجملة التالية" aria-label="الجملة التالية">
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
}
