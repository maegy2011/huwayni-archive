import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BookOpen, Filter, RefreshCw } from 'lucide-react';
import { del, get } from '../api';
import LectureCard from '../components/LectureCard';
import ConfirmDialog from '../components/ConfirmDialog';

const isContinuing = (l) => l.last_position_sec > 5 && l.duration_sec - l.last_position_sec > 5;

/** Scoped layout rules: tokens only, no theme.css edits. Unlayered so they extend @layer components. */
const LIBRARY_CSS = `
.lib-screen{--lib-touch:calc(var(--space-10) + var(--space-1));--lib-card-min:380px;--lib-card-max:540px;
  display:flex;flex-direction:column;gap:var(--space-6);max-width:100%;min-width:0}
@media(min-width:1024px){.lib-screen{--lib-card-max:580px}}
.lib-head{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:var(--space-4);
  padding-block-end:var(--space-4);border-block-end:1px solid var(--sand-line-subtle);min-width:0}
.lib-title-wrap{display:flex;flex-direction:column;gap:var(--space-1);min-width:0;flex:1 1 var(--space-12)}
.lib-kicker{display:inline-flex;align-items:center;gap:var(--space-2);font-size:var(--text-sm);font-weight:500;color:var(--ink-2)}
.lib-kicker::before{content:'';width:var(--space-4);height:1px;background:var(--brass);flex:0 0 auto}
.lib-head h1{font-size:var(--text-2xl);font-weight:600;line-height:1.4;color:var(--ink-1)}
.lib-sub{font-size:var(--text-sm);color:var(--ink-2);line-height:var(--leading-reading);max-width:var(--measure)}
.lib-seal.seal{align-self:flex-start;display:inline-flex;align-items:center;gap:var(--space-2);
  padding:var(--space-2) var(--space-3);border:1px solid color-mix(in oklch,var(--seal) 35%,transparent);
  border-radius:var(--radius-pill);background:color-mix(in oklch,var(--seal) 10%,transparent);
  font-size:var(--text-sm);font-weight:500;max-width:100%;overflow-wrap:anywhere}
.lib-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));background:var(--paper-1);
  border:1px solid var(--sand-line);border-radius:var(--radius-card);overflow:hidden;max-width:100%;min-width:0}
.lib-stat{display:flex;flex-direction:column;gap:var(--space-1);padding:var(--space-3) var(--space-4);
  border-inline-end:1px solid var(--sand-line-subtle);min-width:0}
.lib-stat:last-child{border-inline-end:0}
.lib-stat-value{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--space-1);min-width:0;
  font-size:var(--text-xl);font-weight:600;line-height:1.3;color:var(--ink-1)}
.lib-stat-value .num{color:var(--olive);font-size:var(--text-xl);font-weight:600}
.lib-stat-unit{font-size:var(--text-sm);font-weight:500;color:var(--ink-2)}
.lib-stat-label{font-size:var(--text-sm);color:var(--ink-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lib-filters{display:flex;align-items:center;gap:var(--space-2);width:100%;max-width:100%;padding:var(--space-2);
  background:var(--paper-1);border:1px solid var(--sand-line);border-radius:var(--radius-card);
  overflow-x:auto;overscroll-behavior-inline:contain;-webkit-overflow-scrolling:touch;scrollbar-width:thin}
.lib-filters .lib-filter{flex:0 0 auto;display:inline-flex;align-items:center;gap:var(--space-2);
  min-height:var(--lib-touch);max-width:min(260px,72vw);padding-inline:var(--space-4);
  border:1px solid transparent;border-radius:var(--radius-pill);background:transparent;
  color:var(--ink-2);font-weight:500;white-space:nowrap;
  transition:background var(--dur-fast) var(--ease-standard),color var(--dur-fast),border-color var(--dur-fast)}
.lib-filters .lib-filter:hover{background:var(--paper-2);color:var(--ink-1)}
.lib-filters .lib-filter.active{color:var(--olive);border-color:color-mix(in oklch,var(--olive) 45%,transparent);
  background:color-mix(in oklch,var(--olive) 14%,transparent);font-weight:600}
.lib-filter-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lib-filter-count{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;
  min-width:var(--space-5);min-height:var(--space-5);padding-inline:var(--space-1);
  border-radius:var(--radius-pill);border:1px solid var(--sand-line-subtle);background:var(--paper-0);
  font-size:var(--text-sm);color:inherit;direction:ltr;unicode-bidi:isolate}
.lib-sections{display:flex;flex-direction:column;gap:var(--space-8);min-width:0;max-width:100%}
.lib-section{display:flex;flex-direction:column;gap:var(--space-3);min-width:0;max-width:100%}
.lib-section-head{display:flex;align-items:center;gap:var(--space-3);min-width:0;max-width:100%}
.lib-section-title{display:inline-flex;align-items:center;gap:var(--space-3);flex:0 0 auto;min-width:0;
  font-size:var(--text-xl);font-weight:600;line-height:1.4;color:var(--ink-1)}
.lib-section-title::before{content:'';width:var(--space-1);height:var(--space-6);border-radius:var(--radius-pill);
  background:var(--brass);flex:0 0 auto}
.lib-section-rule{flex:1 1 auto;height:1px;min-width:var(--space-4);background:var(--sand-line-subtle)}
.lib-section-count{flex:0 0 auto;font-size:var(--text-sm);color:var(--ink-2);white-space:nowrap}
.lib-row-scroll.row-scroll{grid-auto-columns:minmax(min(100%,var(--lib-card-min)),min(100%,var(--lib-card-max)));
  gap:var(--space-5);padding-block-end:var(--space-3)}
.lib-state{display:flex;flex-direction:column;align-items:center;gap:var(--space-3);
  padding:var(--space-10) var(--space-5);text-align:center;background:var(--paper-1);
  border:1px solid var(--sand-line);border-radius:var(--radius-card);
  max-width:var(--measure);width:100%;margin-inline:auto}
.lib-state-icon{width:var(--space-12);height:var(--space-12);border-radius:var(--radius-pill);display:grid;place-items:center;
  color:var(--olive);background:color-mix(in oklch,var(--olive) 12%,transparent);
  border:1px solid color-mix(in oklch,var(--olive) 28%,transparent);flex:0 0 auto}
.lib-state-title{font-size:var(--text-md);font-weight:600;color:var(--ink-1);line-height:1.5;max-width:100%}
.lib-state-sub{font-size:var(--text-sm);color:var(--ink-2);line-height:var(--leading-reading);max-width:var(--measure)}
.lib-alert{border-color:color-mix(in oklch,var(--destructive) 35%,transparent)}
.lib-alert .btn{min-height:var(--lib-touch)}
.lib-alert .lib-state-icon{color:var(--destructive);background:color-mix(in oklch,var(--destructive) 14%,transparent);
  border-color:color-mix(in oklch,var(--destructive) 32%,transparent)}
.lib-skeletons{display:grid;grid-auto-flow:column;gap:var(--space-5);overflow:hidden;max-width:100%;
  grid-auto-columns:minmax(min(100%,var(--lib-card-min)),min(100%,var(--lib-card-max)))}
.lib-skeleton{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:var(--space-4);padding:var(--space-4);
  background:var(--paper-1);border:1px solid var(--sand-line);border-radius:var(--radius-card);min-width:0}
.lib-skel-cover{aspect-ratio:3/4;border-radius:var(--radius-control);background:var(--paper-2);
  border:1px solid var(--sand-line-subtle)}
.lib-skel-lines{display:flex;flex-direction:column;justify-content:center;gap:var(--space-3);min-width:0}
.lib-skel-line{height:var(--space-3);border-radius:var(--radius-pill);background:var(--paper-2);
  border:1px solid var(--sand-line-subtle)}
/* Wide row cards: portrait cover sleeve beside the content column, stacking below 640px. */
.lecture-card.lc-card{scroll-snap-align:start;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);
  gap:var(--space-4);padding:var(--space-4);min-height:0;
  transition:border-color var(--dur-fast) var(--ease-standard),background var(--dur-fast) var(--ease-standard)}
.lecture-card.lc-card:hover{border-color:color-mix(in oklch,var(--olive) 45%,var(--sand-line-strong));
  background:color-mix(in oklch,var(--olive) 4%,var(--paper-1))}
.lecture-card.lc-card:focus-visible{border-color:var(--olive)}
.lecture-card.lc-card .cover-frame.lc-cover{height:100%;min-height:0;aspect-ratio:auto;
  border-color:var(--sand-line);box-shadow:inset 0 0 0 1px color-mix(in oklch,var(--brass) 22%,transparent)}
.lc-body{display:flex;flex-direction:column;gap:var(--space-3);min-width:0;min-height:0}
.lc-top{display:flex;align-items:center;justify-content:space-between;gap:var(--space-2);min-width:0}
.lc-meta{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2);font-size:var(--text-sm);color:var(--ink-2);min-width:0}
.lc-state-icon{color:var(--olive);flex:0 0 auto}
.lc-cat{color:var(--ink-1);font-weight:500;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lc-actions{display:flex;align-items:center;gap:var(--space-1);flex:0 0 auto}
.lc-play{display:inline-grid;place-items:center;flex:0 0 auto;min-width:var(--space-10);min-height:var(--space-10);
  border-radius:var(--radius-pill);background:var(--olive);color:var(--on-olive)}
.lc-del{min-width:var(--space-10);min-height:var(--space-10);border-radius:var(--radius-pill);color:var(--destructive)}
.lc-del:hover{background:color-mix(in oklch,var(--destructive) 14%,transparent);color:var(--destructive)}
.lc-text{display:flex;flex-direction:column;gap:var(--space-2);min-width:0}
.lecture-card.lc-card .lc-title{font-size:var(--text-lg);font-weight:600;line-height:1.4;color:var(--ink-1);
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.lecture-card.lc-card .lc-desc{color:var(--ink-2);font-size:var(--text-sm);line-height:1.6;
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.lc-foot{display:flex;flex-direction:column;gap:var(--space-2);margin-block-start:auto;
  padding-block-start:var(--space-3);border-block-start:1px solid var(--sand-line-subtle);min-width:0}
.lc-notes-count{display:inline-flex;align-items:center;gap:var(--space-2);font-size:var(--text-sm);color:var(--ink-2)}
.lc-note-dot{width:var(--space-2);height:var(--space-2);border-radius:var(--radius-pill);flex:0 0 auto;
  background:var(--brass);box-shadow:0 0 0 2px color-mix(in oklch,var(--brass) 25%,transparent)}
.lc-sanad .sanad{height:var(--space-2)}
.lc-sanad .sanad-note{box-shadow:0 0 0 2px color-mix(in oklch,var(--brass) 25%,transparent)}
.lc-tags.tags-strip{gap:var(--space-2);padding-block-end:var(--space-1)}
.lc-tags.tags-strip .chip{min-height:var(--space-6);padding-inline:var(--space-2);font-size:var(--text-sm);
  color:var(--ink-2);border-color:var(--sand-line-subtle);background:var(--paper-0)}
.lc-resume{display:inline-flex;align-items:center;gap:var(--space-1);flex:0 0 auto;
  min-height:var(--space-6);padding-inline:var(--space-2);border-radius:var(--radius-pill);
  border:1px solid color-mix(in oklch,var(--olive) 32%,transparent);
  background:color-mix(in oklch,var(--olive) 10%,transparent);color:var(--olive);font-size:var(--text-sm);white-space:nowrap}
.lc-transcript{display:flex;flex-direction:column;gap:var(--space-1);padding-block-start:var(--space-2);
  border-block-start:1px solid var(--sand-line-subtle);width:100%}
.lc-status-chip{display:inline-flex;align-items:center;gap:var(--space-1);min-height:var(--space-6);
  padding-inline:var(--space-2);border-radius:var(--radius-pill);border:1px solid var(--sand-line-subtle);
  background:var(--paper-0);font-size:var(--text-sm);color:var(--ink-2);white-space:nowrap}
.lc-status-chip.active{color:var(--olive);border-color:color-mix(in oklch,var(--olive) 38%,transparent)}
.lc-status-chip.error{color:var(--destructive);border-color:color-mix(in oklch,var(--destructive) 38%,transparent)}
.lc-bar{height:var(--space-1);border-radius:var(--radius-pill);background:var(--paper-2);overflow:hidden}
.lc-bar-fill{height:100%;background:var(--olive);border-radius:var(--radius-pill)}
@media(max-width:640px){
  .lib-screen{gap:var(--space-4)}
  .lib-head{gap:var(--space-2);padding-block-end:var(--space-3)}
  .lib-sub{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .lib-stats{grid-template-columns:repeat(2,minmax(0,1fr))}
  .lib-stat:nth-child(even){border-inline-end:0}
  .lib-stat:nth-child(-n+2){border-block-end:1px solid var(--sand-line-subtle)}
  .lib-filters{padding:var(--space-2);scroll-snap-type:x proximity}
  .lib-filters .lib-filter{scroll-snap-align:start}
  .lib-skeleton{grid-template-columns:minmax(0,1fr)}
  .lib-skel-cover{aspect-ratio:21/9}
  .lecture-card.lc-card{grid-template-columns:minmax(0,1fr);gap:var(--space-3)}
  .lecture-card.lc-card .cover-frame.lc-cover{aspect-ratio:21/9;height:auto;max-height:calc(var(--space-12) * 2)}
  .lecture-card.lc-card .lc-title{font-size:var(--text-md)}
}
@media(max-width:480px){
  .lib-head h1{font-size:var(--text-xl)}
  .lib-seal.seal{font-size:var(--text-sm);line-height:1.45}
  .lib-stat{padding:var(--space-3);gap:0}
  .lib-stat-value,.lib-stat-value .num{font-size:var(--text-lg)}
  .lib-stat-label{white-space:normal;line-height:1.35}
  .lib-filters .lib-filter{max-width:min(220px,72vw)}
  .lib-section-title{font-size:var(--text-lg)}
  .lib-sections{gap:var(--space-6)}
  .lib-state{padding:var(--space-8) var(--space-4)}
  .lc-top{gap:var(--space-1)}
  .lc-meta{gap:var(--space-1) var(--space-2);flex:1 1 auto}
  .lc-tags.tags-strip .chip,.lc-resume,.lc-status-chip{min-height:var(--space-6)}
}
@media(max-height:480px){
  .lib-state{padding:var(--space-5)}
  .lecture-card.lc-card .cover-frame.lc-cover{max-height:var(--space-12)}
  .lib-head{padding-block-end:var(--space-2)}
}
/* ── «مخطوطة السند»: editorial masthead + stat ledger + inset footer well ── */
@media(max-width:1023.98px){
  .lib-screen{gap:var(--space-5)}
  .lib-head{gap:var(--space-3);padding-block-end:var(--space-4);
    border-block-end:1px solid var(--m-brass-line)}
  .lib-head h1{font-weight:700;line-height:1.3}
  .lib-seal.seal{border-radius:var(--radius-control);border-color:var(--m-brass-line);
    background:var(--m-brass-wash);color:var(--ink-1);padding:var(--space-2) var(--space-3)}
  .lib-stats{background:var(--paper-0);border-color:var(--sand-line-strong);
    box-shadow:var(--m-well-shadow)}
  .lib-stat{border-inline-end-color:var(--m-brass-line)}
  .lib-filters{background:var(--paper-0);border-color:var(--sand-line-strong);
    box-shadow:var(--m-well-shadow)}
  .lib-filters .lib-filter.active{border-color:var(--brass)}
  .lib-section-title{font-family:var(--font-read);font-weight:700}
  .lib-section-title::before{width:var(--space-1)}
  .lecture-card.lc-card{border-block-start-color:var(--m-brass-line);
    box-shadow:var(--m-folio-shadow)}
  .lecture-card.lc-card .cover-frame.lc-cover{
    box-shadow:inset 0 0 0 1px color-mix(in oklch,var(--brass) 34%,transparent),
      inset 0 -28px 34px -28px oklch(0 0 0 / .55)}
  .lc-play{border:1px solid color-mix(in oklch,var(--brass) 55%,transparent)}
  .lecture-card.lc-card .lc-sanad{margin-block-start:var(--space-2);padding:var(--space-2)}
  .lc-foot{background:var(--paper-0);border:1px solid var(--sand-line-subtle);
    border-block-start-color:var(--m-brass-line);border-radius:var(--radius-control);
    box-shadow:var(--m-well-shadow);padding:var(--space-3)}
  .lc-status-chip{border-color:var(--m-brass-line)}
  .lib-state,.lib-skeleton{background:var(--paper-0);box-shadow:var(--m-well-shadow)}
  .lib-state{border-color:var(--m-brass-line)}
}
@media(max-width:480px){
  .lc-foot{padding:var(--space-2)}
}
`;

const STAT_CARDS = [
  ['lectures', 'مادة'],
  ['total_hours', 'ساعة'],
  ['notes', 'ملاحظة'],
  ['series', 'سلسلة'],
];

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
  /* Live status on cards while any lecture is queued or transcribing. */
  const hasActive = lectures.some(l => l.transcript_status === 'queued' || l.transcript_status === 'transcribing');
  useEffect(() => {
    if (!hasActive) return;
    const t = setInterval(async () => {
      try { setLectures(await get('/api/lectures')); } catch {}
    }, 3000);
    return () => clearInterval(t);
  }, [hasActive]);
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

  const filterCounts = useMemo(() => {
    const counts = {
      all: lectures.length,
      continue: lectures.filter(isContinuing).length,
      audio: lectures.filter(l => l.media_state === 'audio_only').length,
      'series:none': lectures.filter(l => !seriesIds.has(l.id)).length,
    };
    for (const s of series) {
      counts[`series:${s.id}`] = new Set((s.items || []).map(i => i.lecture_id)).size;
    }
    return counts;
  }, [lectures, series, seriesIds]);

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
    <div className="page lib-screen">
      <style>{LIBRARY_CSS}</style>

      <header className="lib-head">
        <div className="lib-title-wrap">
          <span className="lib-kicker">مكتبة علم بمنطق السند</span>
          <h1 className="m-display">المكتبة</h1>
          <p className="lib-sub">محاضرات وخطب مرتّبة في صفوف واسعة، مع شريط السند وملاحظات موثّقة</p>
        </div>
        <span className="lib-seal seal">✓ تفريغ موثّق دون تعديل المتن</span>
      </header>

      <div className="lib-stats" role="status" aria-live="polite" aria-busy={!stats}
        aria-label={stats ? 'إحصاءات المكتبة' : 'جارٍ تحميل الإحصاءات…'}>
        {STAT_CARDS.map(([key, unit]) => (
          <div key={key} className="lib-stat">
            <div className="lib-stat-value"><span className="num">{stats ? stats[key] : '—'}</span><span className="lib-stat-unit">{unit}</span></div>
            <span className="lib-stat-label">{key === 'lectures' ? 'المواد المحفوظة' : key === 'total_hours' ? 'ساعات الاستماع' : key === 'notes' ? 'الملاحظات' : 'السلاسل'}</span>
          </div>
        ))}
      </div>

      <nav className="lib-filters" aria-label="تصنيفات المكتبة">
        {[['all', 'الكل'], ['continue', 'أكمل الاستماع'], ['audio', 'صوت فقط'], ['series:none', 'بدون سلسلة'],
          ...series.map(s => [`series:${s.id}`, s.title])].map(([k, label]) => (
          <button key={k} className={`chip lib-filter ${filter === k ? 'active' : ''}`} aria-pressed={filter === k}
            onClick={() => setFilter(k)}>
            <span className="lib-filter-label">{label}</span>
            <span className="lib-filter-count num">{filterCounts[k] ?? 0}</span>
          </button>
        ))}
      </nav>

      {loading && <section className="lib-section" role="status" aria-live="polite">
        <span className="small" style={{ color: 'var(--ink-2)' }}>جارٍ تحميل المكتبة…</span>
        <div className="lib-skeletons" aria-hidden="true">
          {[0, 1].map(i => <div key={i} className="lib-skeleton">
            <div className="lib-skel-cover" />
            <div className="lib-skel-lines">
              <div className="lib-skel-line" style={{ width: '38%' }} />
              <div className="lib-skel-line" style={{ width: '88%', height: 'var(--space-4)' }} />
              <div className="lib-skel-line" style={{ width: '66%' }} />
              <div className="lib-skel-line" style={{ width: '100%' }} />
            </div>
          </div>)}
        </div>
      </section>}

      {!loading && error && (
        <section className="lib-state lib-alert" role="alert">
          <span className="lib-state-icon" aria-hidden="true"><AlertTriangle size={20} /></span>
          <span className="lib-state-title">تعذّر تحميل المكتبة</span>
          <p className="lib-state-sub">{error}</p>
          <button className="btn" onClick={load}><RefreshCw size={16} aria-hidden="true" /> إعادة المحاولة</button>
        </section>
      )}

      {!loading && !error && <div className="lib-sections">
        {rows.map(([title, items]) => (
          <section key={title} className="lib-section" aria-label={title}>
            <div className="lib-section-head">
              <h2 className="lib-section-title">{title}</h2>
              <span className="lib-section-rule" aria-hidden="true" />
              <span className="lib-section-count"><span className="num">{items.length}</span> مادة</span>
            </div>
            <div className="row-scroll lib-row-scroll">{items.map(l => <LectureCard key={l.id} lecture={l} onOpen={onOpen} onDelete={setDeleteTarget} />)}</div>
          </section>
        ))}
      </div>}

      {!loading && !error && !rows.length && (
        <section className="lib-state">
          <span className="lib-state-icon" aria-hidden="true">
            {lectures.length ? <Filter size={22} /> : <BookOpen size={22} />}
          </span>
          <span className="lib-state-title">{lectures.length ? 'لا مواد مطابقة لهذا التصنيف' : 'المكتبة فارغة — ارفع أول مادة صوتية أو مرئية لتبدأ'}</span>
          <p className="lib-state-sub">{lectures.length ? 'جرّب تصنيفاً آخر من شريط الفلاتر، أو أزل التحديد الحالي لعرض كل المواد.' : 'أضف مادة من زر الرفع لتبدأ ببناء أرشيفك وملاحظاتك المرتبطة بشريط السند.'}</p>
        </section>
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
