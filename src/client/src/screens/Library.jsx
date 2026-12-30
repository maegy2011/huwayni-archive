import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { del, get } from '../api';
import LectureCard from '../components/LectureCard';
import ConfirmDialog from '../components/ConfirmDialog';

const isContinuing = (l) => l.last_position_sec > 5 && l.duration_sec - l.last_position_sec > 5;

export default function Library({ onOpen, refreshKey, onToast, onDirty }) {
  const [lectures, setLectures] = useState([]);
  const [series, setSeries] = useState([]);
  const [stats, setStats] = useState(null);
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setError('');
    setLoading(true);
    try {
      const [l, s, st] = await Promise.all([get('/api/lectures'), get('/api/series'), get('/api/stats')]);
      setLectures(Array.isArray(l) ? l : []);
      setSeries(Array.isArray(s) ? s : []);
      setStats(st || null);
    } catch (e) {
      const msg = e.message || 'تعذّر تحميل المكتبة';
      setError(msg);
      onToast?.(msg);
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => { load(); }, [load, refreshKey]);
  useEffect(() => {
    if (filter !== 'all' && filter !== 'continue' && filter !== 'audio' && filter !== 'series:none'
        && !series.some(s => `series:${s.id}` === filter)) setFilter('all');
  }, [series, filter]);

  const seriesIds = useMemo(() => {
    const map = new Map();
    for (const s of series) {
      const ids = new Set((s.items || []).map(i => i.lecture_id));
      for (const id of ids) map.set(id, (map.get(id) || 0) + 1);
    }
    return map;
  }, [series]);

  const filtered = useMemo(() => lectures.filter(l => {
    if (filter === 'continue') return isContinuing(l);
    if (filter === 'audio') return l.media_state === 'audio_only';
    if (filter === 'series:none') return !seriesIds.has(l.id);
    if (filter.startsWith('series:')) {
      const s = series.find(x => `series:${x.id}` === filter);
      return !!s && (s.items || []).some(i => i.lecture_id === l.id);
    }
    return true;
  }), [lectures, filter, series, seriesIds]);

  const rows = useMemo(() => {
    const out = [];
    if (filter === 'series:none') {
      if (filtered.length) out.push(['بدون سلسلة', filtered]);
      return out;
    }
    if (filter.startsWith('series:')) {
      const s = series.find(x => `series:${x.id}` === filter);
      if (s && filtered.length) out.push([s.title, filtered]);
      return out;
    }
    const cont = filtered.filter(isContinuing);
    if (cont.length) out.push(['أكمل الاستماع', cont]);
    const contIds = new Set(cont.map(l => l.id));
    const rest = filtered.filter(l => !contIds.has(l.id));
    const claimed = new Set();
    if (filter === 'all') {
      for (const s of series) {
        const items = rest.filter(l => !claimed.has(l.id) && (s.items || []).some(i => i.lecture_id === l.id));
        if (items.length) {
          items.forEach(l => claimed.add(l.id));
          out.push([s.title, items]);
        }
      }
    }
    const recent = rest.filter(l => !claimed.has(l.id));
    if (recent.length) out.push(['الأحدث', recent]);
    return out;
  }, [filtered, series, filter]);

  const removeLecture = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const r = await del(`/api/lectures/${deleteTarget.id}`, { confirm: 'DELETE' });
      setLectures(prev => prev.filter(l => l.id !== deleteTarget.id));
      setFilter(f => (f.startsWith('series:') && !series.some(s => f === `series:${s.id}`) ? 'all' : f));
      setDeleteTarget(null);
      onToast?.(`حُذفت المادة و${r?.removed_files || 0} ملفات مرتبطة`);
      onDirty?.();
    } catch (e) { onToast?.(e.message || 'تعذّر حذف المادة'); }
    finally { setDeleting(false); }
  };

  return (
    <div className="page">
      <div className="card row wrap between" style={{ marginBlockEnd: 20, gap: 12 }}>
        <div>
          <h1 style={{ fontSize: 'var(--text-xl)', fontWeight: 600 }}>المكتبة</h1>
          <p className="small muted mt-2">{stats ? `${stats.lectures} مادة · ${stats.total_hours} ساعة · ${stats.notes} ملاحظة · ${stats.series} سلسلة` : 'جارٍ التحميل…'}</p>
        </div>
        <span className="seal">✓ تفريغ موثّق دون تعديل المتن</span>
      </div>
      <div className="row wrap" style={{ gap: 8, marginBlockEnd: 20 }}>
        {[['all', 'الكل'], ['continue', 'أكمل الاستماع'], ['audio', 'صوت فقط'], ['series:none', 'بدون سلسلة'],
          ...series.map(s => [`series:${s.id}`, s.title])].map(([k, label]) => (
          <button key={k} className={`chip ${filter === k ? 'active' : ''}`} aria-pressed={filter === k}
            onClick={() => setFilter(k)}>{label}</button>
        ))}
      </div>
      {loading && <div className="card empty">جارٍ تحميل المكتبة…</div>}
      {!loading && error && (
        <div className="card empty">
          <p>{error}</p>
          <button className="btn mt-2" onClick={load}>إعادة المحاولة</button>
        </div>
      )}
      {!loading && !error && rows.map(([title, items]) => (
        <section key={title} style={{ marginBlockEnd: 28 }}>
          <div className="row-head"><h2>{title}</h2><span className="small muted">{items.length} مادة</span></div>
          <div className="row-scroll">{items.map(l => <LectureCard key={l.id} lecture={l} onOpen={onOpen} onDelete={setDeleteTarget} />)}</div>
        </section>
      ))}
      {!loading && !error && !rows.length && (
        <div className="card empty">{lectures.length ? 'لا مواد مطابقة لهذا التصنيف' : 'المكتبة فارغة — ارفع أول مادة صوتية أو مرئية لتبدأ'}</div>
      )}
      <ConfirmDialog
        open={!!deleteTarget}
        danger
        title="حذف المادة نهائياً؟"
        message="سيُحذف المتن الأصلي والمعتمد، وكل الملاحظات، وملفات الصوت والفيديو وملفات التصدير المرتبطة. لا يمكن التراجع."
        details={deleteTarget?.title}
        requireText="حذف"
        confirmLabel="حذف المادة وملفاتها"
        busy={deleting}
        onClose={() => { if (!deleting) setDeleteTarget(null); }}
        onConfirm={removeLecture}
      />
    </div>
  );
}
