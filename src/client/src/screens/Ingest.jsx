import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowUpRight, Check, Clock, Loader2, Pause, Play, RefreshCw, RotateCcw, Upload, X } from 'lucide-react';
import { api, get, post, del } from '../api';
import { JOB_LABELS, KIND_LABELS, formatJobMessage, orderQueue } from '../jobStatus';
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
.ing-chip.running,.ing-chip.queued,.ing-chip.uploading,.ing-chip.pending{color:var(--olive);
  border-color:color-mix(in oklch,var(--olive) 40%,transparent)}
.ing-chip.done{color:var(--seal);border-color:color-mix(in oklch,var(--seal) 40%,transparent)}
.ing-chip.error{color:var(--destructive);border-color:color-mix(in oklch,var(--destructive) 40%,transparent)}
.ing-row .btn{min-height:var(--space-8)}
`;

function StatusIcon({ status }) {
  if (status === 'done') return <Check size={13} aria-hidden="true" />;
  if (status === 'error') return <AlertCircle size={13} aria-hidden="true" />;
  if (status === 'running' || status === 'uploading') return <Loader2 size={13} aria-hidden="true" />;
  return <Clock size={13} aria-hidden="true" />;
}

export default function Ingest({ onOpen, onToast, onDirty }) {
  const [items, setItems] = useState([]); // upload queue: {key, file, uploadId, lectureId, received, status, error}
  const [jobs, setJobs] = useState([]);

  const inputRef = useRef(null);
  const pausedRef = useRef(new Set());
  const workingRef = useRef(false);
  const itemsRef = useRef([]);
  itemsRef.current = items;

  const updateItem = useCallback((key, patch) => {
    setItems(prev => prev.map(it => (it.key === key ? { ...it, ...patch } : it)));
  }, []);

  const refreshJobs = useCallback(async () => {
    try { setJobs(await get('/api/jobs')); } catch {}
  }, []);

  useEffect(() => { refreshJobs(); }, [refreshJobs]);
  const active = jobs.some(j => j.status === 'running' || j.status === 'queued');
  useEffect(() => {
    const t = setInterval(refreshJobs, active ? 2000 : 8000);
    return () => clearInterval(t);
  }, [active, refreshJobs]);

  const pump = useCallback(async (item) => {
    const f = item.file;
    let offset = item.received || 0;
    while (offset < f.size && !pausedRef.current.has(item.key)) {
      const blob = f.slice(offset, Math.min(f.size, offset + CHUNK));
      const r = await api(`/api/uploads/${item.uploadId}/chunk?offset=${offset}`, { method: 'PUT', body: blob, raw: true });
      offset = r.received;
      updateItem(item.key, { received: offset });
    }
    if (offset < f.size) { updateItem(item.key, { status: 'paused' }); return; }
    const done = await post(`/api/uploads/${item.uploadId}/complete`, {});
    updateItem(item.key, { received: f.size, status: 'queued', lectureId: done.lectureId });
    onToast?.(`أُضيف للطابور: ${f.name}`);
    onDirty?.();
    refreshJobs();
  }, [onToast, onDirty, refreshJobs, updateItem]);

  /* Sequential upload worker: files are selected together, uploaded one by one;
     the server enqueues each transcription on its single ASR worker. */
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
    pausedRef.current.add(item.key);
    if (item.uploadId) { try { await del(`/api/uploads/${item.uploadId}`); } catch {} }
    setItems(prev => prev.filter(it => it.key !== item.key));
  };

  const retryJob = async (job) => {
    if (!job.lecture_id) return;
    try {
      await post(`/api/lectures/${job.lecture_id}/retranscribe`, { start_sec: 0, end_sec: null });
      onToast?.('أُعيدت المادة إلى طابور التفريغ');
      await refreshJobs();
    } catch (e) { onToast?.(e.message); }
  };

  const jobByLecture = new Map(jobs.map(j => [j.lecture_id, j]));
  const orderedJobs = orderQueue(jobs);
  const queuedCount = jobs.filter(j => j.status === 'queued').length;
  const runningCount = jobs.filter(j => j.status === 'running').length;

  return (
    <div className="page" style={{ maxWidth: 760 }}>
      <style>{INGEST_CSS}</style>
      <h1 style={{ fontSize: 'var(--text-xl)', fontWeight: 600, marginBlockEnd: 16 }}>الرفع وطابور التفريغ</h1>
      <div className="card" style={{ marginBlockEnd: 20 }}>
        <input ref={inputRef} type="file" accept="audio/*,video/*" multiple hidden onChange={e => addFiles(e.target.files)} />
        <button className="btn primary" style={{ width: '100%' }} onClick={() => inputRef.current?.click()}>
          <Upload size={16} /> اختر ملفاً أو عدة ملفات صوتية/مرئية
        </button>
        <p className="small muted mt-2">تُرفع الملفات تباعاً، ويُنشأ لكل مادة تفريغ تلقائياً في طابور واحد · رفع مجزّأ قابل للاستئناف بلا حد أقصى لحجم الملف.</p>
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
              <div className="row" style={{ gap: 6 }}>
                {it.status === 'uploading' && <button className="btn sm" onClick={() => pauseItem(it.key)}><Pause size={13} /> إيقاف</button>}
                {it.status === 'paused' && <button className="btn sm" onClick={() => resumeItem(it.key)}><Play size={13} /> استئناف</button>}
                {job?.status === 'done' && <button className="btn sm" onClick={() => onOpen?.(job.lecture_id)}><ArrowUpRight size={13} /> فتح</button>}
                <button className="btn sm danger" onClick={() => cancelItem(it)}><X size={13} /> إزالة</button>
              </div>
            </div>;
          })}
        </div>}
      </div>

      <div className="row wrap between" style={{ marginBlockEnd: 10 }}>
        <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 600, margin: 0 }}>
          طابور التفريغ <span className="small muted">· {toHindiDigits(jobs.length)} مهمة</span>
        </h2>
        <button className="btn sm" onClick={refreshJobs}>
          <RefreshCw size={13} /> تحديث
        </button>
      </div>
      {(runningCount > 0 || queuedCount > 0) && <p className="small muted" style={{ marginBlockEnd: 10 }}>
        {runningCount ? `${toHindiDigits(runningCount)} قيد التفريغ` : ''}
        {runningCount && queuedCount ? ' · ' : ''}
        {queuedCount ? `${toHindiDigits(queuedCount)} في الانتظار` : ''} — تُنفَّذ المهام واحداً تلو الآخر حفاظاً على الذاكرة.
      </p>}
      <div className="ing-list">
        {orderedJobs.map(j => {
          const pct = Math.round((j.progress || 0) * 100);
          const label = JOB_LABELS[j.status] || j.status;
          return <div key={j.id} className="ing-row">
            <div className="ing-main">
              <div className="row wrap between" style={{ gap: 'var(--space-2)' }}>
                <span className="ing-title">{j.lecture_title || 'مادة بلا عنوان'}</span>
                <span className="num small">{toHindiDigits(pct)}٪</span>
              </div>
              <div className="ing-bar"><div className="ing-bar-fill" style={{ width: `${pct}%` }} /></div>
              <div className="row wrap" style={{ gap: 6 }}>
                <span className={`ing-chip ${j.status}`}><StatusIcon status={j.status} /> {label}</span>
                <span className="ing-chip">{KIND_LABELS[j.kind] || j.kind}</span>
                {j.status === 'queued' && <span className="small muted">الدور {toHindiDigits(jobs.filter(q => q.status === 'queued').findIndex(q => q.id === j.id) + 1)}</span>}
              </div>
              <span className="small muted" style={{ color: j.status === 'error' ? 'var(--destructive)' : undefined }}>
                {formatJobMessage(j)}
              </span>
            </div>
            <div className="row" style={{ gap: 6 }}>
              {j.lecture_id && <button className="btn sm" onClick={() => onOpen?.(j.lecture_id)}><ArrowUpRight size={13} /> المادة</button>}
              {j.status === 'error' && j.lecture_id && <button className="btn sm" onClick={() => retryJob(j)}><RotateCcw size={13} /> إعادة</button>}
            </div>
          </div>;
        })}
        {!jobs.length && <p className="empty">لا مهام حالياً</p>}
      </div>
    </div>
  );
}
