import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowUpRight, Check, Clock, Loader2, Pause, Play, RefreshCw, RotateCcw, Search, Square, Trash2, Upload, X } from 'lucide-react';
import { api, get, post, del } from '../api';
import { JOB_LABELS, KIND_LABELS, STATUS_FILTERS, filterJobs, formatJobMessage } from '../jobStatus';
import ConfirmDialog from '../components/ConfirmDialog';
import { toHindiDigits } from '../utils';

const CHUNK = 2 * 1024 * 1024; // 2 MiB resumable chunks
const INGEST_CSS = `
.ing-list{display:flex;flex-direction:column;gap:var(--space-2);min-width:0}
.ing-row{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2) var(--space-3);
  padding:var(--space-3) var(--space-4);background:var(--paper-1);
  border:1px solid var(--sand-line);border-radius:var(--radius-card);min-width:0}
.ing-main{flex:1 1 200px;min-width:0;display:flex;flex-direction:column;gap:var(--space-1)}
.ing-title{font-weight:600;color:var(--ink-1);overflow-wrap:anywhere;line-height:1.4}
.ing-bar{height:var(--space-1);border-radius:var(--radius-pill);background:var(--paper-2);overflow:hidden;width:100%}
.ing-bar-fill{height:100%;background:var(--olive);border-radius:var(--radius-pill);
  transition:width var(--dur-fast) var(--ease-standard)}
.ing-chip{display:inline-flex;align-items:center;gap:var(--space-1);min-height:var(--space-6);
  padding-inline:var(--space-2);border-radius:var(--radius-pill);border:1px solid var(--sand-line-subtle);
  background:var(--paper-0);font-size:var(--text-sm);color:var(--ink-2);white-space:nowrap}
.ing-chip.running,.ing-chip.queued,.ing-chip.uploading,.ing-chip.pending,.ing-chip.paused{color:var(--olive);
  border-color:color-mix(in oklch,var(--olive) 40%,transparent)}
.ing-chip.done{color:var(--seal);border-color:color-mix(in oklch,var(--seal) 40%,transparent)}
.ing-chip.error,.ing-chip.cancelled{color:var(--destructive);border-color:color-mix(in oklch,var(--destructive) 40%,transparent)}
.ing-row .btn{min-height:var(--space-8)}
.ing-filters{display:flex;flex-direction:column;gap:var(--space-2);padding:var(--space-3);
  background:var(--paper-1);border:1px solid var(--sand-line);border-radius:var(--radius-card);
  margin-block-end:var(--space-3)}
.ing-chips{display:flex;gap:var(--space-2);overflow-x:auto;overscroll-behavior-inline:contain;
  scrollbar-width:thin;padding-block-end:var(--space-1)}
.ing-chips .chip{flex:0 0 auto;min-height:var(--space-8)}
.ing-search{flex:1 1 180px}.ing-kind{flex:0 1 140px}.ing-sort{flex:0 1 150px}
.ing-row-actions{flex:0 0 auto}
@media(min-width:641px) and (max-width:1023.98px){
  .ing-chips .chip,.ing-row .btn{min-height:44px}
}
@media(max-width:640px){
  .ing-row{gap:var(--space-3);padding:var(--space-3)}
  .ing-row .btn,.ing-chips .chip{min-height:calc(var(--space-10) + var(--space-1))}
  .ing-filters{padding:var(--space-3)}
  .ing-chip{white-space:normal;max-width:100%;overflow-wrap:anywhere}
  .ing-search,.ing-kind,.ing-sort{flex:1 1 100%}
  .ing-chips{scroll-snap-type:x proximity}
  .ing-chips .chip{scroll-snap-align:start;max-width:min(220px,72vw);white-space:normal}
}
@media(max-width:480px){
  .ing-main{flex:1 1 100%}
  .ing-chip{white-space:normal;max-width:100%;overflow-wrap:anywhere}
  .ing-row-actions{flex:1 1 100%;justify-content:flex-start;gap:var(--space-2);
    padding-block-start:var(--space-3);border-block-start:1px solid var(--sand-line-subtle)}
  .ing-row-actions .btn{flex:1 1 auto}
}
@media(max-height:480px){
  .ing-filters{gap:var(--space-2);padding:var(--space-2)}
  .ing-row{gap:var(--space-2);padding:var(--space-2) var(--space-3)}
  .ing-row-actions{padding-block-start:var(--space-2)}
}
/* ── Upload folio + capacity ledger + queue rows ── */
@media(max-width:1023.98px){
  .ing-screen{--ing-h1-size:var(--text-2xl);--ing-h1-weight:700;gap:var(--space-4)}
  .ing-h1{line-height:1.3;padding-block-end:var(--space-2);
    border-block-end:1px solid var(--m-brass-line)}
  .ing-filters{background:var(--paper-0);border-color:var(--sand-line-strong);
    box-shadow:var(--m-well-shadow)}
  .ing-chips .chip.active{border-color:var(--brass)}
  .ing-row{background:var(--paper-1);border-block-start-color:var(--m-brass-line);
    box-shadow:var(--m-folio-shadow)}
  .ing-bar{background:var(--paper-0);border:1px solid var(--sand-line-subtle);
    box-shadow:var(--m-well-shadow)}
  .ing-bar-fill{background:linear-gradient(90deg,var(--olive),
    color-mix(in oklch,var(--brass) 45%,var(--olive)))}
  .ing-chip{border-color:var(--m-brass-line);background:var(--paper-0)}
  .ing-row-actions{border-block-start-color:var(--m-brass-line)}
  .ing-search input,.ing-kind select,.ing-sort select{background:var(--paper-0);
    box-shadow:var(--m-well-shadow)}
}
@media(max-width:480px){
  .ing-screen{--ing-h1-size:var(--text-xl)}
}
`;

function StatusIcon({ status }) {
  if (status === 'done') return <Check size={13} aria-hidden="true" />;
  if (status === 'error' || status === 'cancelled') return <AlertCircle size={13} aria-hidden="true" />;
  if (status === 'running' || status === 'uploading') return <Loader2 size={13} aria-hidden="true" />;
  if (status === 'paused') return <Pause size={13} aria-hidden="true" />;
  return <Clock size={13} aria-hidden="true" />;
}

export default function Ingest({ onOpen, onToast, onDirty }) {
  const [items, setItems] = useState([]); // upload queue: {key, file, uploadId, lectureId, received, status, error}
  const [jobs, setJobs] = useState([]);
  const [queueInfo, setQueueInfo] = useState(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [kindFilter, setKindFilter] = useState('all');
  const [sort, setSort] = useState('queue');
  const [search, setSearch] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [busyKey, setBusyKey] = useState('');
  const inputRef = useRef(null);
  const pausedRef = useRef(new Set());
  const cancelledRef = useRef(new Set());
  const busyKeyRef = useRef('');
  const workingRef = useRef(false);
  const itemsRef = useRef([]);
  itemsRef.current = items;

  const updateItem = useCallback((key, patch) => {
    setItems(prev => prev.map(it => (it.key === key ? { ...it, ...patch } : it)));
  }, []);

  const refresh = useCallback(async () => {
    try {
      const [j, q] = await Promise.all([get('/api/jobs'), get('/api/queue')]);
      setJobs(j); setQueueInfo(q);
    } catch {}
  }, []);

  useEffect(() => { refresh(); }, [refresh]);
  const active = jobs.some(j => j.status === 'running' || j.status === 'queued' || j.status === 'paused');
  useEffect(() => {
    const t = setInterval(refresh, active ? 2000 : 8000);
    return () => clearInterval(t);
  }, [active, refresh]);

  const pump = useCallback(async (item) => {
    const f = item.file;
    let offset = item.received || 0;
    while (offset < f.size && !pausedRef.current.has(item.key) && !cancelledRef.current.has(item.key)) {
      const blob = f.slice(offset, Math.min(f.size, offset + CHUNK));
      const r = await api(`/api/uploads/${item.uploadId}/chunk?offset=${offset}`, { method: 'PUT', body: blob, raw: true });
      if (cancelledRef.current.has(item.key)) return;
      const next = Number(r?.received);
      /* Monotonic progress: a stalled server response must not spin forever. */
      if (!Number.isFinite(next) || next <= offset || next > f.size) {
        throw new Error('توقّف الرفع: لم يتقدّم الخادم');
      }
      offset = next;
      updateItem(item.key, { received: offset });
    }
    if (cancelledRef.current.has(item.key)) return;
    if (offset < f.size) { updateItem(item.key, { status: 'paused' }); return; }
    const done = await post(`/api/uploads/${item.uploadId}/complete`, {});
    if (cancelledRef.current.has(item.key)) return;
    updateItem(item.key, { received: f.size, status: 'queued', lectureId: done.lectureId });
    onToast?.(`أُضيف للطابور: ${f.name}`);
    onDirty?.();
    refresh();
  }, [onToast, onDirty, refresh, updateItem]);

  /* Sequential upload worker: files are selected together, uploaded one by one;
     the server runs up to ASR_CONCURRENCY transcription sessions in parallel. */
  const processQueue = useCallback(async () => {
    if (workingRef.current) return;
    workingRef.current = true;
    try {
      while (true) {
        const next = itemsRef.current.find(it =>
          it.status === 'pending' || (it.status === 'paused' && !pausedRef.current.has(it.key)));
        if (!next) break;
        pausedRef.current.delete(next.key);
        let cur = next;
        if (!cur.uploadId) {
          try {
            const init = await post('/api/uploads/init', {
              filename: cur.file.name, total_size: cur.file.size, mime: cur.file.type,
            });
            cur = { ...cur, uploadId: init.id, status: 'uploading' };
            updateItem(cur.key, { uploadId: init.id, status: 'uploading' });
          } catch (e) {
            updateItem(cur.key, { status: 'error', error: e.message });
            continue;
          }
        }
        try { await pump(cur); }
        catch (e) { updateItem(cur.key, { status: 'error', error: e.message }); }
      }
    } finally { workingRef.current = false; }
  }, [pump, updateItem]);
  useEffect(() => { processQueue(); }, [items, processQueue]);

  const addFiles = (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setItems(prev => [...prev, ...files.map((file, i) => ({
      key: `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 8)}`,
      file, received: 0, status: 'pending',
    }))]);
    if (inputRef.current) inputRef.current.value = '';
  };
  const pauseItem = (key) => { pausedRef.current.add(key); updateItem(key, { status: 'paused' }); };
  const resumeItem = (key) => { pausedRef.current.delete(key); updateItem(key, { status: 'pending' }); };
  const cancelItem = async (item) => {
    if (cancelledRef.current.has(item.key)) return;
    cancelledRef.current.add(item.key);
    pausedRef.current.add(item.key);
    if (item.uploadId) { try { await del(`/api/uploads/${item.uploadId}`); } catch {} }
    setItems(prev => prev.filter(it => it.key !== item.key));
    setCancelTarget(null);
  };
  const requestCancel = (item) => {
    if (item.received > 0 || item.uploadId) setCancelTarget(item);
    else cancelItem(item);
  };

  /* Single-flight guard so double-clicks cannot send duplicate job actions. */
  const runGuarded = async (key, fn) => {
    if (busyKeyRef.current) return;
    busyKeyRef.current = key;
    setBusyKey(key);
    try { await fn(); }
    finally { busyKeyRef.current = ''; setBusyKey(''); }
  };
  const jobAction = (id, action, msg) => runGuarded(`${action}:${id}`, async () => {
    try { await post(`/api/jobs/${id}/${action}`, {}); onToast?.(msg); await refresh(); }
    catch (e) { onToast?.(e.message); }
  });
  const retryJob = (job) => {
    if (!job.lecture_id || busyKeyRef.current) return;
    return runGuarded(`retry:${job.id}`, async () => {
      try {
        await post(`/api/lectures/${job.lecture_id}/retranscribe`, { start_sec: 0, end_sec: null });
        onToast?.('أُعيدت المادة إلى طابور التفريغ');
        await refresh();
      } catch (e) { onToast?.(e.message); }
    });
  };
  const confirmDelete = () => {
    if (!deleteTarget) return;
    return runGuarded(`delete:${deleteTarget.id}`, async () => {
      try {
        await del(`/api/jobs/${deleteTarget.id}`, { confirm: 'DELETE' });
        setItems(prev => prev.filter(it => it.lectureId !== deleteTarget.id));
        onToast?.('حُذفت العملية من الطابور');
        setDeleteTarget(null);
        await refresh();
      } catch (e) { onToast?.(e.message); }
    });
  };

  const jobByLecture = new Map(jobs.map(j => [j.lecture_id, j]));
  const visibleJobs = filterJobs(jobs, { status: statusFilter, kind: kindFilter, q: search, sort });

  return (
    <div className="page ing-screen" style={{ maxWidth: 820 }}>
      <style>{INGEST_CSS}</style>
      <h1 className="ing-h1 m-display" style={{ fontSize: 'var(--ing-h1-size,var(--text-xl))',
        fontWeight: 'var(--ing-h1-weight,600)', marginBlockEnd: 16 }}>الرفع وطابور التفريغ</h1>
      <div className="card" style={{ marginBlockEnd: 20 }}>
        <input ref={inputRef} type="file" accept="audio/*,video/*" multiple hidden onChange={e => addFiles(e.target.files)} />
        <button className="btn primary" style={{ width: '100%' }} onClick={() => inputRef.current?.click()}>
          <Upload size={16} /> اختر ملفاً أو عدة ملفات صوتية/مرئية
        </button>
        <p className="small muted mt-2">تُرفع الملفات تباعاً، وتُفرَّغ عدة مواد في جلسات متوازية حتى {toHindiDigits(queueInfo?.max_concurrency || 2)} جلسات معاً · رفع مجزّأ قابل للاستئناف بلا حد لحجم الملف.</p>
        {queueInfo && <div className="row wrap mt-2" style={{ gap: 6 }}>
          <span className="chip">جلسات نشطة: <span className="num">{toHindiDigits(queueInfo.active)}</span> / {toHindiDigits(queueInfo.max_concurrency)}</span>
          <span className="chip">في الانتظار: <span className="num">{toHindiDigits(queueInfo.queued)}</span></span>
          <span className="chip">متوقف: <span className="num">{toHindiDigits(queueInfo.paused)}</span></span>
          <span className="chip">ذاكرة حرة: <span className="num">{toHindiDigits(queueInfo.free_mb)}</span> MB</span>
        </div>}
        {items.length > 0 && <div className="ing-list mt-4">
          {items.map(it => {
            const job = jobByLecture.get(it.lectureId);
            const pct = it.status === 'pending' ? 0
              : it.file.size ? Math.round(it.received / it.file.size * 100) : 0;
            const progress = job ? Math.round((job.progress || 0) * 100) : pct;
            const label = job ? JOB_LABELS[job.status] || job.status
              : it.status === 'error' ? 'فشل الرفع'
                : it.status === 'paused' ? 'متوقف مؤقتاً'
                  : it.status === 'uploading' ? 'جارٍ الرفع'
                    : 'بانتظار الرفع';
            const st = job?.status || (it.status === 'error' ? 'error' : it.status);
            return <div key={it.key} className="ing-row">
              <div className="ing-main">
                <div className="row wrap between" style={{ gap: 'var(--space-2)' }}>
                  <span className="ing-title">{it.file.name}</span>
                  <span className="num small">{toHindiDigits(progress)}٪</span>
                </div>
                <div className="ing-bar"><div className="ing-bar-fill" style={{ width: `${progress}%` }} /></div>
                <span className={`ing-chip ${st}`}><StatusIcon status={st} /> {label}
                  {job ? ` · ${formatJobMessage(job)}` : ''}</span>
                {it.error && <span className="small" style={{ color: 'var(--destructive)' }}>{it.error}</span>}
              </div>
              <div className="row ing-row-actions" style={{ gap: 6 }}>
                {it.status === 'uploading' && <button className="btn sm" onClick={() => pauseItem(it.key)}><Pause size={13} /> إيقاف</button>}
                {it.status === 'paused' && <button className="btn sm" onClick={() => resumeItem(it.key)}><Play size={13} /> استئناف</button>}
                {job?.status === 'done' && <button className="btn sm" onClick={() => onOpen?.(job.lecture_id)}><ArrowUpRight size={13} /> فتح</button>}
                <button className="btn sm danger" onClick={() => requestCancel(it)}><X size={13} /> إزالة</button>
              </div>
            </div>;
          })}
        </div>}
      </div>

      <div className="row wrap between m-section-head" style={{ marginBlockEnd: 10 }}>
        <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 600, margin: 0 }}>
          كل العمليات <span className="small muted">· {toHindiDigits(visibleJobs.length)} من {toHindiDigits(jobs.length)}</span>
        </h2>
        <button className="btn sm" onClick={refresh}><RefreshCw size={13} /> تحديث</button>
      </div>

      <div className="ing-filters">
        <div className="ing-chips" role="group" aria-label="تصفية حسب الحالة">
          {STATUS_FILTERS.map(f => <button key={f.id} className={`chip ${statusFilter === f.id ? 'active' : ''}`}
            onClick={() => setStatusFilter(f.id)} aria-pressed={statusFilter === f.id}>{f.label}</button>)}
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <label className="field ing-search" style={{ margin: 0 }}>
            <span className="small muted">بحث في العمليات</span>
            <span className="row" style={{ gap: 6 }}>
              <Search size={14} aria-hidden="true" />
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder="اسم المادة، رسالة، حالة…" aria-label="بحث في العمليات" />
            </span>
          </label>
          <label className="field ing-kind" style={{ margin: 0 }}>
            <span className="small muted">النوع</span>
            <select value={kindFilter} onChange={e => setKindFilter(e.target.value)} aria-label="تصفية حسب النوع">
              <option value="all">كل الأنواع</option>
              <option value="transcribe">تفريغ</option>
              <option value="retranscribe">إعادة تفريغ</option>
            </select>
          </label>
          <label className="field ing-sort" style={{ margin: 0 }}>
            <span className="small muted">الترتيب</span>
            <select value={sort} onChange={e => setSort(e.target.value)} aria-label="ترتيب العمليات">
              <option value="queue">الطابور (نشط أولاً)</option>
              <option value="newest">الأحدث</option>
              <option value="oldest">الأقدم</option>
              <option value="progress">الأعلى تقدّماً</option>
              <option value="title">اسم المادة</option>
            </select>
          </label>
        </div>
      </div>

      <div className="ing-list">
        {visibleJobs.map(j => {
          const pct = Math.round((j.progress || 0) * 100);
          const isLive = ['queued', 'running', 'paused'].includes(j.status);
          return <div key={j.id} className="ing-row">
            <div className="ing-main">
              <div className="row wrap between" style={{ gap: 'var(--space-2)' }}>
                <span className="ing-title">{j.lecture_title || 'مادة بلا عنوان'}</span>
                <span className="num small">{toHindiDigits(pct)}٪</span>
              </div>
              <div className="ing-bar"><div className="ing-bar-fill" style={{ width: `${pct}%` }} /></div>
              <div className="row wrap" style={{ gap: 6 }}>
                <span className={`ing-chip ${j.status}`}><StatusIcon status={j.status} /> {JOB_LABELS[j.status] || j.status}</span>
                <span className="ing-chip">{KIND_LABELS[j.kind] || j.kind}</span>
                {j.status === 'queued' && <span className="small muted">الدور {toHindiDigits(jobs.filter(q => q.status === 'queued').findIndex(q => q.id === j.id) + 1)}</span>}
              </div>
              <span className="small muted" style={{ color: j.status === 'error' || j.status === 'cancelled' ? 'var(--destructive)' : undefined }}>
                {formatJobMessage(j)}
              </span>
            </div>
            <div className="row wrap ing-row-actions" style={{ gap: 6 }}>
              {(j.status === 'queued' || j.status === 'running') &&
                <button className="btn sm" disabled={!!busyKey} onClick={() => jobAction(j.id, 'pause', 'أُوقفت المهمة مؤقتاً')}><Pause size={13} /> إيقاف مؤقت</button>}
              {j.status === 'paused' &&
                <button className="btn sm" disabled={!!busyKey} onClick={() => jobAction(j.id, 'resume', 'استُؤنفت المهمة')}><Play size={13} /> استئناف</button>}
              {isLive &&
                <button className="btn sm danger" disabled={!!busyKey} onClick={() => jobAction(j.id, 'stop', 'أُلغيت المهمة')}><Square size={13} /> إيقاف</button>}
              {(j.status === 'error' || j.status === 'cancelled') && j.lecture_id &&
                <button className="btn sm" disabled={!!busyKey} onClick={() => retryJob(j)}><RotateCcw size={13} /> إعادة</button>}
              {j.lecture_id && <button className="btn sm" onClick={() => onOpen?.(j.lecture_id)}><ArrowUpRight size={13} /> المادة</button>}
              <button className="btn sm danger" title="حذف العملية" aria-label="حذف العملية"
                disabled={!!busyKey} onClick={() => setDeleteTarget(j)}><Trash2 size={13} /></button>
            </div>
          </div>;
        })}
        {!visibleJobs.length && <p className="empty">لا عمليات مطابقة</p>}
      </div>

      {deleteTarget && <ConfirmDialog open title="حذف العملية" danger confirmLabel="حذف"
        message={`هل تريد حذف عملية «${deleteTarget.lecture_title || deleteTarget.id}» من الطابور؟ لا تُحذف المادة ولا ملفاتها، تُحذف العملية فقط.`}
        busy={busyKey === `delete:${deleteTarget.id}`}
        onClose={() => { if (!busyKey) setDeleteTarget(null); }} onConfirm={confirmDelete} />}
      {cancelTarget && <ConfirmDialog open title="إزالة الملف الجاري رفعه؟" danger confirmLabel="إزالة وإلغاء الرفع"
        message={`رُفع ${toHindiDigits(Math.round((cancelTarget.received || 0) / 1024 / 1024 * 10) / 10)} ميغابايت (${toHindiDigits(cancelTarget.file.size ? Math.round(cancelTarget.received / cancelTarget.file.size * 100) : 0)}٪) من «${cancelTarget.file.name}». سيُحذف الجزء المرفوع ولا يمكن استئنافه.`}
        onClose={() => setCancelTarget(null)} onConfirm={() => cancelItem(cancelTarget)} />}
    </div>
  );
}
