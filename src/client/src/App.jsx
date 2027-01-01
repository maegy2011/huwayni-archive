import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, Layers, StickyNote, Upload, Settings as SettingsIcon, Plus, Sun, Moon, Search, PanelLeftClose, PanelLeftOpen, Download, Eye, EyeOff } from 'lucide-react';
import { get, patch, post, url } from './api';
import Library from './screens/Library';
import Lecture from './screens/Lecture';
import SeriesScreen from './screens/SeriesScreen';
import NotesScreen from './screens/NotesScreen';
import Ingest from './screens/Ingest';
import SettingsScreen from './screens/SettingsScreen';
import { SearchOverlay } from './components/Sheets';
import { onColor } from './utils';

/** Rectangular, transparent, theme-aware Kufic wordmark; inherits live olive/brass/ink tokens. */
function BrandLogo() {
  return (
    <svg className="brand-logo" viewBox="0 0 240 136" role="img" aria-label="أرشيف الحويني" preserveAspectRatio="xMidYMid meet">
      <text x="120" y="54" textAnchor="middle" className="brand-logo-top">أَرْشِيف</text>
      <line x1="34" y1="72" x2="206" y2="72" className="brand-logo-rule" />
      <text x="120" y="118" textAnchor="middle" className="brand-logo-main">الْحُوَيْنِي</text>
    </svg>
  );
}

const NAV = [
  { id: 'library', label: 'المكتبة', Icon: BookOpen },
  { id: 'series', label: 'السلاسل', Icon: Layers },
  { id: 'notes', label: 'الملاحظات', Icon: StickyNote },
  { id: 'ingest', label: 'الرفع', Icon: Upload },
  { id: 'settings', label: 'الإعدادات', Icon: SettingsIcon },
];

export default function App() {
  const [route, setRoute] = useState({ screen: 'library', id: null, sec: null });
  const [theme, setTheme] = useState({ mode: 'dark', preset: 'olive_brass', olive: '#5f8a66', brass: '#c59a54', reader: 'medium' });
  const [collapsed, setCollapsed] = useState(false);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [toast, setToast] = useState('');
  const [dirty, setDirty] = useState(0);
  const [locked, setLocked] = useState(false);
  const [lockPass, setLockPass] = useState('');
  const [lockSubmitting, setLockSubmitting] = useState(false);
  const [lockError, setLockError] = useState('');
  const [showLockPass, setShowLockPass] = useState(false);


  const notify = useCallback((msg) => { setToast(msg); setTimeout(() => setToast(''), 4200); }, []);
  const openLecture = useCallback((id, sec = null) => setRoute({ screen: 'lecture', id, sec }), []);
  const go = (screen) => setRoute({ screen, id: null, sec: null });

  useEffect(() => {
    get('/api/health').then(h => setLocked(!!(h.locked && !h.authenticated))).catch(() => {});
    get('/api/settings').then(s => { if (s.theme && Object.keys(s.theme).length) setTheme(t => ({ ...t, ...s.theme })); }).catch(() => {});
  }, []);
  useEffect(() => {
    const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
    const mode = theme.mode === 'system' ? (prefersDark ? 'dark' : 'light') : theme.mode;
    document.documentElement.dataset.theme = mode;
    document.documentElement.dataset.reader = theme.reader || 'medium';
    document.documentElement.style.setProperty('--olive', theme.olive);
    document.documentElement.style.setProperty('--brass', theme.brass);
    document.documentElement.style.setProperty('--on-olive', theme.on_olive || onColor(theme.olive));
    if (theme.on_brass) document.documentElement.style.setProperty('--on-brass', theme.on_brass);
  }, [theme]);
  /* Do not preventDefault() on beforeinstallprompt: let the browser show its native
     install banner directly (calling preventDefault without an immediate prompt()
     triggers "Banner not shown" in Chrome). */
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && searchOpen) { setSearchOpen(false); setQuery(''); return; }
      if (e.key === '/' && !(e.target instanceof Element && e.target.closest('input,textarea,[contenteditable]'))) {
        e.preventDefault(); setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [searchOpen]);

  const toggleMode = () => setTheme(t => ({ ...t, mode: t.mode === 'dark' ? 'light' : 'dark' }));
  const inLecture = route.screen === 'lecture';

  const verifyLock = async (e) => {
    e.preventDefault();
    if (lockSubmitting) return;
    setLockSubmitting(true);
    setLockError('');
    try {
      const r = await post('/api/lock/verify', { passphrase: lockPass });
      if (r?.ok) { setLocked(false); setLockPass(''); setShowLockPass(false); }
      else setLockError(r?.error || 'كلمة المرور غير صحيحة');
    } catch (err) { setLockError(err.message || 'تعذّر التحقق من كلمة المرور'); }
    finally { setLockSubmitting(false); }
  };

  if (locked) return (
    <div className="page lock-screen" style={{ display: 'grid', placeItems: 'center', alignContent: 'center', minHeight: 'calc(100dvh - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px))', paddingBlockEnd: 'var(--space-4)' }}>
      <style>{`@media(max-width:1023.98px){.lock-screen .card{box-shadow:var(--m-folio-shadow);border-block-start:1px solid var(--m-brass-line)}.lock-screen .brand{font-family:var(--font-read);font-weight:700;line-height:1.45}.lock-screen .btn.primary{box-shadow:inset 0 1px 0 color-mix(in oklch,var(--brass) 26%,transparent)}.lock-screen input:focus-visible{outline:2px solid var(--olive);outline-offset:2px}}`}</style>
      <form className="card m-folio" style={{ width: '100%', maxWidth: 380, padding: 'var(--space-5)' }} onSubmit={verifyLock}>
        <div className="brand" style={{ marginBlockEnd: 16, whiteSpace: 'normal', fontSize: 'var(--text-md)', lineHeight: 1.45 }}><BrandLogo /> أرشيف الشيخ أبو إسحاق الحويني – رحمه الله</div>
        <div className="field"><label htmlFor="lock-passphrase">كلمة المرور المحلية</label>
          <div className="row" style={{ gap: 'var(--space-1)' }}>
            <input id="lock-passphrase" type={showLockPass ? 'text' : 'password'} autoFocus autoComplete="current-password"
              value={lockPass} disabled={lockSubmitting} aria-invalid={!!lockError}
              aria-describedby={lockError ? 'lock-error' : undefined}
              onChange={e => { setLockPass(e.target.value); if (lockError) setLockError(''); }} />
            <button className="icon-btn" type="button" onClick={() => setShowLockPass(v => !v)}
              aria-label={showLockPass ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
              title={showLockPass ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}>
              {showLockPass ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
            </button>
          </div>
        </div>
        {lockError && <p id="lock-error" className="small" role="alert" aria-live="assertive"
          style={{ color: 'var(--destructive)', marginBlockEnd: 'var(--space-3)' }}>{lockError}</p>}
        <button className="btn primary" style={{ width: '100%' }} type="submit" disabled={lockSubmitting} aria-busy={lockSubmitting}>
          {lockSubmitting ? 'جارٍ التحقق…' : 'دخول'}
        </button>
      </form>
    </div>
  );

  return (
    <div className={`app-shell ${collapsed ? 'collapsed' : ''}`}>
      <aside className="sidebar" aria-label="القائمة الجانبية">
        <div className="row between" style={{ marginBlockEnd: 12 }}>
          <span className="brand"><BrandLogo />{collapsed ? '' : 'أرشيف الشيخ أبو إسحاق الحويني – رحمه الله'}</span>
          <button className="icon-btn" onClick={() => setCollapsed(c => !c)} title="طيّ القائمة">
            {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
        </div>
        {NAV.map(({ id, label, Icon }) => (
          <button key={id} className={`nav-item ${route.screen === id ? 'active' : ''}`} onClick={() => go(id)} title={label}>
            <Icon size={18} /> {!collapsed && label}
          </button>
        ))}
        <div className="sidebar-foot">
          {!collapsed && <span>التفريغ محلي · TinyASR ar</span>}
          <a className="nav-item" href={url('/api/archive/export')} title="نسخة احتياطية">
            <Download size={16} /> {!collapsed && 'نسخة احتياطية'}
          </a>
        </div>
      </aside>

      <div style={{ minWidth: 0 }}>
        <header className="header">
          <button className="icon-btn" onClick={() => go('library')} title="المكتبة"><BrandLogo /></button>
          <div className="brand" style={{ display: 'none' }}>أرشيف الشيخ أبو إسحاق الحويني – رحمه الله</div>
          <div className="global-search">
            <input value={query} onFocus={() => setSearchOpen(true)} onChange={e => { setQuery(e.target.value); setSearchOpen(true); }}
              aria-label="بحث شامل" />
          </div>
          <div className="header-actions">
            <button className="icon-btn" onClick={toggleMode} title="تبديل ليلي/نهاري">
              {theme.mode === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <button className="icon-btn" onClick={() => go('settings')} title="الإعدادات"><SettingsIcon size={18} /></button>
          </div>
        </header>

        <main>
          {route.screen === 'library' && <Library onOpen={openLecture} refreshKey={dirty} onToast={notify} onDirty={() => setDirty(d => d + 1)} />}
          {route.screen === 'lecture' && <Lecture id={route.id} initialSec={route.sec}
            onBack={() => go('library')} onToast={notify} onDirty={() => setDirty(d => d + 1)} />}
          {route.screen === 'series' && <SeriesScreen onOpen={openLecture} onToast={notify} onDirty={() => setDirty(d => d + 1)} />}
          {route.screen === 'notes' && <NotesScreen onOpen={openLecture} onToast={notify} onDirty={() => setDirty(d => d + 1)} />}
          {route.screen === 'ingest' && <Ingest onOpen={openLecture} onToast={notify} onDirty={() => setDirty(d => d + 1)} />}
          {route.screen === 'settings' && <SettingsScreen theme={theme} setTheme={setTheme} onToast={notify} onDirty={() => setDirty(d => d + 1)} />}
        </main>
      </div>

      {!inLecture && <button className="fab" onClick={() => go('ingest')} title="رفع مادة جديدة" aria-label="رفع مادة جديدة"><Plus size={24} /></button>}
      {!inLecture && <nav className="bottom-nav" aria-label="شريط التنقل">
        {NAV.filter(n => n.id !== 'ingest').map(({ id, label, Icon }) => (
          <button key={id} className={`nav-item ${route.screen === id ? 'active' : ''}`} onClick={() => go(id)}>
            <Icon size={19} /><span>{label}</span>
          </button>
        ))}
      </nav>}

      {searchOpen && <SearchOverlay query={query} onClose={() => setSearchOpen(false)} onOpen={openLecture} />}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
