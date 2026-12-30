import React, { useEffect, useRef, useState } from 'react';
import { Upload, Pause, Play, X, Check } from 'lucide-react';
import { api, get, post, put, del } from '../api';

const CHUNK = 2 * 1024 * 1024; // 2 MiB resumable chunks
export default function Ingest({ onOpen, onToast, onDirty }) {
  const [file, setFile] = useState(null);
  const [state, setState] = useState(null); // {id, received, total_size, status}
  const [jobs, setJobs] = useState([]);
  const paused = useRef(false);
  const inputRef = useRef(null);

  useEffect(() => { get('/api/jobs').then(setJobs).catch(() => {}); }, []);
  useEffect(() => { const t = setInterval(() => get('/api/jobs').then(setJobs).catch(() => {}), 4000); return () => clearInterval(t); }, []);

  const pump = async (f, up, startAt) => {
    let offset = startAt;
    while (offset < f.size && !paused.current) {
      const blob = f.slice(offset, Math.min(f.size, offset + CHUNK));
      const r = await api(`/api/uploads/${up.id}/chunk?offset=${offset}`, { method: 'PUT', body: blob, raw: true });
      offset = r.received;
      setState(s => ({ ...s, received: r.received }));
    }
    if (offset >= f.size) {
      const done = await post(`/api/uploads/${up.id}/complete`, {});
      setState({ ...up, received: f.size, status: 'done' });
      onToast?.('بدأ التفريغ والتنسيق في الخلفية');
      onDirty?.();
      get('/api/jobs').then(setJobs).catch(() => {});
      setTimeout(() => onOpen(done.lectureId), 3000);
    }
  };
  const start = async (f) => {
    if (!f) return;
    paused.current = false;
    setFile(f);
    const init = await post('/api/uploads/init', { filename: f.name, total_size: f.size, mime: f.type });
    const up = { ...init, status: 'open', received: 0 };
    setState(up);
    await pump(f, up, 0);
  };
  const resume = async () => {
    if (!file || !state?.id || paused.current === false) return;
    paused.current = false;
    await pump(file, state, state.received);
  };
  const cancel = async () => {
    paused.current = true;
    if (state?.id) await del(`/api/uploads/${state.id}`);
    setState(null); setFile(null);
  };
  const pct = state?.total_size ? Math.round(state.received / state.total_size * 100) : 0;

  return (
    <div className="page" style={{ maxWidth: 760 }}>
      <h1 style={{ fontSize: 'var(--text-xl)', fontWeight: 600, marginBlockEnd: 16 }}>الرفع والطابور</h1>
      <div className="card" style={{ marginBlockEnd: 20 }}>
        <input ref={inputRef} type="file" accept="audio/*,video/*" hidden onChange={e => start(e.target.files?.[0])} />
        <button className="btn primary" style={{ width: '100%' }} onClick={() => inputRef.current?.click()}>
          <Upload size={16} /> اختر ملفاً صوتياً أو مرئياً
        </button>
        <p className="small muted mt-2">رفع مجزّأ قابل للاستئناف بلا حد أقصى لحجم الملف · يُستخرج الصوت بـ Opus ويُحفظ مع التفريغ.</p>
        {state && <div className="mt-4">
          <div className="row wrap between small"><span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{file?.name}</span><span className="num">{pct}%</span></div>
          <div className="sanad mt-2"><div className="sanad-fill" style={{ width: `${pct}%` }} /></div>
          <div className="row wrap mt-2" style={{ gap: 8 }}>
            <button className="btn sm" onClick={() => { paused.current = true; }}><Pause size={13} /> إيقاف مؤقت</button>
            <button className="btn sm" onClick={resume}><Play size={13} /> استئناف</button>
            <button className="btn sm danger" onClick={cancel}><X size={13} /> إلغاء</button>
          </div>
        </div>}
      </div>
      <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 600, marginBlockEnd: 10 }}>حالة المهام</h2>
      <div style={{ display: 'grid', gap: 8 }}>
        {jobs.map(j => <div key={j.id} className="card row wrap between">
          <div style={{ minWidth: 0, flex: '1 1 140px' }}><strong>{j.kind}</strong> <span className="small muted">· {j.message || j.status}</span>
            {j.error && <p className="small" style={{ color: 'var(--destructive)' }}>{j.error}</p>}</div>
          <div className="row"><span className="num small">{Math.round(j.progress * 100)}%</span>
            {j.status === 'done' ? <Check size={16} style={{ color: 'var(--seal)' }} /> : null}</div>
        </div>)}
        {!jobs.length && <p className="empty">لا مهام حالياً</p>}
      </div>
    </div>
  );
}
