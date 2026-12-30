import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRight, ChevronDown, ChevronUp, Download, GitCompare, RefreshCw, SlidersHorizontal, Trash2, Image as ImageIcon } from 'lucide-react';
import { get, del, post } from '../api';
import PlayerDeck from '../components/PlayerDeck';
import BlockEditor, { SyncView } from '../components/BlockEditor';
import NoteCard from '../components/NoteCard';
import NoteEditorSheet from '../components/NoteEditorSheet';
import ConfirmDialog from '../components/ConfirmDialog';
import CoverImage from '../components/CoverImage';
import { DiffSheet, SyncReviewSheet, RetranscribeSheet, ExportSheet, CoverSheet } from '../components/Sheets';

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
  const [coverSheet, setCoverSheet] = useState(false);

  const load = useCallback(() => get(`/api/lectures/${id}`).then(setData).catch(e => onToast?.(e.message)), [id, onToast]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (initialSec != null) setSec(initialSec);
  }, [initialSec]);
  useEffect(() => {
    const state = data?.jobs?.[0]?.status;
    if (state === 'queued' || state === 'running') { const t = setTimeout(load, 2500); return () => clearTimeout(t); }
  }, [data?.jobs, load]);

  if (!data) return <div className="page empty">جارٍ تحميل المادة…</div>;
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
    try {
      const r = await post(`/api/notes/${n.id}/suggest`);
      onToast?.(r.ok ? 'اقترح AI العنوان والوصف والوسوم' : (r.error || 'تعذّر الاقتراح'));
      if (r.ok) { load(); onDirty?.(); }
    } catch (e) { onToast?.(e.message); }
  };
  const playNote = (n) => {
    const media = document.querySelector('.player video, .player audio');
    if (media) { try { media.currentTime = n.start_sec; media.play(); } catch {} }
    setSec(n.start_sec);
    onToast?.(`تشغيل الملاحظة من ${n.start_sec.toFixed(1)}ث`);
  };

  return (
    <div className="page" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="row between">
        <button className="btn sm" onClick={onBack}><ArrowRight size={14} /> المكتبة</button>
        <div className="row wrap" style={{ gap: 6 }}>
          <button className="btn sm" onClick={() => setSheet('diff')}><GitCompare size={14} /> النسخ</button>
          <button className="btn sm" onClick={() => setSheet('export')}><Download size={14} /> التصدير</button>
          <button className="btn sm danger" title="حذف المادة وكل ملفاتها" aria-label="حذف المادة"
            onClick={() => setConfirm({ kind: 'lecture', target: data })}><Trash2 size={14} /> حذف</button>
        </div>
      </div>
      <div className="row wrap" style={{ gap: 16, alignItems: 'flex-start' }}>
        <div className="cover-frame" style={{ width: 176, height: 98 }}>
          <CoverImage src={data.cover_url} alt="غلاف المادة" />
        </div>
        <div style={{ flex: '1 1 220px', minWidth: 0 }}>
          <h1 style={{ fontSize: 'var(--text-2xl)', fontWeight: 600, overflowWrap: 'anywhere' }}>{data.title}</h1>
          <button className="btn sm mt-2" onClick={() => setCoverSheet(true)}><ImageIcon size={14} /> صورة المادة / صورة الشيخ</button>
          {data.description && <p className="muted mt-2">{data.description}</p>}
          <div className="meta-line mt-2">
            {data.category && <span>{data.category}</span>}
            {data.cover_sheikh && <span>صورة الشيخ: {data.cover_sheikh}</span>}
            <span className="seal">✓ تطابق الكلمات</span>
            {data.jobs?.[0] && <span className="small muted">المعالجة: {data.jobs[0].status} {data.jobs[0].message}</span>}
          </div>
          {(data.tags || []).length > 0 && <div className="tags-strip mt-2">
            {(data.tags || []).map(t => <span key={t} className="chip" style={{ minHeight: 24, fontSize: '0.75rem' }}>#{t}</span>)}
          </div>}
        </div>
      </div>

      <PlayerDeck lecture={data} notes={notes} onTime={setSec}
        onNoteCreated={d => setNoteDraft({ ...d, lecture_id: id })}
        onToast={onToast} />

      <div className="tabs">
        <button className={`tab ${tab === 'text' ? 'active' : ''}`} onClick={() => setTab('text')}>المتن</button>
        <button className={`tab ${tab === 'notes' ? 'active' : ''}`} onClick={() => setTab('notes')}>الملاحظات ({notes.length})</button>
        <button className={`tab ${tab === 'review' ? 'active' : ''}`} onClick={() => setTab('review')}>المراجعة والتصدير</button>
      </div>

      {tab === 'text' && (
        <div>
          <div className="row wrap between" style={{ marginBlockEnd: 12 }}>
            <div className="row" style={{ gap: 6 }}>
              <button className={`chip ${textMode === 'reader' ? 'active' : ''}`} onClick={() => setTextMode('reader')}>قراءة متزامنة</button>
              <button className={`chip ${textMode === 'editor' ? 'active' : ''}`} onClick={() => setTextMode('editor')}>المحرر المتقدم</button>
            </div>
            <span className="small muted">الضغط على أي جملة ينقل التشغيل إليها</span>
          </div>
          {textMode === 'reader'
            ? <SyncView segments={data.segments || []} activeSec={sec} onSeek={t => {
                const m = document.querySelector('.player video, .player audio'); if (m) { try { m.currentTime = t; m.play(); } catch {} }
                setSec(t);
              }} onReview={() => setSheet('sync')} />
            : <BlockEditor lecture={data} text={data.text} activeSec={sec} onSaved={load} onToast={onToast} />}
        </div>
      )}

      {tab === 'notes' && (
        <div>
          <button className="accordion-head" onClick={() => setNotesOpen(o => !o)} aria-expanded={notesOpen}>
            <span className="row">كروت الملاحظات <span className="chip">{notes.length}</span></span>
            {notesOpen ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
          </button>
          <p className="small muted" style={{ marginBlockEnd: 12 }}>قائمة مطوية افتراضياً · اضغط على أي كارت للانتقال والتشغيل من بدايته</p>
          {notesOpen && <div style={{ display: 'grid', gap: 8 }}>
            {notes.map(n => <NoteCard key={n.id} note={n} active={activeNote?.id === n.id}
              onPlay={playNote} onEdit={() => setNoteDraft(n)} onDelete={t => setConfirm({ kind: 'note', target: t })} onSuggest={suggestNote} />)}
            {!notes.length && <p className="empty">لا ملاحظات بعد — استخدم زر «ابدأ ملاحظة» أثناء التشغيل</p>}
          </div>}
        </div>
      )}

      {tab === 'review' && (
        <div style={{ display: 'grid', gap: 10 }}>
          <button className="btn" onClick={() => setSheet('diff')}><GitCompare size={15} /> عرض الفرق بين raw / المنسّق / المعتمد</button>
          <button className="btn" onClick={() => setSheet('sync')}><SlidersHorizontal size={15} /> مراجعة وتصحيح ملف المزامنة</button>
          <button className="btn" onClick={() => setSheet('reasr')}><RefreshCw size={15} /> إعادة تفريغ مقطع لتصحيح خطأ</button>
          <button className="btn primary" onClick={() => setSheet('export')}><Download size={15} /> التصدير وإدارة الوسائط</button>
        </div>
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
        onClose={() => setConfirm(null)}
      />
    </div>
  );
}
