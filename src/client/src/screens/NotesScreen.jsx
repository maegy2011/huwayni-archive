import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Play, Pause, SkipForward, AlertTriangle, RefreshCw, BookOpen, ListChecks, X } from 'lucide-react';
import { get, post, del } from '../api';
import NoteCard from '../components/NoteCard';
import NoteEditorSheet from '../components/NoteEditorSheet';
import ConfirmDialog from '../components/ConfirmDialog';
import { hms, shortTime } from '../utils';

/** Scoped layout rules: tokens only, no theme.css edits. Unlayered so they extend @layer components. */
const NOTES_CSS = `
.notes-screen{--ns-touch:44px;--ns-col-min:380px;--ns-max:calc(var(--measure) * 2);display:flex;flex-direction:column;gap:var(--space-4);max-width:100%;min-width:0}
.ns-head{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:var(--space-3);padding-block-end:var(--space-3);border-block-end:1px solid var(--sand-line-subtle);min-width:0}
.ns-title-wrap{display:flex;flex-direction:column;gap:var(--space-1);min-width:0;flex:1 1 var(--space-12)}
.ns-kicker{display:inline-flex;align-items:center;gap:var(--space-2);font-size:var(--text-sm);font-weight:500;color:var(--ink-2)}
.ns-kicker::before{content:'';width:var(--space-4);height:1px;background:var(--brass);flex:0 0 auto}
.ns-head h1{font-size:var(--text-2xl);font-weight:600;line-height:1.4;color:var(--ink-1)}
.ns-sub{color:var(--ink-2);line-height:var(--leading-reading);max-width:var(--measure)}
.ns-sort{display:flex;align-items:center;flex-wrap:wrap;gap:var(--space-2);min-width:0}
.ns-sort-label{font-size:var(--text-sm);color:var(--ink-2);white-space:nowrap}
.ns-sort .chip{min-height:var(--ns-touch);min-width:var(--space-10);padding-inline:var(--space-3);color:var(--ink-1);background:var(--paper-1);font-weight:500}
.ns-tabs{display:flex;gap:var(--space-1);width:100%;max-width:100%;padding:var(--space-1);background:var(--paper-1);border:1px solid var(--sand-line);border-radius:var(--radius-card);overflow-x:auto;overscroll-behavior-inline:contain}
.ns-tab{flex:1 1 auto;display:inline-flex;align-items:center;justify-content:center;gap:var(--space-2);min-height:var(--ns-touch);padding-inline:var(--space-3);border-radius:var(--radius-control);color:var(--ink-2);font-weight:500;white-space:nowrap;transition:background var(--dur-fast) var(--ease-standard),color var(--dur-fast)}
.ns-tab:hover{background:var(--paper-2);color:var(--ink-1)}
.ns-tab.active{background:color-mix(in oklch,var(--olive) 18%,transparent);color:var(--olive);font-weight:600}
.ns-tab-count{display:inline-flex;align-items:center;justify-content:center;min-width:var(--space-6);min-height:var(--space-5);padding-inline:var(--space-1);border-radius:var(--radius-pill);border:1px solid var(--sand-line-subtle);background:var(--paper-0);font-size:var(--text-sm);color:inherit}
.ns-section{display:flex;flex-direction:column;gap:var(--space-3);min-width:0;max-width:100%}
.ns-section-head{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:var(--space-2);font-size:var(--text-sm);color:var(--ink-2);max-width:var(--ns-max);width:100%;margin-inline:auto}
.ns-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,var(--ns-col-min)),1fr));gap:var(--space-4);max-width:var(--ns-max);width:100%;margin-inline:auto;align-items:start}
.ns-link{display:inline-flex;align-items:center;min-height:var(--ns-touch);padding-inline:var(--space-2);margin-inline-start:calc(var(--space-2) * -1);border-radius:var(--radius-control);color:var(--olive);font-size:var(--text-sm);font-weight:500;text-align:right;overflow-wrap:anywhere;transition:background var(--dur-fast)}
.ns-link:hover{background:color-mix(in oklch,var(--olive) 12%,transparent)}
.ns-add{flex:0 0 auto;min-height:var(--ns-touch);font-weight:500;color:var(--ink-1)}
.ns-add:not(:disabled):hover{border-color:var(--olive);color:var(--olive)}
.ns-state{display:flex;flex-direction:column;align-items:center;gap:var(--space-3);padding:var(--space-10) var(--space-5);text-align:center;background:var(--paper-1);border:1px solid var(--sand-line);border-radius:var(--radius-card);max-width:var(--measure);width:100%;margin-inline:auto}
.ns-state-icon{width:var(--space-12);height:var(--space-12);border-radius:var(--radius-pill);display:grid;place-items:center;color:var(--olive);background:color-mix(in oklch,var(--olive) 12%,transparent);border:1px solid color-mix(in oklch,var(--olive) 28%,transparent);flex:0 0 auto}
.ns-state-title{font-size:var(--text-md);font-weight:600;color:var(--ink-1)}
.ns-state-sub{font-size:var(--text-sm);color:var(--ink-2);line-height:var(--leading-reading);max-width:var(--measure)}
.ns-alert{border-color:color-mix(in oklch,var(--destructive) 35%,transparent)}
.ns-alert .btn{min-height:var(--ns-touch)}
.ns-alert .ns-state-icon{color:var(--destructive);background:color-mix(in oklch,var(--destructive) 14%,transparent);border-color:color-mix(in oklch,var(--destructive) 32%,transparent)}
.ns-skeleton{display:flex;flex-direction:column;gap:var(--space-3);padding:var(--space-4);background:var(--paper-1);border:1px solid var(--sand-line);border-radius:var(--radius-card)}
.ns-skel-line{height:var(--space-3);border-radius:var(--radius-pill);background:var(--paper-2);border:1px solid var(--sand-line-subtle)}
.ns-deck{display:flex;flex-direction:column;gap:var(--space-4);padding:var(--space-4);background:var(--paper-1);border:1px solid var(--sand-line);border-radius:var(--radius-card);max-width:var(--measure);width:100%;margin-inline:auto}
.ns-deck-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--space-2);min-width:0}
.ns-deck-title{display:inline-flex;align-items:center;gap:var(--space-2);font-size:var(--text-lg);font-weight:600;color:var(--ink-1)}
.ns-deck-title::before{content:'';width:var(--space-1);height:var(--space-5);border-radius:var(--radius-pill);background:var(--brass);flex:0 0 auto}
.ns-deck-meta{font-size:var(--text-sm);color:var(--ink-2)}
.ns-controls{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2);min-width:0}
.ns-controls .btn{min-height:var(--ns-touch)}
.ns-progress-label{font-size:var(--text-sm);color:var(--ink-2);margin-inline-start:auto;white-space:nowrap}
.ns-queue{display:flex;flex-direction:column;gap:var(--space-2);max-width:var(--measure);width:100%;margin-inline:auto}
.ns-queue-item{padding:var(--space-3);gap:var(--space-2);border-radius:var(--radius-card)}
.ns-step{width:var(--space-6);height:var(--space-6);border-radius:var(--radius-pill);display:inline-grid;place-items:center;flex:0 0 auto;font-size:var(--text-sm);color:var(--ink-1);background:color-mix(in oklch,var(--brass) 14%,transparent);border:1px solid color-mix(in oklch,var(--brass) 38%,transparent)}
.ns-time-pill{display:inline-flex;align-items:center;min-height:var(--space-6);padding-inline:var(--space-2);border-radius:var(--radius-pill);border:1px solid color-mix(in oklch,var(--brass) 38%,transparent);background:color-mix(in oklch,var(--brass) 12%,transparent);color:var(--ink-1);font-size:var(--text-sm);white-space:nowrap}
.ns-cat-chip{min-height:var(--space-6);padding-inline:var(--space-2);font-size:var(--text-sm);color:var(--olive);border-color:color-mix(in oklch,var(--olive) 32%,transparent);background:color-mix(in oklch,var(--olive) 10%,transparent)}
@media(max-width:480px){
  .ns-head{gap:var(--space-2);padding-block-end:var(--space-3)}
  .ns-head h1{font-size:var(--text-xl)}
  .ns-sort{width:100%;justify-content:space-between}
  .ns-sort .chip{flex:1 1 auto}
  .ns-tab{padding-inline:var(--space-2);gap:var(--space-1);font-size:var(--text-sm)}
  .ns-grid{gap:var(--space-3)}
  .ns-section-head{flex-direction:column;align-items:flex-start;gap:var(--space-1)}
  .ns-controls .btn{flex:1 1 auto}
  .ns-progress-label{flex:1 1 100%;margin-inline-start:0}
  .ns-queue-item .ns-queue-head{flex:1 1 100%}
  .ns-queue-actions{flex:1 1 100%;justify-content:flex-end;
    padding-block-start:var(--space-2);border-block-start:1px solid var(--sand-line-subtle)}
  .ns-queue-actions .icon-btn{flex:1 1 0}
}
@media(min-width:1024px){
  .ns-grid{gap:var(--space-5)}
}
@media(max-height:480px){
  .ns-head{padding-block-end:var(--space-2)}
  .ns-state{padding:var(--space-5)}
  .ns-deck{gap:var(--space-3);padding:var(--space-3)}
}
/* ── Note folios & review deck: brass time seals, ruled tabs, inset controls ── */
@media(max-width:1023.98px){
  .ns-head{border-block-end:1px solid var(--m-brass-line)}
  .ns-head h1{font-weight:700;line-height:1.3}
  .ns-sort .chip{background:var(--paper-0);box-shadow:var(--m-well-shadow)}
  .ns-tabs{background:var(--paper-0);box-shadow:var(--m-well-shadow);
    border-block-start-color:var(--m-brass-line)}
  .ns-tab.active{box-shadow:inset 0 -2px 0 var(--brass)}
  .ns-deck{background:var(--paper-0);border-color:var(--m-brass-line);box-shadow:var(--m-well-shadow)}
  .ns-deck-title{font-family:var(--font-read);font-weight:700}
  .ns-queue-item{box-shadow:var(--m-folio-shadow)}
  .ns-state{background:var(--paper-0);border-color:var(--m-brass-line);box-shadow:var(--m-well-shadow)}
  .ns-state-icon{border-color:var(--m-brass-line);background:var(--m-brass-wash)}
}
`;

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
  const advanceLockRef = useRef(false);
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

  /* Keep the review queue in sync with edits/deletes made elsewhere (e.g. Lecture screen).
     Refs are updated outside any setState updater so render stays pure. */
  useEffect(() => {
    if (error || loading) return;
    const byId = new Map(notes.map(n => [n.id, n]));
    const prev = sessionRef.current;
    const next = prev.map(n => byId.get(n.id)).filter(Boolean);
    if (next.length !== prev.length) {
      runningRef.current = false; idxRef.current = -1;
      setPlayingIdx(-1); setSessionRunning(false);
    }
    if (next.length !== prev.length || next.some((n, i) => n !== prev[i])) {
      sessionRef.current = next;
      setSession(next);
    }
  }, [notes, loading, error]);

  const sorted = useMemo(() => [...notes].sort((a, b) =>
    sort === 'time' ? (a.start_sec - b.start_sec) || (a.lecture_id || '').localeCompare(b.lecture_id || '')
      : sort === 'category' ? (a.category || '').localeCompare(b.category || '', 'ar')
        || (b.created_at || '').localeCompare(a.created_at || '')
        : (b.created_at || '').localeCompare(a.created_at || '')), [notes, sort]);

  const lectureTitle = useCallback(id => lectures.find(l => l.id === id)?.title || 'مادة', [lectures]);

  /* Delegate seeking to the Lecture/PlayerDeck deep-link path; never touch DOM media here. */
  const playAt = useCallback((n) => {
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
    onToast?.(index === 0
      ? `جلسة مراجعة: ${list.length} ملاحظة · ${hms(n.start_sec)}`
      : `الملاحظة ${index + 1} من ${list.length} · ${hms(n.start_sec)}`);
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
    let retryId = null;
    let detach = () => {};
    const startedAt = Date.now();
    const MAX_ATTEMPTS = 40;
    const MAX_WAIT_MS = 12000;
    const attach = () => {
      if (cancelled) return;
      const media = document.querySelector('.player video, .player audio');
      if (!media) {
        retryId = null;
        if (Date.now() - startedAt >= MAX_WAIT_MS) return;
        if ((attach.attempts = (attach.attempts || 0) + 1) > MAX_ATTEMPTS) return;
        retryId = window.setTimeout(attach, 300);
        return;
      }
      const onTimeUpdate = () => {
        if (!runningRef.current || advanceLockRef.current) return;
        const list = sessionRef.current;
        const idx = idxRef.current;
        const cur = list[idx];
        if (!cur) return;
        if (media.currentTime >= cur.end_sec) {
          advanceLockRef.current = true;
          window.setTimeout(() => { advanceLockRef.current = false; }, 350);
          if (idx + 1 < list.length && list[idx + 1].lecture_id === cur.lecture_id) {
            playFrom(idx + 1, list);
          } else if (idx + 1 < list.length) {
            onToast?.(`انتقل إلى «${lectureTitle(list[idx + 1].lecture_id)}» وأكمل الجلسة`);
            runningRef.current = false;
            setSessionRunning(false);
          } else {
            media.pause?.();
            idxRef.current = -1; runningRef.current = false;
            setPlayingIdx(-1); setSessionRunning(false);
            onToast?.('انتهت جلسة المراجعة');
          }
        }
      };
      media.addEventListener('timeupdate', onTimeUpdate);
      detach = () => media.removeEventListener('timeupdate', onTimeUpdate);
    };
    attach();
    return () => {
      cancelled = true;
      if (typeof retryId === 'number') window.clearTimeout(retryId);
      detach();
    };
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

  /** Keep refs, state and running flag in lockstep when an item is removed from the queue. */
  const removeFromSession = (i) => {
    const next = sessionRef.current.filter((_, j) => j !== i);
    sessionRef.current = next;
    setSession(next);
    const cur = idxRef.current;
    if (!next.length || cur === i) {
      runningRef.current = false; idxRef.current = -1;
      setSessionRunning(false); setPlayingIdx(-1);
    } else if (cur > i) {
      idxRef.current = cur - 1;
      setPlayingIdx(cur - 1);
    }
  };

  const playRow = (i) => {
    runningRef.current = false;
    setSessionRunning(false);
    playFrom(i);
  };

  const remove = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await del(`/api/notes/${deleteTarget.id}`, { confirm: 'DELETE' });
      onToast?.('حُذفت الملاحظة');
      setDeleteTarget(null);
      setEdit(prev => prev?.id === deleteTarget.id ? null : prev);
      const nextSession = sessionRef.current.filter(x => x.id !== deleteTarget.id);
      sessionRef.current = nextSession;
      setSession(nextSession);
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

  const lectureCount = new Set(session.map(n => n.lecture_id)).size;
  const progressPct = session.length && playingIdx >= 0 ? ((playingIdx + 1) / session.length) * 100 : 0;

  return (
    <div className="page notes-screen">
      <style>{NOTES_CSS}</style>

      <header className="ns-head">
        <div className="ns-title-wrap">
          <span className="ns-kicker">مكتبة علم بمنطق السند</span>
          <h1 className="m-display">الملاحظات</h1>
          <span className="ns-sub small">ملاحظات مرتبطة بمواضيع المحاضرات وجلسة مراجعة متسلسلة</span>
        </div>
        <div className="ns-sort">
          <label className="ns-sort-label" htmlFor="notes-sort">الترتيب</label>
          <select id="notes-sort" className="chip" value={sort} onChange={e => setSort(e.target.value)} aria-label="ترتيب الملاحظات">
            <option value="recent">الأحدث</option><option value="time">حسب الزمن</option><option value="category">حسب التصنيف</option>
          </select>
        </div>
      </header>

      <div className="ns-tabs tabs" role="tablist" aria-label="أقسام الملاحظات">
        <button id="ns-tab-all" role="tab" aria-selected={tab === 'all'} aria-controls="ns-panel-all"
          aria-label={`كل الملاحظات (${notes.length})`}
          className={`ns-tab tab ${tab === 'all' ? 'active' : ''}`}
          onClick={() => setTab('all')}>
          <span>كل الملاحظات</span><span className="ns-tab-count num">{notes.length}</span>
        </button>
        <button id="ns-tab-session" role="tab" aria-selected={tab === 'session'} aria-controls="ns-panel-session"
          aria-label={`جلسة المراجعة (${session.length})`}
          className={`ns-tab tab ${tab === 'session' ? 'active' : ''}`}
          onClick={() => setTab('session')}>
          <span>جلسة المراجعة</span><span className="ns-tab-count num">{session.length}</span>
        </button>
      </div>

      {loading && <section className="ns-section" role="status" aria-live="polite">
        <span className="small" style={{ color: 'var(--ink-2)' }}>جارٍ تحميل الملاحظات…</span>
        {[0, 1, 2].map(i => <div key={i} className="ns-skeleton" aria-hidden="true">
          <div className="ns-skel-line" style={{ width: '38%' }} />
          <div className="ns-skel-line" style={{ width: '72%', height: 'var(--space-4)' }} />
          <div className="ns-skel-line" style={{ width: '54%' }} />
        </div>)}
      </section>}

      {!loading && error && <section className="ns-state ns-alert" role="alert">
        <span className="ns-state-icon" aria-hidden="true"><AlertTriangle size={20} /></span>
        <span className="ns-state-title">تعذّر تحميل الملاحظات</span>
        <p className="ns-state-sub">{error}</p>
        <button className="btn" onClick={load}><RefreshCw size={16} aria-hidden="true" /> إعادة المحاولة</button>
      </section>}

      {!loading && !error && tab === 'all' && <section id="ns-panel-all" role="tabpanel" aria-labelledby="ns-tab-all" className="ns-section" aria-label="كل الملاحظات">
        <div className="ns-section-head m-section-head">
          <span>الملاحظات <span className="num">{sorted.length}</span></span>
          <span className="small">اختر «+ جلسة المراجعة» لبناء جلسة متسلسلة</span>
        </div>
        {sorted.length ? <div className="ns-grid">
          {sorted.map(n => {
            const inSession = session.some(x => x.id === n.id);
            return <NoteCard key={n.id} note={n} active={activeSessionNote?.id === n.id}
              meta={<>
                <button className="ns-link" onClick={() => onOpen(n.lecture_id, n.start_sec)}>{lectureTitle(n.lecture_id)}</button>
                <button className="chip ns-add" disabled={inSession}
                  aria-label={inSession ? 'مضافة إلى جلسة المراجعة' : 'أضف إلى جلسة المراجعة'}
                  onClick={() => addToSession(n)}>{inSession ? '✓ في جلسة المراجعة' : '+ جلسة المراجعة'}</button>
              </>}
              onPlay={playAt} onEdit={setEdit} onDelete={setDeleteTarget} onSuggest={suggest} busy={busyId === n.id} />;
          })}
        </div> : <div className="ns-state">
          <span className="ns-state-icon" aria-hidden="true"><BookOpen size={22} /></span>
          <span className="ns-state-title">لا ملاحظات بعد</span>
          <p className="ns-state-sub">ابدأ ملاحظة أثناء الاستماع إلى أي مادة لتظهر هنا وتُضاف إلى جلسة المراجعة.</p>
        </div>}
      </section>}

      {!loading && !error && tab === 'session' && <section id="ns-panel-session" role="tabpanel" aria-labelledby="ns-tab-session" className="ns-section" aria-label="جلسة المراجعة">
        <div className="ns-deck">
          <div className="ns-deck-head">
            <span className="ns-deck-title">جلسة المراجعة</span>
            <span className="ns-deck-meta"><span className="num">{session.length}</span> ملاحظة من <span className="num">{lectureCount}</span> مادة</span>
          </div>
          <div className="sanad" aria-hidden="true">
            <div className="sanad-fill" style={{ width: `${progressPct}%` }} />
          </div>
          <div className="ns-controls">
            {sessionRunning
              ? <button className="btn" onClick={stopSession}><Pause size={16} aria-hidden="true" /> إيقاف الجلسة</button>
              : <button className="btn primary" disabled={!session.length} onClick={() => playSession(session)}><Play size={16} aria-hidden="true" /> تشغيل الجلسة</button>}
            {playingIdx >= 0 && playingIdx + 1 < session.length &&
              <button className="btn" onClick={() => playFrom(playingIdx + 1)}><SkipForward size={16} aria-hidden="true" /> التالية</button>}
            <button className="btn" disabled={!session.length} onClick={clearSession}>إفراغ الجلسة</button>
            {playingIdx >= 0 && <span className="ns-progress-label"><span className="num">{playingIdx + 1}</span> / <span className="num">{session.length}</span></span>}
          </div>
        </div>
        {session.length ? <div className="ns-queue">
          {session.map((n, i) => <div key={n.id}
            className={`note-card ns-queue-item ${playingIdx === i ? 'active' : ''}`}
            style={playingIdx === i ? { borderInlineStart: 'var(--space-1) solid var(--brass)' } : undefined}>
            <div className="row between wrap ns-queue-head" style={{ gap: 'var(--space-2)' }}>
              <span className="row" style={{ gap: 'var(--space-2)' }}>
                <span className="ns-step num" aria-hidden="true">{i + 1}</span>
                <span className="small" style={{ color: 'var(--ink-2)' }}>{lectureTitle(n.lecture_id)}</span>
              </span>
              <div className="row ns-queue-actions" style={{ gap: 'var(--space-1)' }}>
                <button className="icon-btn" aria-label={`تشغيل الملاحظة ${i + 1}`}
                  onClick={() => playRow(i)}><Play size={16} aria-hidden="true" /></button>
                <button className="icon-btn danger" aria-label={`إزالة الملاحظة ${i + 1}`}
                  onClick={() => removeFromSession(i)}><X size={16} aria-hidden="true" /></button>
              </div>
            </div>
            <div className="row wrap" style={{ gap: 'var(--space-2)' }}>
              <strong style={{ fontSize: 'var(--text-md)', fontWeight: 600, lineHeight: 1.4 }}>{n.title || 'ملاحظة بلا عنوان'}</strong>
              <span className="num ns-time-pill">{shortTime(n.start_sec)} – {shortTime(n.end_sec)}</span>
            </div>
            <div className="tags-strip">
              {n.category && <span className="chip ns-cat-chip">{n.category}</span>}
              {(n.tags || []).map(t => <span key={t} className="chip" style={{ minHeight: 'var(--space-6)', paddingInline: 'var(--space-2)', fontSize: 'var(--text-sm)' }}>#{t}</span>)}
            </div>
          </div>)}
        </div> : <div className="ns-state">
          <span className="ns-state-icon" aria-hidden="true"><ListChecks size={22} /></span>
          <span className="ns-state-title">جلسة المراجعة فارغة</span>
          <p className="ns-state-sub">أضف ملاحظات من تبويب «كل الملاحظات» لبناء جلسة مراجعة متسلسلة</p>
        </div>}
      </section>}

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
