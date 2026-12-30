import React, { useEffect, useMemo, useState } from 'react';
import { del, get } from '../api';
import LectureCard from '../components/LectureCard';
import ConfirmDialog from '../components/ConfirmDialog';
import { hms } from '../utils';

export default function Library({ onOpen, refreshKey, onToast, onDirty }) {
  const [lectures, setLectures] = useState([]);
  const [series, setSeries] = useState([]);
  const [stats, setStats] = useState(null);
  const [filter, setFilter] = useState('all');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  useEffect(() => {
    Promise.all([get('/api/lectures'), get('/api/series'), get('/api/stats')])
      .then(([l, s, st]) => { setLectures(l); setSeries(s); setStats(st); }).catch(() => {});
  }, [refreshKey]);

  const filtered = useMemo(() => lectures.filter(l => {
    if (filter === 'continue') return l.last_position_sec > 5 && l.duration_sec - l.last_position_sec > 5;
    if (filter === 'audio') return l.media_state === 'audio_only';
    if (filter.startsWith('series:')) return series.find(s => s.id === filter.slice(7))?.items.some(i => i.lecture_id === l.id);
    return true;
  }), [lectures, filter, series]);

  const rows = useMemo(() => {
    const out = [];
    const cont = filtered.filter(l => l.last_position_sec > 5 && l.duration_sec - l.last_position_sec > 5);
    if (cont.length) out.push(['أكمل الاستماع', cont]);
    const recent = filtered.filter(l => !cont.includes(l));
    if (recent.length) out.push(['الأحدث', recent]);
    for (const s of series) {
      const items = filtered.filter(l => s.items.some(i => i.lecture_id === l.id) && !cont.includes(l) && !recent.includes(l) || (s.items.some(i => i.lecture_id === l.id) && filter === `series:${s.id}`));
      if (items.length && filter === 'all') out.push([s.title, items]);
    }
    if (filter === 'series:none') out.push(['بدون سلسلة', filtered.filter(l => !series.some(s => s.items.some(i => i.lecture_id === l.id)))]);
    return out;
  }, [filtered, series, filter]);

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
          <button key={k} className={`chip ${filter === k ? 'active' : ''}`} onClick={() => setFilter(k)}>{label}</button>
        ))}
      </div>
      {rows.map(([title, items]) => (
        <section key={title} style={{ marginBlockEnd: 28 }}>
          <div className="row-head"><h2>{title}</h2><span className="small muted">{items.length} مادة</span></div>
          <div className="row-scroll">{items.map(l => <LectureCard key={l.id} lecture={l} onOpen={id => onOpen(id)} onDelete={setDeleteTarget} />)}</div>
        </section>
      ))}
      {!rows.length && <div className="card empty">المكتبة فارغة — ارفع أول مادة صوتية أو مرئية لتبدأ</div>}
      <ConfirmDialog
        open={!!deleteTarget}
        danger
        title="حذف المادة نهائياً؟"
        message="سيُحذف المتن الأصلي والمعتمد، وكل الملاحظات، وملفات الصوت والفيديو وملفات التصدير المرتبطة. لا يمكن التراجع."
        details={deleteTarget?.title}
        requireText="حذف"
        confirmLabel="حذف المادة وملفاتها"
        busy={deleting}
        onClose={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget || deleting) return;
          setDeleting(true);
          try {
            const r = await del(`/api/lectures/${deleteTarget.id}`, { confirm: 'DELETE' });
            onToast?.(`حُذفت المادة و${r.removed_files || 0} ملفات مرتبطة`);
            setDeleteTarget(null); onDirty?.();
          } catch (e) { onToast?.(e.message); }
          finally { setDeleting(false); }
        }}
      />
    </div>
  );
}
