import React from 'react';
import { Play, Pencil, Trash2, Sparkles } from 'lucide-react';
import { shortTime } from '../utils';

/**
 * Shared note card (used on NotesScreen and Lecture screen).
 * Optional `meta` renders a source rail above the card body so the lecture link
 * and review-session toggle belong to the same visual unit.
 */
export default function NoteCard({ note, active = false, busy = false, meta = null, onPlay, onEdit, onDelete, onSuggest }) {
  const tagChip = {
    minHeight: 'var(--space-6)',
    paddingInline: 'var(--space-2)',
    fontSize: 'var(--text-sm)',
  };
  return (
    <div className={`note-card ${active ? 'active' : ''}`} style={{
      gap: 'var(--space-3)',
      padding: 'var(--space-4)',
      borderRadius: 'var(--radius-card)',
      ...(active ? { borderInlineStart: 'var(--space-1) solid var(--brass)' } : {}),
    }}>
      {meta && (
        <div className="row between wrap" style={{
          gap: 'var(--space-2)',
          paddingBlockEnd: 'var(--space-3)',
          borderBlockEnd: '1px solid var(--sand-line-subtle)',
        }}>{meta}</div>
      )}
      <div className="row between wrap" style={{ gap: 'var(--space-2)' }}>
        <span className="num" style={{
          display: 'inline-flex', alignItems: 'center',
          minHeight: 'var(--space-6)', paddingInline: 'var(--space-2)',
          border: '1px solid color-mix(in oklch, var(--brass) 38%, transparent)',
          borderRadius: 'var(--radius-pill)',
          background: 'color-mix(in oklch, var(--brass) 12%, transparent)',
          color: 'var(--ink-1)', fontSize: 'var(--text-sm)',
        }}>{shortTime(note.start_sec)} – {shortTime(note.end_sec)}</span>
        <div className="row wrap nc-actions" style={{ gap: 'var(--space-1)' }}>
          <button className="icon-btn" title="تشغيل من بداية الملاحظة" aria-label="تشغيل من بداية الملاحظة"
            style={{ background: 'var(--olive)', color: 'var(--on-olive)', borderRadius: 'var(--radius-pill)' }}
            onClick={() => onPlay?.(note)}><Play size={16} aria-hidden="true" /></button>
          <button className="icon-btn" title="اقتراح عنوان ووصف ووسوم بالـ AI" aria-label="اقتراح عنوان ووصف ووسوم بالـ AI"
            disabled={busy} onClick={() => onSuggest?.(note)}><Sparkles size={16} aria-hidden="true" /></button>
          <button className="icon-btn" title="تعديل" aria-label="تعديل الملاحظة"
            onClick={() => onEdit?.(note)}><Pencil size={16} aria-hidden="true" /></button>
          <button className="icon-btn danger" title="حذف" aria-label="حذف الملاحظة"
            onClick={() => onDelete?.(note)}><Trash2 size={16} aria-hidden="true" /></button>
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
        <strong style={{ fontSize: 'var(--text-md)', fontWeight: 600, lineHeight: 1.4 }}>
          {note.title || 'ملاحظة بلا عنوان'}
        </strong>
        {note.description && (
          <p className="small" style={{ color: 'var(--ink-2)', lineHeight: 'var(--leading-reading)' }}>
            {note.description}
          </p>
        )}
      </div>
      <div className="tags-strip" style={{ paddingBlockStart: 'var(--space-1)' }}>
        {note.category && <span className="chip" style={{
          ...tagChip, color: 'var(--olive)',
          borderColor: 'color-mix(in oklch, var(--olive) 32%, transparent)',
          background: 'color-mix(in oklch, var(--olive) 10%, transparent)',
        }}>{note.category}</span>}
        {(note.tags || []).map(t => <span key={t} className="chip" style={tagChip}>#{t}</span>)}
        {note.origin === 'ai' && <span className="small" style={{ color: 'var(--ink-2)' }}>اقتراح AI</span>}
      </div>
    </div>
  );
}
