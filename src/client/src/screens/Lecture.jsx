import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, BookOpen, Check, ChevronDown, ChevronUp, Download, GitCompare, Image as ImageIcon,
  ListChecks, RefreshCw, SlidersHorizontal, Trash2, Video, Volume2 } from 'lucide-react';
import { get, del, post } from '../api';
import PlayerDeck from '../components/PlayerDeck';
import BlockEditor, { SyncView } from '../components/BlockEditor';
import NoteCard from '../components/NoteCard';
import NoteEditorSheet from '../components/NoteEditorSheet';
import ConfirmDialog from '../components/ConfirmDialog';
import CoverImage from '../components/CoverImage';
import { DiffSheet, SyncReviewSheet, RetranscribeSheet, ExportSheet, CoverSheet } from '../components/Sheets';
import { TRANSCRIPT_LABELS, formatJobMessage } from '../jobStatus';
import { toHindiDigits } from '../utils';

/** Scoped layout rules: tokens only, no theme.css edits. Unlayered so they extend @layer components. */
const LECTURE_CSS = `
.lec-screen{--lec-touch:calc(var(--space-10) + var(--space-1));--lec-max:calc(var(--measure) * 2);
  display:flex;flex-direction:column;gap:var(--space-5);max-width:100%;min-width:0}
.lec-kicker{display:inline-flex;align-items:center;gap:var(--space-2);font-size:var(--text-sm);font-weight:500;color:var(--ink-2)}
.lec-kicker::before{content:'';width:var(--space-4);height:1px;background:var(--brass);flex:0 0 auto}
.lec-topbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--space-3);min-width:0;max-width:100%}
.lec-top-actions{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2);min-width:0}
.lec-topbar .btn{min-height:var(--lec-touch)}
.lec-top-actions .btn{flex:0 1 auto}
.lec-hero{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2.4fr);gap:var(--space-5);align-items:start;
  width:100%;max-width:var(--lec-max);margin-inline:auto;padding:var(--space-4);min-width:0;
  background:var(--paper-1);border:1px solid var(--sand-line);border-radius:var(--radius-card)}
.lec-hero-cover.cover-frame{width:100%;height:auto;aspect-ratio:16/9;border-color:var(--sand-line);
  box-shadow:inset 0 0 0 1px color-mix(in oklch,var(--brass) 22%,transparent)}
.lec-cover-tag{position:absolute;inset-block-end:var(--space-2);inset-inline-end:var(--space-2);
  display:inline-flex;align-items:center;gap:var(--space-1);min-height:var(--space-6);padding-inline:var(--space-2);
  border:1px solid var(--sand-line-strong);border-radius:var(--radius-pill);background:var(--paper-0);
  color:var(--ink-1);font-size:var(--text-sm);white-space:nowrap}
.lec-hero-body{display:flex;flex-direction:column;align-items:flex-start;gap:var(--space-3);min-width:0;max-width:100%}
.lec-title{font-size:var(--text-2xl);font-weight:600;line-height:1.4;color:var(--ink-1);
  max-width:var(--measure);overflow-wrap:anywhere}
.lec-cover-btn{min-height:var(--lec-touch);color:var(--ink-1)}
.lec-sub{font-size:var(--text-base);color:var(--ink-2);line-height:var(--leading-reading);max-width:var(--measure)}
.lec-meta{color:var(--ink-2);gap:var(--space-2) var(--space-3);max-width:var(--measure)}
.lec-meta-item{display:inline-flex;align-items:center;gap:var(--space-1);min-width:0;overflow-wrap:anywhere}
.lec-seal.seal{display:inline-flex;align-items:center;gap:var(--space-1);padding:var(--space-1) var(--space-3);
  border:1px solid color-mix(in oklch,var(--seal) 35%,transparent);border-radius:var(--radius-pill);
  background:color-mix(in oklch,var(--seal) 10%,transparent);color:var(--seal);
  font-size:var(--text-sm);font-weight:500;max-width:100%;overflow-wrap:anywhere}
.lec-job-banner{display:flex;flex-direction:column;gap:var(--space-2);width:100%;max-width:var(--lec-max);
  margin-inline:auto;padding:var(--space-3) var(--space-4);background:var(--paper-1);
  border:1px solid color-mix(in oklch,var(--olive) 35%,var(--sand-line));border-radius:var(--radius-card)}
.lec-job-banner.error{border-color:color-mix(in oklch,var(--destructive) 38%,var(--sand-line))}
.lec-job-bar{height:var(--space-1);border-radius:var(--radius-pill);background:var(--paper-2);overflow:hidden}
.lec-job-bar-fill{height:100%;background:var(--olive);border-radius:var(--radius-pill)}
.lec-tags.tags-strip{width:100%;padding-block-end:var(--space-1)}
.lec-tags.tags-strip .chip{min-height:var(--space-6);padding-inline:var(--space-2);font-size:var(--text-sm);
  color:var(--ink-2);border-color:var(--sand-line-subtle);background:var(--paper-0)}
.lec-player-slot{width:100%;max-width:var(--lec-max);margin-inline:auto;min-width:0}
.lec-tabs.tabs{display:flex;gap:var(--space-1);width:100%;max-width:100%;padding:var(--space-1);
  background:var(--paper-1);border:1px solid var(--sand-line);border-radius:var(--radius-card);
  overflow-x:auto;overscroll-behavior-inline:contain;-webkit-overflow-scrolling:touch}
.lec-tab.tab{flex:1 0 auto;display:inline-flex;align-items:center;justify-content:center;gap:var(--space-2);
  min-height:var(--lec-touch);padding-inline:var(--space-4);border-radius:var(--radius-control);
  color:var(--ink-2);font-weight:500;white-space:nowrap;
  transition:background var(--dur-fast) var(--ease-standard),color var(--dur-fast)}
.lec-tab:hover{background:var(--paper-2);color:var(--ink-1)}
.lec-tab.active{background:color-mix(in oklch,var(--olive) 18%,transparent);color:var(--olive);font-weight:600}
.lec-tab-count{display:inline-flex;align-items:center;justify-content:center;min-width:var(--space-6);
  min-height:var(--space-5);padding-inline:var(--space-1);border-radius:var(--radius-pill);
  border:1px solid var(--sand-line-subtle);background:var(--paper-0);font-size:var(--text-sm);color:inherit}
.lec-panel{display:flex;flex-direction:column;gap:var(--space-4);min-width:0;max-width:100%}
.lec-mode-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--space-2);
  width:100%;max-width:var(--lec-max);margin-inline:auto;padding:var(--space-2);min-width:0;
  background:var(--paper-1);border:1px solid var(--sand-line-subtle);border-radius:var(--radius-card)}
.lec-mode-btns{display:flex;flex-wrap:wrap;gap:var(--space-2);min-width:0}
.lec-mode-btn{min-height:var(--lec-touch);padding-inline:var(--space-4);color:var(--ink-2);font-weight:500}
.lec-mode-btn:hover{background:var(--paper-2);color:var(--ink-1)}
.lec-mode-btn.active{color:var(--olive);border-color:var(--olive);
  background:color-mix(in oklch,var(--olive) 16%,transparent);font-weight:600}
.lec-hint{color:var(--ink-2);line-height:1.5}
.lec-reader-shell,.lec-editor-panel{display:flex;flex-direction:column;gap:var(--space-3);
  width:100%;max-width:var(--measure);margin-inline:auto;min-width:0}
.lec-reader-shell .card.reader,.lec-editor-panel .card.reader{padding:var(--space-5);
  background:var(--paper-1);border-color:var(--sand-line);color:var(--ink-1);
  font-family:var(--font-read);font-size:var(--reader-size);line-height:var(--leading-reading)}
.lec-reader-shell .card.reader .row.between{margin-block-end:var(--space-2)}
.lec-reader-shell .card.reader .btn,.lec-editor-panel .btn{min-height:var(--lec-touch)}
.lec-reader-shell .card.reader .small{color:var(--ink-2)}
.lec-reader-shell .card.reader p{min-height:var(--lec-touch);border-inline-start:var(--space-1) solid transparent;
  border-radius:var(--radius-control);color:var(--ink-1);
  transition:background var(--dur-fast) var(--ease-standard),border-color var(--dur-fast)}
.lec-reader-shell .card.reader p:hover{background:var(--paper-2)}
.lec-reader-shell .active-sentence{background:color-mix(in oklch,var(--brass) 18%,var(--paper-1));
  border-inline-start:var(--space-1) solid var(--brass);border-radius:var(--radius-control);
  color:var(--ink-1);font-weight:600;
  box-shadow:inset 0 0 0 1px color-mix(in oklch,var(--brass) 30%,transparent)}
.lec-reader-shell .active-sentence .num{color:var(--ink-1)}
.lec-editor-panel .row{gap:var(--space-2);row-gap:var(--space-2)}
.lec-editor-panel .icon-btn{min-width:var(--lec-touch);min-height:var(--lec-touch)}
.lec-editor-panel .reader .ProseMirror{min-height:var(--measure)}
.lec-editor-panel > p.small{border-inline-start:var(--space-1) solid var(--brass);
  padding-inline-start:var(--space-3);color:var(--ink-2);line-height:var(--leading-reading)}
.lec-notes{display:flex;flex-direction:column;gap:var(--space-3);width:100%;max-width:var(--lec-max);margin-inline:auto;min-width:0}
.lec-notes-toggle.accordion-head{display:flex;align-items:center;justify-content:space-between;gap:var(--space-3);
  min-height:var(--lec-touch);padding:var(--space-3) var(--space-4);width:100%;
  background:var(--paper-1);border:1px solid var(--sand-line);border-inline-start:var(--space-1) solid var(--brass);
  border-radius:var(--radius-card);color:var(--ink-1);font-weight:600;
  transition:background var(--dur-fast) var(--ease-standard),border-color var(--dur-fast)}
.lec-notes-toggle:hover{background:var(--paper-2);border-color:var(--sand-line-strong);border-inline-start-color:var(--brass)}
.lec-notes-toggle .chip{min-height:var(--space-6);padding-inline:var(--space-2);color:var(--ink-1);background:var(--paper-0)}
.lec-notes-hint{color:var(--ink-2);line-height:var(--leading-reading)}
.lec-notes-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,var(--measure)),1fr));gap:var(--space-4)}
.lec-state{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--space-3);
  width:100%;max-width:var(--measure);margin-inline:auto;padding:var(--space-10) var(--space-5);text-align:center;
  background:var(--paper-1);border:1px solid var(--sand-line);border-radius:var(--radius-card)}
.lec-state-icon{width:var(--space-12);height:var(--space-12);border-radius:var(--radius-pill);display:grid;place-items:center;
  flex:0 0 auto;color:var(--olive);background:color-mix(in oklch,var(--olive) 12%,transparent);
  border:1px solid color-mix(in oklch,var(--olive) 28%,transparent)}
.lec-state-title{font-size:var(--text-md);font-weight:600;color:var(--ink-1);line-height:1.5;max-width:100%}
.lec-state-sub{font-size:var(--text-sm);color:var(--ink-2);line-height:var(--leading-reading);max-width:var(--measure)}
.lec-review{display:flex;flex-direction:column;gap:var(--space-3);width:100%;max-width:var(--measure);margin-inline:auto}
.lec-review-grid{display:grid;gap:var(--space-3)}
.lec-review-grid .btn{justify-content:flex-start;min-height:var(--lec-touch);padding-inline:var(--space-4);
  font-size:var(--text-md);text-align:right;
  transition:background var(--dur-fast) var(--ease-standard),border-color var(--dur-fast)}
.lec-review-grid .btn:hover{border-color:color-mix(in oklch,var(--olive) 40%,var(--sand-line-strong))}
.lec-review-grid .btn.primary{justify-content:center}
.lec-screen .confirm-dialog{border-color:color-mix(in oklch,var(--destructive) 35%,var(--sand-line))}
.lec-screen .confirm-dialog .sheet-head{border-block-end-color:var(--sand-line-subtle)}
.lec-screen .confirm-dialog .confirm-message{color:var(--ink-1)}
.lec-screen .confirm-dialog .confirm-details{background:var(--paper-0);border-color:var(--sand-line)}
@media(max-width:640px){
  /* Mobile: media + current sentence are the primary above-the-fold stage. */
  .lec-screen{gap:var(--space-3)}
  .lec-topbar{order:0}
  .lec-job-banner{order:1}
  .lec-player-slot{order:2}
  .lec-hero{order:3;grid-template-columns:minmax(0,1fr);gap:var(--space-4)}
  .lec-tabs{order:4}
  .lec-panel,.lec-notes,.lec-review{order:5}
  .lec-top-actions{width:100%}
  .lec-top-actions .btn{flex:1 1 auto}
}
@media(max-width:480px){
  .lec-screen{gap:var(--space-3)}
  .lec-topbar{flex-wrap:nowrap;gap:var(--space-2)}
  .lec-topbar .btn{min-height:var(--lec-touch);padding-inline:var(--space-3)}
  .lec-top-actions{width:auto;flex:1 1 auto;flex-wrap:nowrap;justify-content:flex-end;overflow-x:auto;
    scrollbar-width:none;-ms-overflow-style:none;overscroll-behavior-inline:contain}
  .lec-top-actions::-webkit-scrollbar{display:none}
  .lec-top-actions .btn{flex:0 0 auto}
  .lec-title{font-size:var(--text-xl)}
  .lec-hero{padding:var(--space-3);gap:var(--space-2)}
  .lec-hero-cover.cover-frame{max-height:calc(var(--space-12) * 2)}
  .lec-hint{display:none}
  .lec-mode-bar{padding:var(--space-2);gap:var(--space-2)}
  .lec-mode-btns{width:100%}
  .lec-mode-btn{flex:1 1 auto;padding-inline:var(--space-3)}
  .lec-tabs{gap:0;padding:var(--space-1)}
  .lec-tab{padding-inline:var(--space-2);gap:var(--space-1);font-size:var(--text-sm)}
  .lec-state{padding:var(--space-8) var(--space-4)}
}
@media(max-height:480px){
  .lec-screen{gap:var(--space-2)}
  .lec-hero{padding:var(--space-2)}
  .lec-state{padding:var(--space-5)}
  .lec-topbar{padding-block:var(--space-1)}
}
/* ── «مخطوطة السند»: ruled action bar, listening folio, manuscript panels ── */
@media(max-width:1023.98px){
  .lec-screen{gap:var(--space-4)}
  .lec-topbar{padding:var(--space-2)}
  .lec-topbar .btn{background:var(--paper-0);border-color:var(--sand-line-strong)}
  .lec-job-banner{background:var(--paper-0);border-color:var(--m-brass-line);
    box-shadow:var(--m-well-shadow)}
  .lec-hero{border-block-start-color:var(--m-brass-line);box-shadow:var(--m-folio-shadow)}
  .lec-title{font-weight:700;line-height:1.3}
  .lec-seal.seal{border-color:var(--m-brass-line);background:var(--m-brass-wash)}
  .lec-hero-cover.cover-frame{box-shadow:inset 0 0 0 1px color-mix(in oklch,var(--brass) 34%,transparent)}
  .lec-tabs.tabs{background:var(--paper-0);box-shadow:var(--m-well-shadow);
    border-block-start-color:var(--m-brass-line)}
  .lec-tab.active{box-shadow:inset 0 -2px 0 var(--brass)}
  .lec-mode-bar{background:var(--paper-0);box-shadow:var(--m-well-shadow)}
  .lec-reader-shell .card.reader,.lec-editor-panel .card.reader{
    border-block-start-color:var(--m-brass-line);box-shadow:var(--m-folio-shadow)}
  .lec-notes-toggle.accordion-head{box-shadow:var(--m-folio-shadow)}
  .lec-review-grid .btn{background:var(--paper-0);box-shadow:var(--m-well-shadow)}
  .lec-state{background:var(--paper-0);border-color:var(--m-brass-line);box-shadow:var(--m-well-shadow)}
  .lec-state-icon{border-color:var(--m-brass-line);background:var(--m-brass-wash)}
}
@media(max-width:480px){
  .lec-topbar{padding:var(--space-1)}
}
`;

export default function Lecture({ id, initialSec, onBack, onToast, onDirty }) {
  const [data, setData] = useState(null);
  const [tab, setTab] = useState('text');
  const [textMode, setTextMode] = useState('reader'); // reader | editor
  const [sec, setSec] = useState(initialSec || 0);
  const [noteDraft, setNoteDraft] = useState(null);
  const [sheet, setSheet] = useState(null); // diff | sync | reasr | export
  const [notesOpen, setNotesOpen] = useState(false);
  const [confirm, setConfirm] = useState(null); // { kind: 'lecture' | 'note', target }
  const [deleting, setDeleting] = useState(false);
  const [suggestBusy, setSuggestBusy] = useState(null);
  const [coverSheet, setCoverSheet] = useState(false);

  const secInitRef = useRef(null);
  const load = useCallback(() => get(`/api/lectures/${id}`).then(d => {
    setData(d);
    if (secInitRef.current !== id) {
      secInitRef.current = id;
      setSec(initialSec ?? d.last_position_sec ?? 0);
    }
  }).catch(e => onToast?.(e.message)), [id, initialSec, onToast]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (initialSec != null) setSec(initialSec);
  }, [initialSec]);
  useEffect(() => {
    const state = data?.jobs?.[0]?.status;
    if (['queued', 'running', 'paused'].includes(state)) { const t = setTimeout(load, 2500); return () => clearTimeout(t); }
  }, [data?.jobs, load]);

  if (!data) return (
    <div className="page lec-screen">
      <style>{LECTURE_CSS}</style>
      <section className="lec-state" role="status" aria-live="polite">
        <span className="lec-state-icon" aria-hidden="true"><BookOpen size={22} /></span>
        <span className="lec-state-title">جارٍ تحميل المادة…</span>
        <p className="lec-state-sub">يُجهَّز شريط السند والنص المتزامن</p>
      </section>
    </div>
  );
  const notes = data.notes || [];
  const activeNote = notes.find(n => sec >= n.start_sec && sec <= n.end_sec) || null;

  const executeDelete = async () => {
    if (!confirm || deleting) return;
    setDeleting(true);
    try {
      if (confirm.kind === 'lecture') {
        const r = await del(`/api/lectures/${confirm.target.id}`, { confirm: 'DELETE' });
        onToast?.(`حُذفت المادة و${r.removed_files || 0} ملفات مرتبطة`);
        setConfirm(null); onDirty?.(); onBack?.();
      } else {
        await del(`/api/notes/${confirm.target.id}`, { confirm: 'DELETE' });
        onToast?.('حُذفت الملاحظة');
        setConfirm(null); load(); onDirty?.();
      }
    } catch (e) { onToast?.(e.message); }
    finally { setDeleting(false); }
  };
  const suggestNote = async (n) => {
    if (suggestBusy) return;
    setSuggestBusy(n.id);
    try {
      const r = await post(`/api/notes/${n.id}/suggest`);
      onToast?.(r?.ok ? 'اقترح AI العنوان والوصف والوسوم' : (r?.error || 'تعذّر الاقتراح'));
      if (r?.ok) { load(); onDirty?.(); }
    } catch (e) { onToast?.(e.message); }
    finally { setSuggestBusy(null); }
  };
  const seekTo = (t, autoplay = false) => {
    const media = document.querySelector('.player video, .player audio');
    if (media) { try { media.currentTime = t; if (autoplay) media.play().catch(() => {}); } catch {} }
    setSec(t);
  };

  const playNote = (n) => {
    seekTo(n.start_sec, true);
    onToast?.(`تشغيل الملاحظة من ${n.start_sec.toFixed(1)}ث`);
  };

  const mediaLabel = data.media_state === 'full' && data.has_original
    ? <><Video size={12} aria-hidden="true" /> فيديو</>
    : data.has_audio ? <><Volume2 size={12} aria-hidden="true" /> صوت</> : 'نص فقط';

  return (
    <div className="page lec-screen">
      <style>{LECTURE_CSS}</style>

      <nav className="lec-topbar m-folio" aria-label="إجراءات المادة">
        <button className="btn" onClick={onBack}><ArrowRight size={16} aria-hidden="true" /> المكتبة</button>
        <div className="lec-top-actions">
          <button className="btn" onClick={() => setSheet('diff')}><GitCompare size={16} aria-hidden="true" /> النسخ</button>
          <button className="btn" onClick={() => setSheet('export')}><Download size={16} aria-hidden="true" /> التصدير</button>
          <button className="btn danger" title="حذف المادة وكل ملفاتها" aria-label="حذف المادة"
            onClick={() => setConfirm({ kind: 'lecture', target: data })}><Trash2 size={16} aria-hidden="true" /> حذف</button>
        </div>
      </nav>

      <header className="lec-hero">
        <div className="cover-frame lec-hero-cover">
          <CoverImage src={data.cover_url} alt="غلاف المادة" />
          <span className="lec-cover-tag">{mediaLabel}</span>
        </div>
        <div className="lec-hero-body">
          <span className="lec-kicker">مكتبة علم بمنطق السند</span>
          <h1 className="lec-title m-display">{data.title}</h1>
          <button className="btn lec-cover-btn" onClick={() => setCoverSheet(true)}><ImageIcon size={16} aria-hidden="true" /> صورة المادة / صورة الشيخ</button>
          {data.description && <p className="lec-sub">{data.description}</p>}
          <div className="meta-line lec-meta">
            {data.category && <span className="lec-meta-item">{data.category}</span>}
            {data.cover_sheikh && <span className="lec-meta-item">صورة الشيخ: {data.cover_sheikh}</span>}
            <span className="seal lec-seal"><Check size={14} aria-hidden="true" /> تطابق الكلمات</span>

          </div>
          {(data.tags || []).length > 0 && <div className="tags-strip lec-tags">
            {(data.tags || []).map(t => <span key={t} className="chip">#{t}</span>)}
          </div>}
        </div>
      </header>

      {data.transcript_status && data.transcript_status !== 'ready' && <section
        className={`lec-job-banner ${data.transcript_status === 'error' || data.transcript_status === 'cancelled' ? 'error' : ''}`}
        role="status" aria-live="polite">
        <div className="row wrap between" style={{ gap: 'var(--space-2)' }}>
          <strong>{TRANSCRIPT_LABELS[data.transcript_status] || data.transcript_status}</strong>
          {['queued', 'transcribing', 'paused'].includes(data.transcript_status) && data.job
            && <span className="num small">{toHindiDigits(Math.round((data.job.progress || 0) * 100))}٪</span>}
        </div>
        {['queued', 'transcribing', 'paused'].includes(data.transcript_status) && data.job && <>
          <div className="lec-job-bar"><div className="lec-job-bar-fill"
            style={{ width: `${Math.round((data.job.progress || 0) * 100)}%` }} /></div>
          <span className="small muted">{formatJobMessage(data.job)}</span>
        </>}
        {(data.transcript_status === 'error' || data.transcript_status === 'cancelled') && <div className="row wrap between" style={{ gap: 'var(--space-2)' }}>
          <span className="small" style={{ color: 'var(--destructive)' }}>{formatJobMessage(data.job)}</span>
          {data.has_audio && <button className="btn sm" onClick={async () => {
            try {
              await post(`/api/lectures/${id}/retranscribe`, { start_sec: 0, end_sec: null });
              onToast?.('أُعيدت المادة إلى طابور التفريغ'); load(); onDirty?.();
            } catch (e) { onToast?.(e.message); }
          }}><RefreshCw size={13} aria-hidden="true" /> إعادة التفريغ</button>}
        </div>}
        {data.transcript_status === 'no_text' && <span className="small muted">لا يوجد نص متزامن لهذه المادة بعد.</span>}
      </section>}

      <div className="lec-player-slot">
        <PlayerDeck lecture={data} notes={notes} onTime={setSec}
          activeSec={sec} onSentenceSeek={t => seekTo(t)}
          onOpenReader={() => { setTab('text'); setTextMode('reader'); }}
          onNoteCreated={d => setNoteDraft({ ...d, lecture_id: id })}
          onNoteAtSentence={d => setNoteDraft({ ...d, lecture_id: id })}
          onToast={onToast} />
      </div>

      <div className="lec-tabs tabs" role="tablist" aria-label="أقسام المادة">
        <button id="lec-tab-text" role="tab" aria-selected={tab === 'text'} aria-controls="lec-panel-text"
          className={`tab lec-tab ${tab === 'text' ? 'active' : ''}`}
          onClick={() => setTab('text')}>المتن</button>
        <button id="lec-tab-notes" role="tab" aria-selected={tab === 'notes'} aria-controls="lec-panel-notes"
          className={`tab lec-tab ${tab === 'notes' ? 'active' : ''}`}
          onClick={() => setTab('notes')}>الملاحظات <span className="lec-tab-count num">{notes.length}</span></button>
        <button id="lec-tab-review" role="tab" aria-selected={tab === 'review'} aria-controls="lec-panel-review"
          className={`tab lec-tab ${tab === 'review' ? 'active' : ''}`}
          onClick={() => setTab('review')}>المراجعة والتصدير</button>
      </div>

      {tab === 'text' && (
        <section id="lec-panel-text" role="tabpanel" aria-labelledby="lec-tab-text" className="lec-panel" aria-label="المتن">
          <div className="lec-mode-bar">
            <div className="lec-mode-btns" role="group" aria-label="وضع عرض المتن">
              <button className={`chip lec-mode-btn ${textMode === 'reader' ? 'active' : ''}`} aria-pressed={textMode === 'reader'}
                onClick={() => setTextMode('reader')}>قراءة متزامنة</button>
              <button className={`chip lec-mode-btn ${textMode === 'editor' ? 'active' : ''}`} aria-pressed={textMode === 'editor'}
                onClick={() => setTextMode('editor')}>المحرر المتقدم</button>
            </div>
            <span className="small lec-hint">الضغط على أي جملة ينقل التشغيل إليها</span>
          </div>
          {textMode === 'reader'
            ? <div className="lec-reader-shell"><SyncView segments={data.segments || []} activeSec={sec}
                onSeek={t => seekTo(t, true)} onReview={() => setSheet('sync')} /></div>
            : <div className="lec-editor-panel"><BlockEditor lecture={data} text={data.text} activeSec={sec} onSaved={load} onToast={onToast} /></div>}
        </section>
      )}

      {tab === 'notes' && (
        <section id="lec-panel-notes" role="tabpanel" aria-labelledby="lec-tab-notes" className="lec-notes" aria-label="الملاحظات">
          <button className="accordion-head lec-notes-toggle" onClick={() => setNotesOpen(o => !o)} aria-expanded={notesOpen}>
            <span className="row">كروت الملاحظات <span className="chip num">{notes.length}</span></span>
            {notesOpen ? <ChevronUp size={18} aria-hidden="true" /> : <ChevronDown size={18} aria-hidden="true" />}
          </button>
          <p className="small lec-notes-hint">قائمة مطوية افتراضياً · اضغط على أي كارت للانتقال والتشغيل من بدايته</p>
          {notesOpen && <div className="lec-notes-grid">
            {notes.map(n => <NoteCard key={n.id} note={n} active={activeNote?.id === n.id}
              busy={suggestBusy === n.id}
              onPlay={playNote} onEdit={() => setNoteDraft(n)} onDelete={t => setConfirm({ kind: 'note', target: t })} onSuggest={suggestNote} />)}
            {!notes.length && <div className="lec-state">
              <span className="lec-state-icon" aria-hidden="true"><ListChecks size={22} /></span>
              <span className="lec-state-title">لا ملاحظات بعد</span>
              <p className="lec-state-sub">استخدم زر «ابدأ ملاحظة» أثناء التشغيل لتظهر هنا.</p>
            </div>}
          </div>}
        </section>
      )}

      {tab === 'review' && (
        <section id="lec-panel-review" role="tabpanel" aria-labelledby="lec-tab-review" className="lec-review" aria-label="المراجعة والتصدير">
          <span className="lec-kicker">أدوات المراجعة والتصدير</span>
          <div className="lec-review-grid">
            <button className="btn" onClick={() => setSheet('diff')}><GitCompare size={16} aria-hidden="true" /> عرض الفرق بين raw / المنسّق / المعتمد</button>
            <button className="btn" onClick={() => setSheet('sync')}><SlidersHorizontal size={16} aria-hidden="true" /> مراجعة وتصحيح ملف المزامنة</button>
            <button className="btn" onClick={() => setSheet('reasr')}><RefreshCw size={16} aria-hidden="true" /> إعادة تفريغ مقطع لتصحيح خطأ</button>
            <button className="btn primary" onClick={() => setSheet('export')}><Download size={16} aria-hidden="true" /> التصدير وإدارة الوسائط</button>
          </div>
          <p className="small lec-notes-hint">الـ <code>raw_text</code> ثابت للأبد؛ كل مراجعة تُسجَّل كنسخة معتمدة جديدة.</p>
        </section>
      )}

      {noteDraft && <NoteEditorSheet draft={noteDraft} lectureId={id} onClose={() => setNoteDraft(null)}
        onSaved={() => { load(); onDirty?.(); }} onToast={onToast} />}
      {sheet === 'diff' && <DiffSheet lecture={data} onClose={() => setSheet(null)} onToast={onToast} />}
      {sheet === 'sync' && <SyncReviewSheet lecture={data} onClose={() => setSheet(null)} onSaved={() => { load(); onDirty?.(); }} onToast={onToast} />}
      {sheet === 'reasr' && <RetranscribeSheet lecture={data} onClose={() => setSheet(null)} onSaved={() => { load(); onDirty?.(); }} onToast={onToast} />}
      {sheet === 'export' && <ExportSheet lecture={data} onClose={() => setSheet(null)} onToast={onToast} />}
      {coverSheet && <CoverSheet lecture={data} onClose={() => setCoverSheet(false)}
        onSaved={() => { load(); onDirty?.(); }} onToast={onToast} />}
      <ConfirmDialog
        open={!!confirm}
        danger
        title={confirm?.kind === 'lecture' ? 'حذف المادة نهائياً؟' : 'حذف الملاحظة؟'}
        message={confirm?.kind === 'lecture'
          ? 'سيُحذف المتن الأصلي والمعتمد، وكل الملاحظات، وملفات الصوت والفيديو وملفات التصدير المرتبطة. لا يمكن التراجع عن هذا الإجراء.'
          : 'تُحذف الملاحظة نهائياً ويُحدَّث ملف المزامنة المرتبط بها.'}
        details={confirm?.kind === 'lecture' ? confirm.target.title : (confirm?.target?.title || `ملاحظة عند ${Math.round(confirm?.target?.start_sec || 0)}ث`)}
        requireText={confirm?.kind === 'lecture' ? 'حذف' : undefined}
        confirmLabel={confirm?.kind === 'lecture' ? 'حذف المادة وملفاتها' : 'حذف الملاحظة'}
        busy={deleting}
        onConfirm={executeDelete}
        onClose={() => { if (!deleting) setConfirm(null); }}
      />
    </div>
  );
}
