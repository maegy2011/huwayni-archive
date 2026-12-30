import React from 'react';
import { Check } from 'lucide-react';
import { shortTime } from '../utils';

/** Signature component: progress + note markers + silence-free timeline + word-match seal. */
export default function SanadStrip({ duration = 0, position = 0, notes = [], activeNote = null,
  onSeek, onNoteClick, seal = true, compact = false }) {
  const total = Number.isFinite(+duration) && +duration > 0 ? +duration : 0;
  const pos = Number.isFinite(+position) ? Math.min(total, Math.max(0, +position)) : 0;
  const pct = total > 0 ? pos / total * 100 : 0;
  const clampPct = (sec) => Math.min(100, Math.max(0, (+sec || 0) / total * 100));

  const click = (e) => {
    if (!onSeek || !total) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    onSeek(ratio * total);
  };
  const keyDown = (e) => {
    if (!onSeek || !total) return;
    const step = 10;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); onSeek(Math.min(total, pos + step)); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); onSeek(Math.max(0, pos - step)); }
    else if (e.key === 'Home') { e.preventDefault(); e.stopPropagation(); onSeek(0); }
    else if (e.key === 'End') { e.preventDefault(); e.stopPropagation(); onSeek(total); }
  };

  return (
    <div className="row" style={{ gap: 12, width: '100%' }}>
      <div className="sanad" onClick={click} role="slider" aria-label="شريط السند"
        aria-valuenow={Math.round(pos)} aria-valuemin={0} aria-valuemax={Math.round(total)}
        aria-valuetext={`${shortTime(pos)} من ${shortTime(total)}`}
        aria-disabled={!onSeek || !total}
        tabIndex={onSeek && total ? 0 : -1} onKeyDown={keyDown}>
        {activeNote && total > 0 && (
          <div aria-hidden="true" style={{ position: 'absolute', insetInlineStart: `${clampPct(activeNote.start_sec)}%`,
            width: `${Math.max(1, Math.min(100, clampPct(activeNote.end_sec) - clampPct(activeNote.start_sec)))}%`,
            top: 0, bottom: 0, background: 'color-mix(in oklch, var(--brass) 28%, transparent)', borderRadius: 999,
            pointerEvents: 'none' }} />
        )}
        <div className="sanad-fill" style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
        {total > 0 && (notes || []).filter(n => n && n.id != null).map(n => (
          <button key={n.id} type="button" className={`sanad-note ${activeNote?.id === n.id ? 'active' : ''}`}
            style={{ insetInlineStart: `${clampPct(n.start_sec)}%` }}
            title={`${n.title || 'ملاحظة'} · ${shortTime(n.start_sec)}`}
            aria-label={`ملاحظة عند ${shortTime(n.start_sec)}`}
            onClick={e => { e.stopPropagation(); onNoteClick?.(n); }}
            onKeyDown={e => e.stopPropagation()} />
        ))}
      </div>
      {!compact && (
        <span className="num small muted" style={{ whiteSpace: 'nowrap', direction: 'rtl' }}>
          {shortTime(pos)} / {shortTime(total)}
        </span>
      )}
      {seal && <span className="seal" title="النص منسّق دون تعديل الكلمات"><Check size={14} aria-hidden="true" /> تطابق الكلمات</span>}
    </div>
  );
}
