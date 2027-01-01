import React, { useEffect, useRef, useState } from 'react';
import { KeyRound, RefreshCw, PlugZap, Download, Upload, Palette, Lock, ImagePlus, Trash2 } from 'lucide-react';
import { api, get, put, patch, del, sendBlob, url } from '../api';
import ConfirmDialog from '../components/ConfirmDialog';
import CoverImage from '../components/CoverImage';
import { PRESETS, contrastRatio, hexToRgb, onColor } from '../utils';

const MAX_SHEIKH_IMAGE_BYTES = 20 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const TEXT_AA_RATIO = 4.5;
const DARK_PAPER_RGB = [28, 26, 22];
const LIGHT_PAPER_RGB = [250, 248, 243];
/** Match App's resolved theme so 'system' uses the actual paper, not the dark fallback. */
const resolvedMode = (mode) => mode === 'system'
  ? (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
  : (mode === 'light' ? 'light' : 'dark');
const paperForMode = (mode) => resolvedMode(mode) === 'light' ? LIGHT_PAPER_RGB : DARK_PAPER_RGB;
/** Nudge a preset accent along its hue axis until it meets WCAG AA text contrast. */
const ensureTextContrast = (hex, paper, minRatio = TEXT_AA_RATIO) => {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  if (contrastRatio(rgb, paper) >= minRatio) return hex;
  const target = paper[0] > 128 ? [0, 0, 0] : [255, 255, 255];
  for (let step = 1; step <= 100; step++) {
    const t = step / 100;
    const mix = rgb.map((v, i) => Math.round(v + (target[i] - v) * t));
    if (contrastRatio(mix, paper) >= minRatio) {
      return '#' + mix.map(v => v.toString(16).padStart(2, '0')).join('');
    }
  }
  return null;
};

/** Scoped layout rules: tokens only, no theme.css edits. Unlayered so they extend @layer components. */
const SETTINGS_CSS = `
.stg-screen{--stg-touch:calc(var(--space-10) + var(--space-1));--stg-max:calc(var(--measure) * 1.5);
  --stg-list-max:calc(var(--space-12) * 5);--stg-preset-min:calc(var(--space-10) * 3);
  --stg-swatch-min:calc(var(--space-10) * 4);--stg-tile-min:calc(var(--space-10) * 5);
  --stg-action-min:calc(var(--space-10) * 5);
  display:flex;flex-direction:column;gap:var(--space-5);max-width:var(--stg-max);
  width:100%;margin-inline:auto;min-width:0}
.stg-head{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:var(--space-3);
  padding-block-end:var(--space-4);border-block-end:1px solid var(--sand-line-subtle);min-width:0}
.stg-title-wrap{display:flex;flex-direction:column;gap:var(--space-1);min-width:0;flex:1 1 var(--space-12)}
.stg-kicker{display:inline-flex;align-items:center;gap:var(--space-2);font-size:var(--text-sm);
  font-weight:500;color:var(--ink-2)}
.stg-kicker::before{content:'';width:var(--space-4);height:1px;background:var(--brass);flex:0 0 auto}
.stg-head h1{font-size:var(--text-2xl);font-weight:600;line-height:1.4;color:var(--ink-1)}
.stg-sub{font-size:var(--text-sm);color:var(--ink-2);line-height:var(--leading-reading);max-width:var(--measure)}
.stg-stack{display:flex;flex-direction:column;gap:var(--space-5);min-width:0;max-width:100%}
.stg-card{padding:var(--space-5);display:flex;flex-direction:column;gap:var(--space-4);min-width:0;max-width:100%}
.stg-card-head{display:flex;align-items:flex-start;gap:var(--space-3);padding-block-end:var(--space-4);
  border-block-end:1px solid var(--sand-line-subtle);min-width:0}
.stg-card-icon{display:inline-grid;place-items:center;flex:0 0 auto;width:var(--space-10);height:var(--space-10);
  border-radius:var(--radius-pill);color:var(--olive);background:color-mix(in oklch,var(--olive) 12%,transparent);
  border:1px solid color-mix(in oklch,var(--olive) 28%,transparent)}
.stg-card-title-wrap{display:flex;flex-direction:column;gap:var(--space-2);min-width:0;flex:1 1 var(--space-12)}
.stg-card-title{display:inline-flex;align-items:center;gap:var(--space-3);font-size:var(--text-xl);
  font-weight:600;line-height:1.4;color:var(--ink-1);max-width:100%}
.stg-card-title::before{content:'';width:var(--space-1);height:var(--space-6);border-radius:var(--radius-pill);
  background:var(--brass);flex:0 0 auto}
.stg-card-desc{font-size:var(--text-sm);color:var(--ink-2);line-height:var(--leading-reading);max-width:var(--measure)}
.stg-card-body{display:flex;flex-direction:column;gap:var(--space-4);min-width:0;max-width:100%}
.stg-block{display:flex;flex-direction:column;gap:var(--space-3);padding:var(--space-4);min-width:0;max-width:100%;
  background:var(--paper-0);border:1px solid var(--sand-line-subtle);border-radius:var(--radius-control)}
.stg-block-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--space-2);min-width:0}
.stg-block-label{display:inline-flex;align-items:center;gap:var(--space-2);font-size:var(--text-sm);
  font-weight:600;color:var(--ink-1);min-width:0;overflow-wrap:anywhere}
.stg-block-label::before{content:'';width:var(--space-3);height:1px;background:var(--brass);flex:0 0 auto}
.stg-hint{font-size:var(--text-sm);color:var(--ink-2);line-height:var(--leading-reading);max-width:var(--measure)}
.stg-note{display:flex;padding:var(--space-3) var(--space-4);min-width:0;max-width:100%;
  background:var(--paper-0);border:1px solid var(--sand-line-subtle);
  border-inline-start:var(--space-1) solid var(--brass);border-radius:var(--radius-control);
  font-size:var(--text-sm);color:var(--ink-2);line-height:var(--leading-reading)}
.stg-count-pill,.stg-status-pill{display:inline-flex;align-items:center;gap:var(--space-1);
  min-height:var(--space-6);padding-inline:var(--space-2);border-radius:var(--radius-pill);
  border:1px solid var(--sand-line);background:var(--paper-1);
  font-size:var(--text-sm);color:var(--ink-2);white-space:nowrap;max-width:100%}
.stg-status-pill.on{color:var(--olive);border-color:color-mix(in oklch,var(--olive) 42%,transparent);
  background:color-mix(in oklch,var(--olive) 12%,transparent);font-weight:500}
.stg-card .field{margin-block-end:0;gap:var(--space-2)}
.stg-card .field label{color:var(--ink-2)}
.stg-card .btn,.stg-card .chip,.stg-card .icon-btn{min-height:var(--stg-touch)}
.stg-card .btn.sm{min-height:var(--stg-touch);padding-inline:var(--space-4)}
.stg-card input:not([type=color]):not([type=file]){min-height:var(--stg-touch)}
.stg-card input[type=file]{min-height:var(--stg-touch);max-width:100%;padding:var(--space-2) var(--space-3);
  background:var(--paper-0);border:1px solid var(--sand-line);border-radius:var(--radius-control);
  font-size:var(--text-sm);color:var(--ink-1)}
.stg-row{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2);min-width:0;max-width:100%}
.stg-row-grow{flex:1 1 calc(var(--space-10) * 4);min-width:0}
.stg-choice-row{display:flex;flex-wrap:wrap;gap:var(--space-2);min-width:0;max-width:100%}
.stg-choice-row .chip{flex:1 1 auto;padding-inline:var(--space-4);color:var(--ink-1);font-weight:500}
.stg-choice-row .chip.active{font-weight:600}
.stg-preset-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,var(--stg-preset-min)),1fr));
  gap:var(--space-2);min-width:0;max-width:100%}
.stg-preset{width:100%;justify-content:flex-start;padding-inline:var(--space-3);color:var(--ink-1);font-weight:500}
.stg-preset.active{font-weight:600}
.stg-swatch-pair{display:inline-flex;align-items:center;gap:var(--space-1);flex:0 0 auto}
.stg-swatch-dot{width:var(--space-3);height:var(--space-3);border-radius:var(--radius-pill);flex:0 0 auto;
  border:1px solid var(--sand-line-subtle)}
.stg-custom-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,var(--stg-swatch-min)),1fr));
  gap:var(--space-4);min-width:0;max-width:100%}
.stg-swatch{display:flex;flex-direction:column;gap:var(--space-2);min-width:0}
.stg-swatch label,.stg-swatch-label{font-size:var(--text-sm);font-weight:500;color:var(--ink-2)}
.stg-color-input{width:100%;min-height:var(--stg-touch);padding:var(--space-1);background:var(--paper-0);
  border:1px solid var(--sand-line);border-radius:var(--radius-control);cursor:pointer}
.stg-swatch-value{font-size:var(--text-sm);color:var(--ink-2);direction:ltr;unicode-bidi:isolate}
.stg-model-trigger{display:inline-flex;align-items:center;justify-content:space-between;gap:var(--space-3);
  flex:1 1 calc(var(--space-10) * 4);min-height:var(--stg-touch);padding-inline:var(--space-4);
  border:1px solid var(--sand-line);border-radius:var(--radius-control);background:var(--paper-1);
  color:var(--ink-1);font-size:var(--text-sm);font-weight:500;text-align:start;overflow-wrap:anywhere}
.stg-model-trigger:hover{border-color:var(--olive);color:var(--olive)}
.stg-model-trigger .stg-chevron{flex:0 0 auto;color:var(--ink-2)}
.stg-model-search{display:flex;flex-direction:column;gap:var(--space-2);min-width:0;max-width:100%}
.stg-model-list{display:flex;flex-direction:column;gap:var(--space-1);padding:var(--space-2);
  max-height:min(var(--stg-list-max),40dvh);overflow-y:auto;overscroll-behavior:contain;
  background:var(--paper-1);border:1px solid var(--sand-line);border-radius:var(--radius-control);min-width:0}
.stg-model-option{display:flex;align-items:center;justify-content:space-between;gap:var(--space-2);
  width:100%;min-height:var(--stg-touch);padding:var(--space-2) var(--space-3);text-align:start;
  border:1px solid transparent;border-radius:var(--radius-control);color:var(--ink-1);
  font-size:var(--text-sm);line-height:1.5;white-space:normal;overflow-wrap:anywhere}
.stg-model-option:hover{background:color-mix(in oklch,var(--olive) 12%,transparent);color:var(--olive)}
.stg-model-option.active{color:var(--olive);border-color:color-mix(in oklch,var(--olive) 45%,transparent);
  background:color-mix(in oklch,var(--olive) 14%,transparent);font-weight:600}
.stg-model-option.manual{margin-block-start:var(--space-1);border-style:dashed;
  border-color:color-mix(in oklch,var(--brass) 45%,var(--sand-line));color:var(--ink-1)}
.stg-model-check{color:var(--olive);flex:0 0 auto}
.stg-test-row{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-3);min-width:0;max-width:100%}
.stg-test{display:inline-flex;align-items:center;gap:var(--space-2);min-height:var(--stg-touch);
  max-width:100%;padding:var(--space-2) var(--space-3);border-radius:var(--radius-control);
  font-size:var(--text-sm);line-height:1.5;overflow-wrap:anywhere}
.stg-test.ok{color:var(--seal);border:1px solid color-mix(in oklch,var(--seal) 35%,transparent);
  background:color-mix(in oklch,var(--seal) 10%,transparent)}
.stg-test.bad{color:var(--destructive);border:1px solid color-mix(in oklch,var(--destructive) 35%,transparent);
  background:color-mix(in oklch,var(--destructive) 10%,transparent)}
.stg-actions{display:flex;flex-wrap:wrap;gap:var(--space-3);min-width:0;max-width:100%}
.stg-actions .btn{flex:1 1 var(--stg-action-min)}
.stg-sheikh-form{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2);min-width:0;max-width:100%}
.stg-sheikh-form input{flex:1 1 calc(var(--space-10) * 3);min-width:0}
.stg-sheikh-form input[type=file]{flex:1 1 calc(var(--space-10) * 4)}
.stg-sheikh-form .btn{flex:0 0 auto}
.stg-gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,var(--stg-tile-min)),1fr));
  gap:var(--space-2);min-width:0;max-width:100%}
.stg-tile{display:flex;align-items:center;gap:var(--space-3);min-height:var(--space-12);min-width:0;
  padding:var(--space-2);background:var(--paper-0);border:1px solid var(--sand-line-subtle);
  border-radius:var(--radius-control)}
.stg-tile-cover{width:var(--stg-touch);height:var(--stg-touch);border-radius:var(--radius-control);
  object-fit:cover;flex:0 0 auto;border:1px solid var(--sand-line-subtle)}
.stg-tile-name{flex:1 1 auto;min-width:0;font-size:var(--text-sm);font-weight:500;color:var(--ink-1);
  overflow-wrap:anywhere}
.stg-tile-actions{flex:0 0 auto;display:flex;align-items:center;gap:var(--space-1)}
.stg-state{display:flex;flex-direction:column;align-items:center;gap:var(--space-3);
  padding:var(--space-8) var(--space-5);text-align:center;background:var(--paper-0);
  border:1px dashed var(--sand-line-strong);border-radius:var(--radius-control);
  max-width:var(--measure);width:100%;margin-inline:auto}
.stg-state-icon{width:var(--space-12);height:var(--space-12);border-radius:var(--radius-pill);
  display:grid;place-items:center;color:var(--olive);background:color-mix(in oklch,var(--olive) 12%,transparent);
  border:1px solid color-mix(in oklch,var(--olive) 28%,transparent);flex:0 0 auto}
.stg-state-title{font-size:var(--text-md);font-weight:600;color:var(--ink-1)}
.stg-state-sub{font-size:var(--text-sm);color:var(--ink-2);line-height:var(--leading-reading);max-width:var(--measure)}
.stg-lock-row{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2);min-width:0;max-width:100%}
.stg-lock-row input{flex:1 1 calc(var(--space-10) * 4);min-width:0}
@media(max-width:480px){
  .stg-head{gap:var(--space-2);padding-block-end:var(--space-3)}
  .stg-head h1{font-size:var(--text-xl)}
  .stg-card{padding:var(--space-4);gap:var(--space-3)}
  .stg-card-head{padding-block-end:var(--space-3)}
  .stg-card-title{font-size:var(--text-lg)}
  .stg-block{padding:var(--space-3)}
  .stg-row > .btn{flex:1 1 auto}
  .stg-row-grow{flex:1 1 100%;width:100%}
  .stg-model-trigger{flex:1 1 calc(100% - var(--stg-touch) - var(--space-2))}
  .stg-actions .btn{flex:1 1 100%}
  .stg-sheikh-form input,.stg-sheikh-form input[type=file],.stg-sheikh-form .btn{flex:1 1 100%;width:100%}
  .stg-lock-row input{flex:1 1 100%;width:100%}
  .stg-lock-row .btn{flex:1 1 auto}
  .stg-gallery{grid-template-columns:minmax(0,1fr)}
  .stg-choice-row .chip{flex:1 1 calc(50% - var(--space-2))}
  .stg-state{padding:var(--space-6) var(--space-4)}
}
@media(max-height:480px){
  .stg-screen,.stg-stack{gap:var(--space-3)}
  .stg-card{gap:var(--space-3)}
  .stg-model-list{max-height:min(var(--stg-list-max),30dvh)}
  .stg-state{padding:var(--space-5)}
  .stg-head{padding-block-end:var(--space-2)}
}
/* ── Settings folios: brass-ringed medallions + recessed control wells ── */
@media(max-width:1023.98px){
  .stg-head{border-block-end:1px solid var(--m-brass-line);padding-block-end:var(--space-4)}
  .stg-head h1{font-weight:700;line-height:1.3}
  .stg-card{border-block-start-color:var(--m-brass-line);box-shadow:var(--m-folio-shadow)}
  .stg-card-title{font-family:var(--font-read);font-weight:700}
  .stg-card-icon{border-color:var(--m-brass-line);box-shadow:var(--m-folio-shadow)}
  .stg-block{box-shadow:var(--m-well-shadow);border-color:var(--sand-line-strong)}
  .stg-note{box-shadow:var(--m-well-shadow)}
  .stg-choice-row .chip.active,.stg-preset.active{border-color:var(--brass)}
  .stg-color-input,.stg-model-trigger,.stg-model-list,.stg-tile{
    box-shadow:var(--m-well-shadow)}
  .stg-tile{border-color:var(--sand-line-strong)}
  .stg-status-pill.on{border-color:var(--m-brass-line)}
  .stg-state{background:var(--paper-0);border-color:var(--m-brass-line);box-shadow:var(--m-well-shadow)}
  .stg-state-icon{border-color:var(--m-brass-line);background:var(--m-brass-wash)}
}
`;

export default function SettingsScreen({ theme, setTheme, onToast, onDirty }) {
  const [nim, setNim] = useState({ configured: false, masked: '', model: '' });
  const [keyInput, setKeyInput] = useState('');
  const [models, setModels] = useState([]);
  const [modelQuery, setModelQuery] = useState('');
  const [openList, setOpenList] = useState(false);
  const [test, setTest] = useState(null);
  const [busy, setBusy] = useState(false);
  const [savingKey, setSavingKey] = useState(false);
  const [savingModel, setSavingModel] = useState('');
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [lockOn, setLockOn] = useState(false);
  const [pass, setPass] = useState('');
  const [unlockPass, setUnlockPass] = useState('');
  const [savingLock, setSavingLock] = useState(false);
  const fileRef = useRef(null);
  const [importFile, setImportFile] = useState(null);
  const [importing, setImporting] = useState(false);
  const [unlockConfirm, setUnlockConfirm] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [sheikhs, setSheikhs] = useState([]);
  const [shName, setShName] = useState('');
  const [shFile, setShFile] = useState(null);
  const [shBusy, setShBusy] = useState(false);
  const [shDelete, setShDelete] = useState(null);

  const load = () => Promise.all([
    get('/api/settings'),
    get('/api/nim/models').catch(() => ({ models: [] })),
    get('/api/covers/sheikhs').catch(() => ({ sheikhs: [] })),
    get('/api/health').catch(() => ({ locked: false })),
  ]).then(([s, m, c, h]) => {
    setNim(s.nim); setModels(m.models || []); setSheikhs(c.sheikhs || []);
    setLockOn(!!h.locked);
  }).catch(e => onToast?.(e.message));
  useEffect(() => { load(); }, []);

  const saveSheikh = async () => {
    const n = shName.trim();
    if (!n || !shFile || shBusy) return;
    if (shFile.size > MAX_SHEIKH_IMAGE_BYTES) return onToast?.('حجم الصورة كبير جداً (الحد ٢٠ ميغابايت)');
    if (shFile.type && !ALLOWED_IMAGE_TYPES.includes(shFile.type)) return onToast?.('صيغة الصورة غير مدعومة (PNG/JPEG/WebP/GIF)');
    setShBusy(true);
    try {
      await sendBlob(`/api/covers/sheikhs?name=${encodeURIComponent(n)}`, shFile, 'POST', shFile.type || 'application/octet-stream');
      await load();
      setShName(''); setShFile(null);
      onToast?.(`حُفظت صورة «${n}»`); onDirty?.();
    } catch (e) { onToast?.(e.message); } finally { setShBusy(false); }
  };
  const removeSheikh = async () => {
    if (!shDelete || shBusy) return;
    setShBusy(true);
    try {
      await del(`/api/covers/sheikhs/${encodeURIComponent(shDelete.key)}`, { confirm: 'DELETE' });
      await load(); setShDelete(null); onToast?.('حُذفت صورة الشيخ'); onDirty?.();
    } catch (e) { onToast?.(e.message); } finally { setShBusy(false); }
  };

  const saveKey = async () => {
    const k = keyInput.trim();
    if (!k || savingKey) return;
    if (k.length < 8) return onToast?.('مفتاح NIM غير صالح (٨ أحرف على الأقل)');
    setSavingKey(true);
    try {
      const r = await put('/api/nim/key', { api_key: k });
      setNim(r); setKeyInput(''); setTest(null); onToast?.('حُفظ المفتاح مشفّراً على الجهاز');
    } catch (e) { onToast?.(e.message); } finally { setSavingKey(false); }
  };
  const saveModel = async (model) => {
    const m = String(model || '').trim();
    if (!m || m.length > 200 || /\s/.test(m) || savingModel) return onToast?.('معرف الموديل غير صالح');
    setSavingModel(m);
    try {
      const r = await put('/api/nim/model', { model: m });
      setNim(r); setOpenList(false); setModelQuery(''); setTest(null); onToast?.(`الموديل المختار: ${m}`);
    } catch (e) { onToast?.(e.message); } finally { setSavingModel(''); }
  };
  const testConn = async () => {
    if (busy) return;
    setBusy(true);
    try {
      setTest(await api('/api/nim/test', { method: 'POST', body: JSON.stringify({ api_key: keyInput.trim() || undefined }) }));
    } catch (e) { setTest({ ok: false, error: e.message }); } finally { setBusy(false); }
  };
  const refreshModels = async () => {
    if (refreshingModels) return;
    setRefreshingModels(true);
    try {
      const m = await get('/api/nim/models?refresh=1');
      setModels(m.models || []);
      onToast?.(m.error ? `تعذّر التحديث الحي، عُرضت القائمة المخزّنة: ${m.error}` : `تحديث ${m.models?.length || 0} نموذج`);
    } catch (e) { onToast?.(e.message); } finally { setRefreshingModels(false); }
  };
  const applyTheme = (next) => {
    const t = { ...theme, ...next };
    setTheme(t);
    patch('/api/settings', { theme: t }).catch(e => onToast?.(`تعذّر حفظ المظهر: ${e.message}`));
  };
  const setColor = (k, hex) => {
    const rgb = hexToRgb(hex);
    if (!rgb) return;
    const paper = paperForMode(theme.mode);
    const ratio = contrastRatio(rgb, paper);
    if (ratio < TEXT_AA_RATIO) {
      onToast?.('تحذير AA: اللون قريب جداً من الخلفية للنص (الحد ٤٫٥:١)، اختر لوناً أوضح أو أغمق');
      return;
    }
    applyTheme({ [k]: hex, [`on_${k}`]: onColor(hex) });
  };
  const applyPreset = (k, p) => {
    const paper = paperForMode(theme.mode);
    const olive = ensureTextContrast(p.olive, paper);
    const brass = ensureTextContrast(p.brass, paper);
    if (!olive || !brass) return onToast?.('تحذير AA: تعذّر ضبط هذا القالب للوضع الحالي');
    const adjusted = olive !== p.olive || brass !== p.brass;
    applyTheme({ preset: k, olive, brass, on_olive: onColor(olive), on_brass: onColor(brass) });
    if (adjusted) onToast?.('طُبّق القالب مع ضبط التباين لتحقيق AA');
  };
  const filtered = models.filter(m => m.toLowerCase().includes(modelQuery.trim().toLowerCase()));
  const importZip = async () => {
    if (!importFile || importing) return;
    setImporting(true);
    try {
      const buf = await importFile.arrayBuffer();
      const r = await api('/api/archive/import?mode=merge', { method: 'POST', body: buf, raw: true,
        headers: { 'Content-Type': 'application/zip' } });
      setImportFile(null);
      onToast?.(`تم الاستيراد بنجاح · نسخة الأمان: ${r.safety_backup?.split('/').pop()}`); onDirty?.();
    } catch (e) { onToast?.(`فشل الاستيراد: ${e.message}`); }
    finally { setImporting(false); }
  };
  const saveLock = async () => {
    if (savingLock) return;
    if (pass.length < 4) return onToast?.('كلمة المرور ٤ أحرف على الأقل');
    setSavingLock(true);
    try {
      await put('/api/settings/lock', { passphrase: pass });
      setLockOn(true); setPass(''); onToast?.('فُعّل القفل المحلي');
    } catch (e) { onToast?.(e.message); } finally { setSavingLock(false); }
  };
  const removeLock = async () => {
    if (unlocking) return;
    if (unlockPass.trim().length < 4) return onToast?.('أدخل كلمة المرور الحالية لإلغاء القفل');
    setUnlocking(true);
    try {
      await del('/api/settings/lock', { passphrase: unlockPass.trim() });
      setUnlockConfirm(false); setLockOn(false); setPass(''); setUnlockPass(''); onToast?.('أُلغي القفل');
    } catch (e) { onToast?.(e.message); } finally { setUnlocking(false); }
  };

  return (
    <div className="page stg-screen">
      <style>{SETTINGS_CSS}</style>

      <header className="stg-head">
        <div className="stg-title-wrap">
          <span className="stg-kicker">مكتبة علم بمنطق السند</span>
          <h1 className="m-display">الإعدادات</h1>
          <p className="stg-sub">مفتاح النموذج، المظهر، نسخ الأرشيف، صور الشيوخ، والقفل المحلي</p>
        </div>
      </header>

      <div className="stg-stack">
        <section className="card stg-card" aria-labelledby="stg-nim-title">
          <header className="stg-card-head">
            <span className="stg-card-icon" aria-hidden="true"><KeyRound size={18} /></span>
            <div className="stg-card-title-wrap">
              <h2 id="stg-nim-title" className="stg-card-title">NVIDIA NIM</h2>
              <p className="stg-card-desc">مفتاح مُشفَّر محلياً، قائمة نماذج حية كاملة، واختبار اتصال فعلي</p>
            </div>
          </header>
          <div className="stg-card-body">
            <div className="stg-block">
              <div className="stg-block-head">
                <label htmlFor="nim-key" className="stg-block-label">مفتاح API</label>
                {nim.configured && <span className="stg-status-pill on">✓ مفتاح محفوظ</span>}
              </div>
              <p className="stg-hint">يُشفَّر محلياً ولا يُرسل للمتصفح</p>
              <div className="stg-row">
                <input id="nim-key" type="password" autoComplete="new-password" dir="ltr" value={keyInput}
                  onChange={e => setKeyInput(e.target.value)}
                  placeholder={nim.configured ? `${nim.masked} — اتركه فارغاً للإبقاء عليه` : 'nvapi-…'} className="stg-row-grow" />
                <button className="btn primary" onClick={saveKey} disabled={!keyInput.trim() || savingKey}>حفظ</button>
              </div>
            </div>

            <div className="stg-block">
              <div className="stg-block-head">
                <span className="stg-block-label">النموذج</span>
                <span className="stg-count-pill">قائمة حية · <span className="num">{models.length}</span> نموذج</span>
              </div>
              <div className="stg-row">
                <button className="stg-model-trigger" aria-expanded={openList}
                  aria-controls={openList ? 'stg-model-list' : undefined}
                  onClick={() => setOpenList(o => !o)} disabled={!!savingModel}>
                  <span>{savingModel ? `جارٍ الاختيار: ${savingModel}` : (nim.model || 'اختر نموذجاً')}</span>
                  <span className="stg-chevron" aria-hidden="true">▾</span>
                </button>
                <button className="icon-btn" type="button" title="تحديث القائمة الحية" aria-label="تحديث القائمة الحية"
                  onClick={refreshModels} disabled={refreshingModels}><RefreshCw size={16} aria-hidden="true" /></button>
              </div>
              {openList && <div className="stg-model-search">
                <div className="stg-block-head">
                  <label htmlFor="stg-model-query" className="stg-block-label">تصفية القائمة</label>
                  <span className="small" style={{ color: 'var(--ink-2)' }}><span className="num">{filtered.length}</span> مطابقة</span>
                </div>
                <input id="stg-model-query" value={modelQuery} placeholder="ابحث في القائمة…" aria-label="ابحث في القائمة"
                  onChange={e => setModelQuery(e.target.value)} />
                <div id="stg-model-list" className="stg-model-list" role="group" aria-label="قائمة النماذج">
                  {filtered.map(m => <button key={m}
                    className={`stg-model-option ${m === nim.model ? 'active' : ''}`}
                    aria-current={m === nim.model ? 'true' : undefined}
                    disabled={!!savingModel} onClick={() => saveModel(m)}>
                    <span>{m}</span>
                    {m === nim.model && <span className="stg-model-check" aria-hidden="true">✓</span>}
                  </button>)}
                  {!filtered.length && <p className="stg-hint" style={{ paddingInline: 'var(--space-3)' }}>لا نتائج مطابقة.</p>}
                  {modelQuery.trim() && !filtered.includes(modelQuery.trim()) && <button
                    className="stg-model-option manual" disabled={!!savingModel}
                    onClick={() => saveModel(modelQuery.trim())}>استخدام «{modelQuery.trim()}» يدوياً</button>}
                </div>
              </div>}
            </div>

            <div className="stg-test-row">
              <button className="btn" onClick={testConn} disabled={busy}><PlugZap size={16} aria-hidden="true" /> اختبار الاتصال</button>
              {test && <span className={`stg-test ${test.ok ? 'ok' : 'bad'}`} role="status">
                {test.ok ? `✓ متصل · ${test.latency_ms}ms · ${test.model}` : `✗ ${test.error}`}
              </span>}
            </div>
          </div>
        </section>

        <section className="card stg-card" aria-labelledby="stg-theme-title">
          <header className="stg-card-head">
            <span className="stg-card-icon" aria-hidden="true"><Palette size={18} /></span>
            <div className="stg-card-title-wrap">
              <h2 id="stg-theme-title" className="stg-card-title">المظهر والتخصيص</h2>
              <p className="stg-card-desc">وضع العرض، القوالب الجاهزة، وحارس تباين AA للألوان المخصّصة</p>
            </div>
          </header>
          <div className="stg-card-body">
            <div className="stg-block">
              <div className="stg-block-head"><span className="stg-block-label">وضع العرض</span></div>
              <div className="stg-choice-row">
                {[['dark', 'ليلي'], ['light', 'نهاري'], ['system', 'تلقائي']].map(([k, l]) =>
                  <button key={k} className={`chip ${theme.mode === k ? 'active' : ''}`}
                    aria-pressed={theme.mode === k} onClick={() => applyTheme({ mode: k })}>{l}</button>)}
              </div>
            </div>

            <div className="stg-block">
              <div className="stg-block-head"><span className="stg-block-label">القوالب الجاهزة</span></div>
              <div className="stg-preset-grid">
                {Object.entries(PRESETS).map(([k, p]) => <button key={k}
                  className={`chip stg-preset ${theme.preset === k ? 'active' : ''}`}
                  aria-pressed={theme.preset === k}
                  onClick={() => applyPreset(k, p)}>
                  <span className="stg-swatch-pair" aria-hidden="true">
                    <span className="stg-swatch-dot" style={{ background: p.olive }} />
                    <span className="stg-swatch-dot" style={{ background: p.brass }} />
                  </span>
                  <span>{p.label}</span>
                </button>)}
              </div>
            </div>

            <div className="stg-block">
              <div className="stg-block-head"><span className="stg-block-label">تخصيص الألوان</span></div>
              <p className="stg-hint">حارس AA يرفض الألوان القريبة من الخلفية ويضبط لون النص تلقائياً</p>
              <div className="stg-custom-grid">
                <div className="stg-swatch">
                  <label htmlFor="theme-olive" className="stg-swatch-label">لون السند (مع حارس AA)</label>
                  <input id="theme-olive" type="color" className="stg-color-input"
                    value={theme.olive || '#5f8a66'} onChange={e => setColor('olive', e.target.value)} />
                  <span className="stg-swatch-value num">{(theme.olive || '#5f8a66').toUpperCase()}</span>
                </div>
                <div className="stg-swatch">
                  <label htmlFor="theme-brass" className="stg-swatch-label">لون الطوابع الزمنية</label>
                  <input id="theme-brass" type="color" className="stg-color-input"
                    value={theme.brass || '#c59a54'} onChange={e => setColor('brass', e.target.value)} />
                  <span className="stg-swatch-value num">{(theme.brass || '#c59a54').toUpperCase()}</span>
                </div>
              </div>
              <span className="stg-block-label">حجم خط القراءة</span>
              <div className="stg-choice-row">
                {[['small', 'صغير'], ['medium', 'متوسط'], ['large', 'كبير']].map(([k, l]) =>
                  <button key={k} className={`chip ${(theme.reader || 'medium') === k ? 'active' : ''}`}
                    aria-pressed={(theme.reader || 'medium') === k}
                    onClick={() => applyTheme({ reader: k })}>{l}</button>)}
              </div>
            </div>
          </div>
        </section>

        <section className="card stg-card" aria-labelledby="stg-archive-title">
          <header className="stg-card-head">
            <span className="stg-card-icon" aria-hidden="true"><Download size={18} /></span>
            <div className="stg-card-title-wrap">
              <h2 id="stg-archive-title" className="stg-card-title">النقل بضغطة واحدة</h2>
              <p className="stg-card-desc">تصدير كامل أو استيراد حزمة مع نسخة أمان تلقائية</p>
            </div>
          </header>
          <div className="stg-card-body">
            <div className="stg-actions">
              <a className="btn" href={url('/api/archive/export')}><Download size={16} aria-hidden="true" /> تصدير كافة البيانات (ZIP)</a>
              <button className="btn" onClick={() => fileRef.current?.click()}><Upload size={16} aria-hidden="true" /> استيراد حزمة</button>
            </div>
            <input ref={fileRef} type="file" accept=".zip,application/zip" hidden onChange={e => setImportFile(e.target.files?.[0] || null)} />
            <p className="stg-note">يشمل قاعدة SQLite + الوسائط + الملاحظات + السلاسل + التوقيتات، مع تحقق SHA-256 ونسخة أمان تلقائية قبل الاستيراد.</p>
          </div>
        </section>

        <section className="card stg-card" aria-labelledby="stg-sheikh-title">
          <header className="stg-card-head">
            <span className="stg-card-icon" aria-hidden="true"><ImagePlus size={18} /></span>
            <div className="stg-card-title-wrap">
              <h2 id="stg-sheikh-title" className="stg-card-title">صور الشيوخ الافتراضية</h2>
              <p className="stg-card-desc">ارفع صورة باسم أي شيخ (مثل «الحويني»)، ثم طبّقها على أي مادة من شاشة المادة؛ ويمكن رفع صورة يدوية خاصة لكل مادة.</p>
            </div>
          </header>
          <div className="stg-card-body">
            <div className="stg-block">
              <div className="stg-block-head"><span className="stg-block-label">إضافة صورة شيخ</span></div>
              <div className="stg-sheikh-form">
                <input value={shName} onChange={e => setShName(e.target.value)} placeholder="اسم الشيخ" aria-label="اسم الشيخ" />
                <input type="file" accept="image/*" onChange={e => setShFile(e.target.files?.[0] || null)} aria-label="صورة الشيخ" />
                <button className="btn primary" onClick={saveSheikh} disabled={!shName.trim() || !shFile || shBusy}>
                  <Upload size={16} aria-hidden="true" /> حفظ
                </button>
              </div>
            </div>
            <div className="stg-block-head">
              <span className="stg-block-label">الصور المحفوظة</span>
              <span className="stg-count-pill"><span className="num">{sheikhs.length}</span> صورة</span>
            </div>
            {sheikhs.length ? <div className="stg-gallery">
              {sheikhs.map(s => <div key={s.name} className="stg-tile">
                <CoverImage src={s.url} alt="" className="stg-tile-cover" placeholder={false} />
                <span className="stg-tile-name">{s.name}</span>
                <div className="stg-tile-actions">
                  <button className="icon-btn danger" title={`حذف صورة ${s.name}`} aria-label={`حذف صورة ${s.name}`}
                    disabled={shBusy} onClick={() => setShDelete(s)}><Trash2 size={16} aria-hidden="true" /></button>
                </div>
              </div>)}
            </div> : <div className="stg-state">
              <span className="stg-state-icon" aria-hidden="true"><ImagePlus size={22} /></span>
              <span className="stg-state-title">لا صور محفوظة بعد</span>
              <p className="stg-state-sub">ارفع صورة باسم الشيخ لتظهر هنا ويمكن تطبيقها على أي مادة.</p>
            </div>}
          </div>
        </section>

        <section className="card stg-card" aria-labelledby="stg-lock-title">
          <header className="stg-card-head">
            <span className="stg-card-icon" aria-hidden="true"><Lock size={18} /></span>
            <div className="stg-card-title-wrap">
              <h2 id="stg-lock-title" className="stg-card-title">القفل المحلي</h2>
              <p className="stg-card-desc">كلمة مرور محلية تُطلب عند فتح الأرشيف على هذا الجهاز</p>
            </div>
          </header>
          <div className="stg-card-body">
            <div className="stg-block">
              <div className="stg-block-head">
                <span className="stg-block-label">{lockOn ? 'تغيير كلمة المرور' : 'تفعيل القفل'}</span>
                <span className={`stg-status-pill ${lockOn ? 'on' : ''}`}>{lockOn ? 'القفل مفعّل' : 'القفل غير مفعّل'}</span>
              </div>
              <div className="stg-lock-row">
                <input type="password" value={pass} onChange={e => setPass(e.target.value)}
                  placeholder="كلمة مرور محلية" aria-label="كلمة المرور المحلية" autoComplete={lockOn ? 'current-password' : 'new-password'} />
                <button className="btn primary" onClick={saveLock} disabled={savingLock}>
                  {lockOn ? 'تغيير كلمة المرور' : 'تفعيل القفل'}
                </button>
                {lockOn && <button className="btn danger" disabled={savingLock || unlocking}
                  onClick={() => setUnlockConfirm(true)}>إلغاء القفل</button>}
              </div>
            </div>
            <p className="stg-note">تُقرأ حالة القفل من فحص صحة الخادم، ولا يُلغى القفل إلا بتأكيد كلمة المرور الحالية.</p>
          </div>
        </section>
      </div>

      <ConfirmDialog open={!!importFile} title="استيراد الحزمة؟" danger={false}
        message="سيُؤخذ نسخة احتياطية تلقائية قبل الاستيراد، وستُدمج المواد والملاحظات والسلاسل من الحزمة."
        details={importFile?.name}
        confirmLabel="بدء الاستيراد" busy={importing}
        onConfirm={importZip} onClose={() => { if (!importing) setImportFile(null); }} />
      <ConfirmDialog open={!!shDelete} title="حذف صورة الشيخ؟"
        message="تُحذف بيانات الشيخ وصورته من الجهاز، وتعود المواد التي كانت تستخدمها إلى الغلاف الافتراضي."
        details={shDelete?.name} requireText="حذف" confirmLabel="حذف الصورة" busy={shBusy}
        onClose={() => { if (!shBusy) setShDelete(null); }} onConfirm={removeSheikh} />
      <ConfirmDialog open={unlockConfirm} title="إلغاء القفل المحلي؟"
        message="أدخل كلمة المرور الحالية لتأكيد إزالة القفل عن هذا الأرشيف حتى يُعاد تفعيله."
        details={(<input type="password" className="confirm-input" dir="ltr" autoComplete="current-password"
          aria-label="كلمة المرور الحالية" placeholder="كلمة المرور الحالية" value={unlockPass}
          disabled={unlocking} onChange={e => setUnlockPass(e.target.value)} />)}
        requireText="إلغاء القفل" confirmLabel="إلغاء القفل" busy={unlocking}
        onClose={() => { if (!unlocking) { setUnlockConfirm(false); setUnlockPass(''); } }}
        onConfirm={removeLock} />
    </div>
  );
}
