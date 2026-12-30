import React from 'react';
import { Play, Pencil, Trash2, Sparkles } from 'lucide-react';
import { shortTime } from '../utils';

export default function NoteCard({ note, active = false, busy = false, onPlay, onEdit, onDelete, onSuggest }) {
  return (
    <div className={`note-card ${active ? 'active' : ''}`}>
      <div className="row between">
        <span className="num small" style={{ color: 'var(--brass)' }}>{shortTime(note.start_sec)} – {shortTime(note.end_sec)}</span>
        <div className="row" style={{ gap: 2 }}>
          <button className="icon-btn" title="تشغيل من بداية الملاحظة" aria-label="تشغيل من بداية الملاحظة"
            onClick={() => onPlay?.(note)}><Play size={14} /></button>
          <button className="icon-btn" title="اقتراح عنوان ووصف ووسوم بالـ AI" aria-label="اقتراح عنوان ووصف ووسوم بالـ AI"
            disabled={busy} onClick={() => onSuggest?.(note)}><Sparkles size={14} /></button>
          <button className="icon-btn" title="تعديل" aria-label="تعديل الملاحظة"
            onClick={() => onEdit?.(note)}><Pencil size={14} /></button>
          <button className="icon-btn danger" title="حذف" aria-label="حذف الملاحظة"
            onClick={() => onDelete?.(note)}><Trash2 size={14} /></button>
        </div>
      </div>
      <strong>{note.title || 'ملاحظة بلا عنوان'}</strong>
      {note.description && <p className="small muted">{note.description}</p>}
      <div className="tags-strip">
        {note.category && <span className="chip" style={{ minHeight: 22, fontSize: '0.75rem' }}>{note.category}</span>}
        {(note.tags || []).map(t => <span key={t} className="chip" style={{ minHeight: 22, fontSize: '0.75rem' }}>#{t}</span>)}
        {note.origin === 'ai' && <span className="small muted">اقتراح AI</span>}
      </div>
    </div>
  );
}
