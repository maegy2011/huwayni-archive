import React, { useEffect, useMemo, useState } from 'react';
import { Play, Repeat, ListFilter } from 'lucide-react';
import { get, post, del } from '../api';
import NoteCard from '../components/NoteCard';
import NoteEditorSheet from '../components/NoteEditorSheet';
import ConfirmDialog from '../components/ConfirmDialog';
import { hms } from '../utils';

export default function NotesScreen({ onOpen, onToast, onDirty }) {
  const [tab, setTab] = useState('all'); // all | session
  const [notes, setNotes] = useState([]);
  const [lectures, setLectures] = useState([]);
  const [sort, setSort] = useState('recent');
  const [edit, setEdit] = useState(null);
  const [session, setSession] = useState([]);
  const [playingIdx, setPlayingIdx] = useState(-1);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const load = () => Promise.all([get('/api/notes'), get('/api/lectures')]).then(([n, l]) => { setNotes(n); setLectures(l); });
  useEffect(() => { load(); }, []);
  const sorted = useMemo(() => [...notes].sort((a, b) =>
    sort === 'time' ? a.start_sec - b.start_sec : sort === 'category' ? (a.category || '').localeCompare(b.category || '', 'ar')
      : (b.created_at || '').localeCompare(a.created_at || '')), [notes, sort]);

  const playAt = (n) => {
    const media = document.querySelector('.player video, .player audio');
    if (media) { try { media.currentTime = n.start_sec; media.play(); } catch {} }
    onOpen(n.lecture_id, n.start_sec);
  };
  /** Review session: enqueue notes across lectures, play sequentially. */
  const playSession = async (list = session) => {
    if (!list.length) return onToast?.('أضف ملاحظات إلى جلسة المراجعة أولاً');
    setPlayingIdx(0);
    onOpen(list[0].lecture_id, list[0].start_sec);
    onToast?.(`جلسة مراجعة: ${list.length} ملاحظة · ${hms(list[0].start_sec)}`);
  };
  const remove = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await del(`/api/notes/${deleteTarget.id}`, { confirm: 'DELETE' });
      onToast?.('حُذفت الملاحظة'); setDeleteTarget(null); load(); onDirty?.();
    } catch (e) { onToast?.(e.message); }
    finally { setDeleting(false); }
  };
  const suggest = async (n) => { try { const r = await post(`/api/notes/${n.id}/suggest`); onToast?.(r.ok ? 'اقترح AI العنوان والوصف والوسوم' : (r.error || 'تعذّر')); load(); } catch (e) { onToast?.(e.message); } };

  return (
    <div className="page">
      <div className="row between" style={{ marginBlockEnd: 16 }}>
        <h1 style={{ fontSize: 'var(--text-xl)', fontWeight: 600 }}>الملاحظات</h1>
        <select className="chip" value={sort} onChange={e => setSort(e.target.value)} aria-label="ترتيب"><ListFilter size={13} />
          <option value="recent">الأحدث</option><option value="time">حسب الزمن</option><option value="category">حسب التصنيف</option>
        </select>
      </div>
      <div className="tabs" style={{ marginBlockEnd: 16 }}>
        <button className={`tab ${tab === 'all' ? 'active' : ''}`} onClick={() => setTab('all')}>كل الملاحظات ({notes.length})</button>
        <button className={`tab ${tab === 'session' ? 'active' : ''}`} onClick={() => setTab('session')}>جلسة المراجعة ({session.length})</button>
      </div>
      {tab === 'all' && <div style={{ display: 'grid', gap: 10 }}>
        {sorted.map(n => {
          const lec = lectures.find(l => l.id === n.lecture_id);
          return <div key={n.id}>
            <div className="small muted row wrap" style={{ marginBlockEnd: 4 }}>
              <button style={{ color: 'var(--olive)', minWidth: 0, overflowWrap: 'anywhere', textAlign: 'right' }} onClick={() => onOpen(n.lecture_id, n.start_sec)}>{lec?.title || 'مادة'}</button>
              <button className="chip" style={{ minHeight: 24 }} onClick={() => setSession(s => s.some(x => x.id === n.id) ? s : [...s, n])}>+ جلسة المراجعة</button>
            </div>
            <NoteCard note={n} onPlay={playAt} onEdit={setEdit} onDelete={setDeleteTarget} onSuggest={suggest} />
          </div>;
        })}
        {!notes.length && <p className="empty">لا ملاحظات بعد</p>}
      </div>}
      {tab === 'session' && <div>
        <div className="row wrap" style={{ marginBlockEnd: 14, gap: 8 }}>
          <button className="btn primary" onClick={() => playSession(session)}><Play size={14} /> تشغيل الجلسة</button>
          <button className="btn sm" onClick={() => { setSession([]); setPlayingIdx(-1); }}>إفراغ الجلسة</button>
          <span className="small muted">{session.length} ملاحظة من {new Set(session.map(n => n.lecture_id)).size} مادة</span>
        </div>
        <div style={{ display: 'grid', gap: 8 }}>
          {session.map((n, i) => <div key={n.id} className={playingIdx === i ? 'note-card active' : 'note-card'}>
            <div className="row between">
              <span className="small muted">{i + 1}. {lectures.find(l => l.id === n.lecture_id)?.title}</span>
              <div className="row" style={{ gap: 4 }}>
                <button className="icon-btn" style={{ minWidth: 32, minHeight: 32 }} onClick={() => { setPlayingIdx(i); playAt(n); }}><Play size={14} /></button>
                <button className="icon-btn" style={{ minWidth: 32, minHeight: 32 }} onClick={() => setSession(s => s.filter(x => x.id !== n.id))}>×</button>
              </div>
            </div>
            <strong>{n.title || 'ملاحظة'}</strong><span className="num small muted">{hms(n.start_sec)} – {hms(n.end_sec)}</span>
          </div>)}
          {!session.length && <p className="empty">أضف ملاحظات من تبويب «كل الملاحظات» لبناء جلسة مراجعة متسلسلة</p>}
        </div>
      </div>}
      {edit && <NoteEditorSheet draft={edit} lectureId={edit.lecture_id} onClose={() => setEdit(null)}
        onSaved={() => { load(); onDirty?.(); }} onToast={onToast} />}
      <ConfirmDialog open={!!deleteTarget} danger title="حذف الملاحظة؟"
        message="تُحذف الملاحظة نهائياً ويُحدَّث ملف المزامنة المرتبط بها."
        details={deleteTarget?.title || (deleteTarget ? `ملاحظة عند ${Math.round(deleteTarget.start_sec)}ث` : '')}
        confirmLabel="حذف الملاحظة" busy={deleting}
        onConfirm={remove} onClose={() => setDeleteTarget(null)} />
    </div>
  );
}
