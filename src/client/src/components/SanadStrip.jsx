import React from 'react';
import { Check } from 'lucide-react';
import { shortTime } from '../utils';

/** Signature component: progress + note markers + silence-free timeline + word-match seal. */
export default function SanadStrip({ duration = 0, position = 0, notes = [], activeNote = null,
  onSeek, onNoteClick, seal = true, compact = false }) {
  const pct = duration > 0 ? Math.min(100, Math.max(0, position / duration * 100)) : 0;
  const click = (e) => {
    if (!onSeek || !duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    onSeek(ratio * duration);
  };
  return (
    <div className="row" style={{ gap: 12, width: '100%' }}>
      <div className="sanad" onClick={click} role="slider" aria-label="شريط السند" aria-valuenow={Math.round(position)}
        aria-valuemin={0} aria-valuemax={Math.round(duration)} tabIndex={onSeek ? 0 : -1}
        onKeyDown={e => { if (onSeek && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) onSeek(position + (e.key === 'ArrowRight' ? 10 : -10)); }}>
        {activeNote && duration > 0 && (
          <div style={{ position: 'absolute', insetInlineStart: `${activeNote.start_sec / duration * 100}%`,
            width: `${Math.max(1, (activeNote.end_sec - activeNote.start_sec) / duration * 100)}%`,
            top: 0, bottom: 0, background: 'color-mix(in oklch, var(--brass) 28%, transparent)', borderRadius: 999 }} />
        )}
        <div className="sanad-fill" style={{ width: `${pct}%` }} />
        {notes.map(n => duration > 0 && (
          <button key={n.id} type="button" className={`sanad-note ${activeNote?.id === n.id ? 'active' : ''}`}
            style={{ insetInlineStart: `${Math.min(100, Math.max(0, n.start_sec / duration * 100))}%` }}
            title={`${n.title || 'ملاحظة'} · ${shortTime(n.start_sec)}`}
            aria-label={`ملاحظة عند ${shortTime(n.start_sec)}`}
            onClick={e => { e.stopPropagation(); onNoteClick?.(n); }} />
        ))}
      </div>
      {!compact && (
        <span className="num small muted" style={{ whiteSpace: 'nowrap', direction: 'rtl' }}>
          {shortTime(position)} / {shortTime(duration)}
        </span>
      )}
      {seal && <span className="seal" title="النص منسّق دون تعديل الكلمات"><Check size={14} /> تطابق الكلمات</span>}
    </div>
  );
}
