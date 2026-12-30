import React from 'react';
import { Play, FileAudio, FileText, Video, Trash2 } from 'lucide-react';
import SanadStrip from './SanadStrip';
import CoverImage from './CoverImage';
import { hms } from '../utils';

export default function LectureCard({ lecture, onOpen, onDelete }) {
  const state = lecture.media_state;
  const StateIcon = state === 'full' ? Video : state === 'audio_only' ? FileAudio : FileText;
  return (
    <article className="card lecture-card" onClick={() => onOpen?.(lecture.id)} tabIndex={0} role="button"
      aria-label={`فتح ${lecture.title}`}
      onKeyDown={e => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen?.(lecture.id); }
      }}>
      <div className="cover-frame"><CoverImage src={lecture.cover_url} alt="" /></div>
      <div className="row between">
        <span className="meta-line">
          <StateIcon size={14} aria-hidden="true" />
          {lecture.category || 'مادة'} · <span className="num">{hms(lecture.duration_sec)}</span>
        </span>
        <div className="row" style={{ gap: 2, flex: '0 0 auto' }}>
          <span className="icon-btn" style={{ minWidth: 32, minHeight: 32 }} aria-hidden="true"><Play size={16} /></span>
          {onDelete && <button type="button" className="icon-btn" style={{ minWidth: 32, minHeight: 32, color: 'var(--destructive)' }}
            title="حذف المادة وملفاتها" aria-label={`حذف ${lecture.title}`}
            onClick={e => { e.stopPropagation(); onDelete(lecture); }}
            onKeyDown={e => e.stopPropagation()}
            onPointerDown={e => e.stopPropagation()}><Trash2 size={15} aria-hidden="true" /></button>}
        </div>
      </div>
      <div>
        <h3>{lecture.title}</h3>
        {lecture.description && <p className="desc mt-2">{lecture.description}</p>}
      </div>
      <div style={{ marginBlockStart: 'auto' }}>
        <SanadStrip duration={lecture.duration_sec} position={lecture.last_position_sec}
          notes={lecture.notes_preview || []} compact seal />
        <div className="tags-strip mt-2">
          {(lecture.tags || []).map(t => <span key={t} className="chip" style={{ minHeight: 24, fontSize: '0.75rem' }}>#{t}</span>)}
          {lecture.last_position_sec > 5 && <span>أكمل من <span className="num">{hms(lecture.last_position_sec)}</span></span>}
        </div>
      </div>
    </article>
  );
}
