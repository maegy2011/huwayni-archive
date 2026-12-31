import React, { useMemo } from 'react';
import { BookOpen, ChevronLeft, ChevronRight } from 'lucide-react';
import { hms, toHindiDigits } from '../utils';

/** Scoped layout rules: tokens only, no theme.css edits. Unlayered so they extend @layer components. */
const SENTENCE_CSS = `
.lec-sentence{--lec-touch:calc(var(--space-10) + var(--space-1));display:flex;flex-direction:column;gap:var(--space-2);
  width:100%;max-width:var(--measure);margin-inline:auto;padding:var(--space-3) var(--space-4);
  background:color-mix(in oklch,var(--brass) 10%,var(--paper-0));
  border:1px solid color-mix(in oklch,var(--brass) 36%,var(--sand-line));
  border-inline-start:var(--space-1) solid var(--brass);border-radius:var(--radius-card);min-width:0}
.lec-sentence-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--space-2);min-width:0}
.lec-sentence-label{display:inline-flex;align-items:center;gap:var(--space-2);font-size:var(--text-sm);font-weight:600;
  color:var(--ink-1);min-width:0}
.lec-sentence-label svg{color:var(--brass);flex:0 0 auto}
.lec-sentence-count{font-size:var(--text-sm);color:var(--ink-2)}
.lec-sentence-body{display:block;width:100%;min-height:var(--lec-touch);padding:var(--space-2) var(--space-1);
  border-radius:var(--radius-control);text-align:start;color:var(--ink-1);
  font-family:var(--font-read);font-size:var(--reader-size);line-height:var(--leading-reading);
  overflow-wrap:anywhere;transition:background var(--dur-fast) var(--ease-standard)}
.lec-sentence-body:hover{background:color-mix(in oklch,var(--brass) 12%,transparent)}
.lec-sentence-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--space-2);min-width:0}
.lec-sentence-time{display:inline-flex;align-items:center;gap:var(--space-2);font-size:var(--text-sm);
  color:var(--ink-2);white-space:nowrap}
.lec-sentence-nav{display:inline-flex;align-items:center;gap:var(--space-2);margin-inline-start:auto}
.lec-sentence-nav .icon-btn{min-width:var(--lec-touch);min-height:var(--lec-touch);
  background:var(--paper-1);border:1px solid color-mix(in oklch,var(--brass) 34%,var(--sand-line));color:var(--ink-1)}
.lec-sentence-nav .icon-btn:hover:not(:disabled){background:var(--paper-2);border-color:var(--brass);color:var(--ink-1)}
.lec-sentence-hint{padding-block:var(--space-2);font-size:var(--text-md);line-height:var(--leading-reading);color:var(--ink-2)}
@media(max-width:480px){
  .lec-sentence{padding:var(--space-3);gap:var(--space-1)}
  .lec-sentence-body{font-size:var(--reader-size)}
  .lec-sentence-nav .icon-btn{flex:0 0 auto}
}
@media(max-height:480px){
  .lec-sentence{padding:var(--space-2) var(--space-3);gap:var(--space-1)}
  .lec-sentence-body{min-height:0;padding-block:var(--space-1)}
}
`;

/** Prominent current-sentence display aligned to `activeSec` (seconds from Lecture's `sec` state). */
export default function SentenceBox({ segments = [], activeSec = 0, onSeek, onOpenReader }) {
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
  const prevIdx = activeIdx > 0
    ? activeIdx - 1
    : activeIdx === -1 ? sorted.reduce((acc, s, i) => s.start_ms < ms ? i : acc, -1) : -1;
  const nextIdx = activeIdx >= 0
    ? (activeIdx + 1 < sorted.length ? activeIdx + 1 : -1)
    : sorted.findIndex(s => s.start_ms > ms);
  const active = activeIdx >= 0 ? sorted[activeIdx] : null;

  const jump = (idx) => {
    if (idx < 0 || !sorted[idx]) return;
    onSeek?.(sorted[idx].start_ms / 1000);
  };

  return (
    <section className="lec-sentence" aria-label="الجملة المتزامنة">
      <style>{SENTENCE_CSS}</style>
      <div className="lec-sentence-head">
        <span className="lec-sentence-label"><BookOpen size={16} aria-hidden="true" /> الجملة المتزامنة</span>
        {sorted.length > 0 && <span className="lec-sentence-count">
          {active
            ? <>الجملة <span className="num">{toHindiDigits(activeIdx + 1)}</span> من <span className="num">{toHindiDigits(sorted.length)}</span></>
            : <><span className="num">{toHindiDigits(sorted.length)}</span> جملة</>}
        </span>}
      </div>

      {active ? (
        <>
          <button type="button" className="lec-sentence-body" onClick={onOpenReader}
            aria-live="polite" title="فتح المتن الكامل">
            {active.text}
          </button>
          <div className="lec-sentence-foot">
            <span className="lec-sentence-time num">
              {hms(active.start_ms / 1000)} – {hms(active.end_ms / 1000)}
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
        </>
      ) : (
        <div className="lec-sentence-foot">
          <p className="lec-sentence-hint" aria-live="polite">{sorted.length
            ? 'لا جملة نشطة عند هذا التوقيت · شغّل المادة أو تنقّل بالسند لعرض الجملة.'
            : 'لا يوجد نص متزامن لهذه المادة بعد · ستظهر الجملة هنا فور تفريغها.'}</p>
          {sorted.length > 0 && <div className="lec-sentence-nav" role="group" aria-label="التنقل بين الجمل">
            <button type="button" className="icon-btn" onClick={() => jump(prevIdx)}
              disabled={prevIdx < 0} title="الجملة السابقة" aria-label="الجملة السابقة">
              <ChevronRight size={18} aria-hidden="true" />
            </button>
            <button type="button" className="icon-btn" onClick={() => jump(nextIdx)}
              disabled={nextIdx < 0} title="الجملة التالية" aria-label="الجملة التالية">
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
          </div>}
        </div>
      )}
    </section>
  );
}
