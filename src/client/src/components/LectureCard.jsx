import React from 'react';
import { Play, FileAudio, FileText, Video, Trash2 } from 'lucide-react';
import SanadStrip from './SanadStrip';
import CoverImage from './CoverImage';
import { hms, toHindiDigits } from '../utils';
import { TRANSCRIPT_LABELS, formatJobMessage } from '../jobStatus';

/** Card styling lives in Library.jsx's single scoped <style> block (this card is Library-only). */
export default function LectureCard({ lecture, onOpen, onDelete }) {
  const state = lecture.media_state;
  const StateIcon = state === 'full' ? Video : state === 'audio_only' ? FileAudio : FileText;
  const notes = (lecture.notes_preview || []).filter(n => n && n.id != null);
  const ts = lecture.transcript_status;
  const isActive = ts === 'queued' || ts === 'transcribing' || ts === 'paused';
  const pct = lecture.job ? Math.round((lecture.job.progress || 0) * 100) : 0;
  return (
    <article className="card lecture-card lc-card" onClick={() => onOpen?.(lecture.id)} tabIndex={0} role="button"
      aria-label={`فتح ${lecture.title}`}
      onKeyDown={e => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen?.(lecture.id); }
      }}>
      <div className="cover-frame lc-cover"><CoverImage src={lecture.cover_url} alt="" /></div>
      <div className="lc-body">
        <div className="lc-top">
          <span className="lc-meta">
            <StateIcon size={14} className="lc-state-icon" aria-hidden="true" />
            <span className="lc-cat">{lecture.category || 'مادة'}</span>
            <span aria-hidden="true">·</span>
            <span className="num">{hms(lecture.duration_sec)}</span>
          </span>
          <div className="lc-actions">
            <span className="lc-play" aria-hidden="true"><Play size={16} /></span>
            {onDelete && <button type="button" className="icon-btn lc-del"
              title="حذف المادة وملفاتها" aria-label={`حذف ${lecture.title}`}
              onClick={e => { e.stopPropagation(); onDelete(lecture); }}
              onKeyDown={e => e.stopPropagation()}
              onPointerDown={e => e.stopPropagation()}><Trash2 size={15} aria-hidden="true" /></button>}
          </div>
        </div>
        <div className="lc-text">
          <h3 className="lc-title">{lecture.title}</h3>
          {lecture.description && <p className="desc lc-desc">{lecture.description}</p>}
        </div>
        <div className="lc-foot">
          {ts && ts !== 'ready' && <div className="lc-transcript">
            <div className="row wrap between" style={{ gap: 'var(--space-2)' }}>
              <span className={`lc-status-chip ${isActive ? 'active' : ts === 'error' || ts === 'cancelled' ? 'error' : ''}`}>
                {TRANSCRIPT_LABELS[ts] || ts}
              </span>
              {isActive && <span className="num small">{toHindiDigits(pct)}٪</span>}
            </div>
            {isActive && <div className="lc-bar"><div className="lc-bar-fill" style={{ width: `${pct}%` }} /></div>}
            {lecture.job && <span className="small muted">{formatJobMessage(lecture.job)}</span>}
          </div>}
          {notes.length > 0 && (
            <div>
              <span className="lc-notes-count"><span className="lc-note-dot" aria-hidden="true" /><span className="num">{notes.length}</span> ملاحظة على السند</span>
            </div>
          )}
          <div className="lc-sanad m-well">
            <SanadStrip duration={lecture.duration_sec} position={lecture.last_position_sec}
              notes={notes} compact seal />
          </div>
          <div className="tags-strip lc-tags mt-2">
            {lecture.last_position_sec > 5 && (
              <span className="lc-resume">أكمل من <span className="num">{hms(lecture.last_position_sec)}</span></span>
            )}
            {(lecture.tags || []).map(t => <span key={t} className="chip">#{t}</span>)}
          </div>
        </div>
      </div>
    </article>
  );
}
