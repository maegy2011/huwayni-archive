import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Play, Pause, SkipForward, AlertTriangle, RefreshCw } from 'lucide-react';
import { get, post, del } from '../api';
import NoteCard from '../components/NoteCard';
import NoteEditorSheet from '../components/NoteEditorSheet';
import ConfirmDialog from '../components/ConfirmDialog';
import { hms, shortTime } from '../utils';

export default function NotesScreen({ onOpen, onToast, onDirty }) {
  const [tab, setTab] = useState('all'); // all | session
  const [notes, setNotes] = useState([]);
  const [lectures, setLectures] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sort, setSort] = useState('recent');
  const [edit, setEdit] = useState(null);
  const [session, setSession] = useState([]);
  const [playingIdx, setPlayingIdx] = useState(-1);
  const [sessionRunning, setSessionRunning] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const sessionRef = useRef([]);
  const runningRef = useRef(false);
  const idxRef = useRef(-1);
  sessionRef.current = session;
  runningRef.current = sessionRunning;
  idxRef.current = playingIdx;

  const load = useCallback(async () => {
    setError('');
    try {
      const [n, l] = await Promise.all([get('/api/notes'), get('/api/lectures')]);
      setNotes(Array.isArray(n) ? n : []);
      setLectures(Array.isArray(l) ? l : []);
    } catch (e) {
      setError(e.message || 'تعذّر التحميل');
      onToast?.(e.message || 'تعذّر التحميل');
    } finally { setLoading(false); }
  }, [onToast]);

  useEffect(() => { load(); }, [load]);

  /* Keep the review queue in sync with edits/deletes made elsewhere (e.g. Lecture screen). */
  useEffect(() => {
    if (error || loading) return;
    const byId = new Map(notes.map(n => [n.id, n]));
    setSession(prev => {
      const next = prev.map(n => byId.get(n.id)).filter(Boolean);
      if (next.length !== prev.length) {
        runningRef.current = false; idxRef.current = -1;
        setPlayingIdx(-1); setSessionRunning(false);
      }
      return next.length === prev.length && next.every((n, i) => n === prev[i]) ? prev : next;
    });
  }, [notes, loading, error]);

  const sorted = useMemo(() => [...notes].sort((a, b) =>
    sort === 'time' ? (a.start_sec - b.start_sec) || (a.lecture_id || '').localeCompare(b.lecture_id || '')
      : sort === 'category' ? (a.category || '').localeCompare(b.category || '', 'ar')
        || (b.created_at || '').localeCompare(a.created_at || '')
        : (b.created_at || '').localeCompare(a.created_at || '')), [notes, sort]);

  const lectureTitle = useCallback(id => lectures.find(l => l.id === id)?.title || 'مادة', [lectures]);

  const playAt = useCallback((n) => {
    const media = document.querySelector('.player video, .player audio');
    if (media) { try { media.currentTime = n.start_sec; void media.play(); } catch {} }
    onOpen(n.lecture_id, n.start_sec);
  }, [onOpen]);

  /** Review session: advance through the whole queue across lectures, one note at a time. */
  const playFrom = useCallback((index, list = sessionRef.current) => {
    if (index < 0 || index >= list.length) {
      idxRef.current = -1; runningRef.current = false;
      setPlayingIdx(-1); setSessionRunning(false);
      return onToast?.('انتهت جلسة المراجعة');
    }
    const n = list[index];
    idxRef.current = index;
    setPlayingIdx(index);
    playAt(n);
    if (index === 0) onToast?.(`جلسة مراجعة: ${list.length} ملاحظة · ${hms(n.start_sec)}`);
    else onToast?.(`الملاحظة ${index + 1} من ${list.length} · ${hms(n.start_sec)}`);
  }, [onToast, playAt]);

  const playSession = useCallback((list = sessionRef.current) => {
    if (!list.length) return onToast?.('أضف ملاحظات إلى جلسة المراجعة أولاً');
    sessionRef.current = list;
    runningRef.current = true;
    setSessionRunning(true);
    playFrom(0, list);
  }, [onToast, playFrom]);

  /** When the player returns to this screen, arm a listener to auto-advance at end_sec. */
  useEffect(() => {
    if (!sessionRunning || playingIdx < 0) return;
    let cancelled = false;
    let unlisten = () => {};
    const attach = () => {
      if (cancelled) return;
      const media = document.querySelector('.player video, .player audio');
      if (!media) { unlisten = window.setTimeout(attach, 300); return; }
      const onTimeUpdate = () => {
        if (!runningRef.current) return;
        const list = sessionRef.current;
        const idx = idxRef.current;
        const cur = list[idx];
        if (!cur) return;
        if (media.currentTime >= cur.end_sec) {
          if (idx + 1 < list.length && list[idx + 1].lecture_id === cur.lecture_id) {
            playFrom(idx + 1, list);
          } else if (idx + 1 < list.length) {
            onToast?.(`انتقل إلى «${lectureTitle(list[idx + 1].lecture_id)}» وأكمل الجلسة`);
            setSessionRunning(false);
          } else {
            media.pause?.();
            setPlayingIdx(-1); setSessionRunning(false);
            onToast?.('انتهت جلسة المراجعة');
          }
        }
      };
      media.addEventListener('timeupdate', onTimeUpdate);
      unlisten = () => media.removeEventListener('timeupdate', onTimeUpdate);
    };
    attach();
    return () => { cancelled = true; unlisten(); };
  }, [sessionRunning, playingIdx, playFrom, onToast, lectureTitle]);

  const stopSession = () => {
    runningRef.current = false; idxRef.current = -1;
    setSessionRunning(false);
    setPlayingIdx(-1);
    const media = document.querySelector('.player video, .player audio');
    try { media?.pause(); } catch {}
  };

  const clearSession = () => {
    stopSession();
    sessionRef.current = [];
    setSession([]);
  };

  const remove = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await del(`/api/notes/${deleteTarget.id}`, { confirm: 'DELETE' });
      onToast?.('حُذفت الملاحظة');
      setDeleteTarget(null);
      setEdit(prev => prev?.id === deleteTarget.id ? null : prev);
      setSession(s => s.filter(x => x.id !== deleteTarget.id));
      runningRef.current = false; idxRef.current = -1;
      setPlayingIdx(-1); setSessionRunning(false);
      await load();
      onDirty?.();
    } catch (e) { onToast?.(e.message); }
    finally { setDeleting(false); }
  };

  const suggest = async (n) => {
    if (busyId) return;
    setBusyId(n.id);
    try {
      const r = await post(`/api/notes/${n.id}/suggest`);
      onToast?.(r?.ok ? 'اقترح AI العنوان والوصف والوسوم' : (r?.error || 'تعذّر الاقتراح'));
      if (r?.ok) { await load(); onDirty?.(); }
    } catch (e) { onToast?.(e.message || 'تعذّر الاقتراح'); }
    finally { setBusyId(null); }
  };

  const addToSession = (n) => {
    setSession(s => s.some(x => x.id === n.id) ? s : [...s, n]);
    onToast?.('أُضيفت إلى جلسة المراجعة');
  };

  const activeSessionNote = playingIdx >= 0 ? session[playingIdx] : null;

  return (
    <div className="page">
      <div className="row between" style={{ marginBlockEnd: 16, gap: 8 }}>
        <h1 style={{ fontSize: 'var(--text-xl)', fontWeight: 600 }}>الملاحظات</h1>
        <select className="chip" value={sort} onChange={e => setSort(e.target.value)} aria-label="ترتيب الملاحظات">
          <option value="recent">الأحدث</option><option value="time">حسب الزمن</option><option value="category">حسب التصنيف</option>
        </select>
      </div>
      <div className="tabs" style={{ marginBlockEnd: 16 }} role="tablist" aria-label="أقسام الملاحظات">
        <button role="tab" aria-selected={tab === 'all'} className={`tab ${tab === 'all' ? 'active' : ''}`}
          onClick={() => setTab('all')}>كل الملاحظات ({notes.length})</button>
        <button role="tab" aria-selected={tab === 'session'} className={`tab ${tab === 'session' ? 'active' : ''}`}
          onClick={() => setTab('session')}>جلسة المراجعة ({session.length})</button>
      </div>

      {loading && <p className="empty" role="status">جارٍ تحميل الملاحظات…</p>}
      {!loading && error && <div className="card" role="alert" style={{ display: 'grid', gap: 12, justifyItems: 'start' }}>
        <div className="row"><AlertTriangle size={16} aria-hidden="true" /><span>{error}</span></div>
        <button className="btn sm" onClick={load}><RefreshCw size={13} /> إعادة المحاولة</button>
      </div>}

      {!loading && !error && tab === 'all' && <div style={{ display: 'grid', gap: 10 }}>
        {sorted.map(n => {
          const inSession = session.some(x => x.id === n.id);
          return <div key={n.id} style={{ minWidth: 0 }}>
            <div className="small muted row wrap" style={{ marginBlockEnd: 4 }}>
              <button style={{ color: 'var(--olive)', minWidth: 0, overflowWrap: 'anywhere', textAlign: 'right' }}
                onClick={() => onOpen(n.lecture_id, n.start_sec)}>{lectureTitle(n.lecture_id)}</button>
              <button className="chip" style={{ minHeight: 32 }} disabled={inSession}
                aria-label={inSession ? 'مضافة إلى جلسة المراجعة' : 'أضف إلى جلسة المراجعة'}
                onClick={() => addToSession(n)}>{inSession ? '✓ في جلسة المراجعة' : '+ جلسة المراجعة'}</button>
            </div>
            <NoteCard note={n} active={activeSessionNote?.id === n.id}
              onPlay={playAt} onEdit={setEdit} onDelete={setDeleteTarget} onSuggest={suggest} busy={busyId === n.id} />
          </div>;
        })}
        {!notes.length && <p className="empty">لا ملاحظات بعد</p>}
      </div>}

      {!loading && !error && tab === 'session' && <div>
        <div className="row wrap" style={{ marginBlockEnd: 14, gap: 8 }}>
          {sessionRunning
            ? <button className="btn" onClick={stopSession}><Pause size={14} /> إيقاف الجلسة</button>
            : <button className="btn primary" disabled={!session.length} onClick={() => playSession(session)}><Play size={14} /> تشغيل الجلسة</button>}
          {playingIdx >= 0 && playingIdx + 1 < session.length &&
            <button className="btn sm" onClick={() => playFrom(playingIdx + 1)}><SkipForward size={14} /> التالية</button>}
          <button className="btn sm" disabled={!session.length} onClick={clearSession}>إفراغ الجلسة</button>
          <span className="small muted">{session.length} ملاحظة من {new Set(session.map(n => n.lecture_id)).size} مادة</span>
        </div>
        <div style={{ display: 'grid', gap: 8 }}>
          {session.map((n, i) => <div key={n.id} className={`note-card ${playingIdx === i ? 'active' : ''}`}>
            <div className="row between">
              <span className="small muted">{i + 1}. {lectureTitle(n.lecture_id)}</span>
              <div className="row" style={{ gap: 4 }}>
                <button className="icon-btn" aria-label={`تشغيل الملاحظة ${i + 1}`}
                  onClick={() => { setSessionRunning(false); playFrom(i); }}><Play size={14} /></button>
                <button className="icon-btn" aria-label={`إزالة الملاحظة ${i + 1}`}
                  onClick={() => { setSession(s => s.filter(x => x.id !== n.id)); if (playingIdx === i) setPlayingIdx(-1); }}>×</button>
              </div>
            </div>
            <div className="row wrap" style={{ gap: 8 }}>
              <strong>{n.title || 'ملاحظة بلا عنوان'}</strong>
              <span className="num small muted">{shortTime(n.start_sec)} – {shortTime(n.end_sec)}</span>
            </div>
            <div className="tags-strip">
              {n.category && <span className="chip">{n.category}</span>}
              {(n.tags || []).map(t => <span key={t} className="chip">#{t}</span>)}
            </div>
          </div>)}
          {!session.length && <p className="empty">أضف ملاحظات من تبويب «كل الملاحظات» لبناء جلسة مراجعة متسلسلة</p>}
        </div>
      </div>}

      {edit && <NoteEditorSheet draft={edit} lectureId={edit.lecture_id}
        onClose={() => setEdit(null)}
        onSaved={() => { load(); onDirty?.(); }} onToast={onToast} />}
      <ConfirmDialog open={!!deleteTarget} danger title="حذف الملاحظة؟"
        message="تُحذف الملاحظة نهائياً ويُحدَّث ملف المزامنة المرتبط بها."
        details={deleteTarget?.title || (deleteTarget ? `ملاحظة عند ${Math.round(deleteTarget.start_sec)}ث` : '')}
        confirmLabel="حذف الملاحظة" busy={deleting}
        onConfirm={remove} onClose={() => !deleting && setDeleteTarget(null)} />
    </div>
  );
}
