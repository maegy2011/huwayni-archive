import React from 'react';
import { Play, FileAudio, FileText, Video, Trash2 } from 'lucide-react';
import SanadStrip from './SanadStrip';
import { hms } from '../utils';

export default function LectureCard({ lecture, onOpen, onDelete }) {
  const state = lecture.media_state;
  return (
    <article className="card lecture-card" onClick={() => onOpen(lecture.id)} tabIndex={0} role="button"
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(lecture.id); } }}>
      <div className="cover-frame">
        {lecture.cover_url
          ? <img src={lecture.cover_url} alt="" loading="lazy" />
          : <div className="cover-placeholder"><span>أ</span></div>}
      </div>
      <div className="row between">
        <span className="meta-line">
          {state === 'full' ? <Video size={14} /> : state === 'audio_only' ? <FileAudio size={14} /> : <FileText size={14} />}
          {lecture.category || 'مادة'} · <span className="num">{hms(lecture.duration_sec)}</span>
        </span>
        <div className="row" style={{ gap: 2 }}>
          <span className="icon-btn" style={{ minWidth: 32, minHeight: 32 }} aria-label="فتح المادة"><Play size={16} /></span>
          {onDelete && <button className="icon-btn" style={{ minWidth: 32, minHeight: 32, color: 'var(--destructive)' }}
            title="حذف المادة وملفاتها" aria-label={`حذف ${lecture.title}`}
            onClick={e => { e.stopPropagation(); onDelete(lecture); }}
            onKeyDown={e => e.stopPropagation()}><Trash2 size={15} /></button>}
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
