import React, { useEffect, useRef, useState } from 'react';
import { KeyRound, RefreshCw, PlugZap, Download, Upload, Palette, Lock, ImagePlus, Trash2 } from 'lucide-react';
import { api, get, put, patch, del, sendBlob, url } from '../api';
import ConfirmDialog from '../components/ConfirmDialog';
import CoverImage from '../components/CoverImage';
import { PRESETS, contrastRatio, hexToRgb, onColor } from '../utils';

const MAX_SHEIKH_IMAGE_BYTES = 20 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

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
    const paper = theme.mode === 'light' ? [250, 248, 243] : [28, 26, 22];
    const ratio = contrastRatio(rgb, paper);
    if (ratio < 3) { onToast?.('تحذير AA: اللون قريب جداً من الخلفية، اختر لوناً أوضح'); return; }
    applyTheme({ [k]: hex, [`on_${k}`]: onColor(hex) });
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
    <div className="page" style={{ maxWidth: 820 }}>
      <h1 style={{ fontSize: 'var(--text-xl)', fontWeight: 600, marginBlockEnd: 20 }}>الإعدادات</h1>

      <section className="card" style={{ marginBlockEnd: 16 }}>
        <div className="row" style={{ marginBlockEnd: 12 }}><KeyRound size={17} style={{ color: 'var(--olive)' }} /><h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 600 }}>NVIDIA NIM</h2></div>
        <div className="field"><label htmlFor="nim-key">مفتاح API (يُشفَّر محلياً ولا يُرسل للمتصفح)</label>
          <div className="row"><input id="nim-key" type="password" autoComplete="new-password" dir="ltr" value={keyInput}
            onChange={e => setKeyInput(e.target.value)}
            placeholder={nim.configured ? `${nim.masked} — اتركه فارغاً للإبقاء عليه` : 'nvapi-…'} style={{ flex: 1 }} />
            <button className="btn sm primary" onClick={saveKey} disabled={!keyInput.trim() || savingKey}>حفظ</button></div>
        </div>
        <div className="field"><label>النموذج — قائمة حية كاملة ({models.length})</label>
          <div className="row wrap" style={{ gap: 6 }}>
            <button className="btn sm" style={{ flex: 1, justifyContent: 'space-between' }} aria-expanded={openList}
              onClick={() => setOpenList(o => !o)} disabled={!!savingModel}>
              <span>{savingModel ? `جارٍ الاختيار: ${savingModel}` : (nim.model || 'اختر نموذجاً')}</span><span>▾</span>
            </button>
            <button className="icon-btn" type="button" title="تحديث القائمة الحية" aria-label="تحديث القائمة الحية"
              onClick={refreshModels} disabled={refreshingModels}><RefreshCw size={16} /></button>
          </div>
          {openList && <div style={{ position: 'relative', maxWidth: '100%' }}>
            <input className="mt-2" style={{ width: '100%' }} placeholder="ابحث في القائمة…" aria-label="ابحث في القائمة"
              value={modelQuery} onChange={e => setModelQuery(e.target.value)} />
            <div className="card" style={{ maxHeight: 240, overflow: 'auto', padding: 4, marginBlockStart: 4, maxWidth: '100%' }}>
              {filtered.map(m => <button key={m} className="nav-item" style={{ minHeight: 36, width: '100%', textAlign: 'right', whiteSpace: 'normal', overflowWrap: 'anywhere' }}
                disabled={!!savingModel} onClick={() => saveModel(m)}>{m}</button>)}
              {!filtered.length && <p className="small muted" style={{ paddingInline: 8 }}>لا نتائج مطابقة.</p>}
              {modelQuery.trim() && !filtered.includes(modelQuery.trim()) && <button className="nav-item" style={{ minHeight: 36, width: '100%', whiteSpace: 'normal', overflowWrap: 'anywhere' }}
                disabled={!!savingModel} onClick={() => saveModel(modelQuery.trim())}>استخدام «{modelQuery.trim()}» يدوياً</button>}
            </div>
          </div>}
        </div>
        <div className="row wrap"><button className="btn sm" onClick={testConn} disabled={busy}><PlugZap size={14} /> اختبار الاتصال</button>
          {test && <span className={`small ${test.ok ? 'seal' : ''}`} style={{ color: test.ok ? undefined : 'var(--destructive)' }}>
            {test.ok ? `✓ متصل · ${test.latency_ms}ms · ${test.model}` : `✗ ${test.error}`}
          </span>}
        </div>
      </section>

      <section className="card" style={{ marginBlockEnd: 16 }}>
        <div className="row" style={{ marginBlockEnd: 12 }}><Palette size={17} style={{ color: 'var(--olive)' }} /><h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 600 }}>المظهر والتخصيص</h2></div>
        <div className="field"><label>وضع العرض</label>
          <div className="row wrap" style={{ gap: 8 }}>
            {[['dark', 'ليلي'], ['light', 'نهاري'], ['system', 'تلقائي']].map(([k, l]) =>
              <button key={k} className={`chip ${theme.mode === k ? 'active' : ''}`} onClick={() => applyTheme({ mode: k })}>{l}</button>)}
          </div>
        </div>
        <div className="field"><label>القوالب الجاهزة</label>
          <div className="row wrap" style={{ gap: 8 }}>
            {Object.entries(PRESETS).map(([k, p]) => <button key={k} className={`chip ${theme.preset === k ? 'active' : ''}`}
              onClick={() => applyTheme({ preset: k, olive: p.olive, brass: p.brass, on_olive: onColor(p.olive), on_brass: onColor(p.brass) })}>
              <span style={{ width: 10, height: 10, borderRadius: 99, background: p.olive }} />
              <span style={{ width: 10, height: 10, borderRadius: 99, background: p.brass }} />{p.label}
            </button>)}
          </div>
        </div>
        <div className="row wrap" style={{ gap: 16 }}>
          <div className="field"><label htmlFor="theme-olive">لون السند (مع حارس AA)</label>
            <input id="theme-olive" type="color" value={theme.olive || '#5f8a66'} onChange={e => setColor('olive', e.target.value)} style={{ width: 80, padding: 2 }} /></div>
          <div className="field"><label htmlFor="theme-brass">لون الطوابع الزمنية</label>
            <input id="theme-brass" type="color" value={theme.brass || '#c59a54'} onChange={e => setColor('brass', e.target.value)} style={{ width: 80, padding: 2 }} /></div>
          <div className="field"><label>حجم خط القراءة</label>
            <div className="row" style={{ gap: 6 }}>{[['small', 'صغير'], ['medium', 'متوسط'], ['large', 'كبير']].map(([k, l]) =>
              <button key={k} className={`chip ${(theme.reader || 'medium') === k ? 'active' : ''}`} onClick={() => applyTheme({ reader: k })}>{l}</button>)}</div>
          </div>
        </div>
      </section>

      <section className="card" style={{ marginBlockEnd: 16 }}>
        <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 600, marginBlockEnd: 12 }}>النقل بضغطة واحدة</h2>
        <div className="row wrap" style={{ gap: 8 }}>
          <a className="btn" href={url('/api/archive/export')}><Download size={14} /> تصدير كافة البيانات (ZIP)</a>
          <button className="btn" onClick={() => fileRef.current?.click()}><Upload size={14} /> استيراد حزمة</button>
          <input ref={fileRef} type="file" accept=".zip,application/zip" hidden onChange={e => setImportFile(e.target.files?.[0] || null)} />
        </div>
        <p className="small muted mt-2">يشمل قاعدة SQLite + الوسائط + الملاحظات + السلاسل + التوقيتات، مع تحقق SHA-256 ونسخة أمان تلقائية قبل الاستيراد.</p>
      </section>

      <section className="card" style={{ marginBlockEnd: 16 }}>
        <div className="row" style={{ marginBlockEnd: 12 }}><ImagePlus size={17} style={{ color: 'var(--olive)' }} /><h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 600 }}>صور الشيوخ الافتراضية</h2></div>
        <p className="small muted" style={{ marginBlockEnd: 12 }}>ارفع صورة باسم أي شيخ (مثل «الحويني»)، ثم طبّقها على أي مادة من شاشة المادة؛ ويمكن رفع صورة يدوية خاصة لكل مادة.</p>
        <div className="row wrap" style={{ gap: 8, marginBlockEnd: 12 }}>
          <input value={shName} onChange={e => setShName(e.target.value)} placeholder="اسم الشيخ" aria-label="اسم الشيخ" style={{ flex: '1 1 140px' }} />
          <input type="file" accept="image/*" onChange={e => setShFile(e.target.files?.[0] || null)} aria-label="صورة الشيخ" style={{ flex: '1 1 160px' }} />
          <button className="btn sm primary" onClick={saveSheikh} disabled={!shName.trim() || !shFile || shBusy}><Upload size={14} /> حفظ</button>
        </div>
        <div style={{ display: 'grid', gap: 6 }}>
          {sheikhs.map(s => <div key={s.name} className="picker-row">
            <CoverImage src={s.url} alt="" style={{ width: 44, height: 44, borderRadius: 6, objectFit: 'cover', flex: '0 0 auto' }} placeholder={false} />
            <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{s.name}</span>
            <button className="icon-btn danger" title={`حذف صورة ${s.name}`} aria-label={`حذف صورة ${s.name}`}
              disabled={shBusy} onClick={() => setShDelete(s)}><Trash2 size={15} /></button>
          </div>)}
          {!sheikhs.length && <p className="small muted">لا صور محفوظة بعد.</p>}
        </div>
      </section>

      <section className="card">
        <div className="row" style={{ marginBlockEnd: 12 }}><Lock size={17} style={{ color: 'var(--olive)' }} /><h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 600 }}>القفل المحلي</h2></div>
        <div className="row wrap">
          <input type="password" value={pass} onChange={e => setPass(e.target.value)}
            placeholder="كلمة مرور محلية" aria-label="كلمة المرور المحلية" autoComplete={lockOn ? 'current-password' : 'new-password'}
            style={{ flex: 1, minWidth: 160, minHeight: 40, paddingInline: 12, background: 'var(--paper-0)', border: '1px solid var(--sand-line)', borderRadius: 8 }} />
          <button className="btn sm primary" onClick={saveLock} disabled={savingLock}>
            {lockOn ? 'تغيير كلمة المرور' : 'تفعيل القفل'}
          </button>
          {lockOn && <button className="btn sm danger" disabled={savingLock || unlocking}
            onClick={() => setUnlockConfirm(true)}>إلغاء القفل</button>}
        </div>
      </section>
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
