import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, RotateCw, Volume2, Video, CircleDot, Square, Repeat, Scissors } from 'lucide-react';
import SanadStrip from './SanadStrip';
import SentenceBox from './SentenceBox';
import { url, post } from '../api';
import { hms, shortTime } from '../utils';

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const LOOP_MODES = [
  { id: 'once', label: 'مرة واحدة' },
  { id: 'count', label: 'عدد مرات' },
  { id: 'forever', label: 'دائماً' },
];

/** Scoped layout rules: tokens only, no theme.css edits. Unlayered so they extend @layer components. */
const PLAYER_CSS = `
.lec-player{--lec-touch:calc(var(--space-10) + var(--space-1));display:flex;flex-direction:column;gap:var(--space-3);
  padding:var(--space-4);max-width:100%;min-width:0;background:var(--paper-1);
  border:1px solid var(--sand-line);border-radius:var(--radius-card)}
.lec-player-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:var(--space-2);min-width:0}
.lec-player-title{display:inline-flex;align-items:center;gap:var(--space-2);font-size:var(--text-lg);font-weight:600;color:var(--ink-1)}
.lec-player-title::before{content:'';width:var(--space-1);height:var(--space-5);border-radius:var(--radius-pill);background:var(--brass);flex:0 0 auto}
.lec-badges{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2);min-width:0}
.lec-badge{min-height:var(--space-6);padding-inline:var(--space-2);font-size:var(--text-sm);color:var(--ink-2);
  background:var(--paper-0);border-color:var(--sand-line-subtle)}
.lec-badge-rec{color:var(--destructive);border-color:color-mix(in oklch,var(--destructive) 40%,transparent);
  background:color-mix(in oklch,var(--destructive) 12%,transparent)}
.lec-badge-note{color:var(--ink-1);border-color:color-mix(in oklch,var(--brass) 40%,transparent);
  background:color-mix(in oklch,var(--brass) 12%,transparent)}
.lec-media{width:100%;max-width:var(--measure);margin-inline:auto;padding:var(--space-2);border-radius:var(--radius-card);overflow:hidden;
  background:var(--paper-0);border:1px solid var(--sand-line)}
.lec-player video{display:block;width:100%;aspect-ratio:16/9;object-fit:contain;
  max-height:min(42dvh,60vw);background:var(--paper-0);border-radius:var(--radius-control)}
.lec-audio-deck{position:relative;display:flex;align-items:center;gap:var(--space-3);min-height:var(--space-12);
  padding:var(--space-3) var(--space-4);
  background:linear-gradient(135deg,color-mix(in oklch,var(--olive) 16%,var(--paper-0)),var(--paper-0))}
.lec-audio-deck audio{position:absolute;inset:0;width:100%;height:100%;opacity:0;pointer-events:none}
.lec-audio-icon{flex:0 0 auto;width:var(--space-10);height:var(--space-10);border-radius:var(--radius-pill);
  display:grid;place-items:center;color:var(--olive);background:color-mix(in oklch,var(--olive) 14%,transparent);
  border:1px solid color-mix(in oklch,var(--olive) 32%,transparent)}
.lec-audio-text{flex:1 1 auto;color:var(--ink-1);font-weight:500;min-width:0;overflow-wrap:anywhere}
.lec-audio-deck .num{color:var(--ink-2);white-space:nowrap}
.lec-empty-media{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--space-2);
  min-height:var(--space-12);padding:var(--space-5);text-align:center;color:var(--ink-2);
  font-size:var(--text-sm);line-height:var(--leading-reading)}
.lec-timeline{width:100%;max-width:var(--measure);margin-inline:auto;padding:var(--space-4);
  background:var(--paper-0);border:1px solid var(--sand-line-subtle);border-radius:var(--radius-control)}
.lec-timeline .sanad{height:var(--space-2)}
.lec-timeline .sanad::before{content:'';position:absolute;inset:calc((var(--lec-touch) - var(--space-2)) / -2)}
.lec-timeline .sanad-note{width:var(--space-3);height:var(--space-3);background:var(--brass);border-color:var(--paper-0);
  box-shadow:0 0 0 calc(var(--space-1) / 2) color-mix(in oklch,var(--brass) 25%,transparent)}
.lec-timeline .sanad-note.active{width:var(--space-4);height:var(--space-4);
  box-shadow:0 0 0 var(--space-1) color-mix(in oklch,var(--brass) 38%,transparent)}
.lec-timeline .sanad-note::after{content:'';position:absolute;inset:calc((var(--lec-touch) - var(--space-3)) / -2)}
.lec-timeline .seal{color:var(--seal);font-size:var(--text-sm);white-space:nowrap}
.lec-timeline .num{white-space:nowrap;color:var(--ink-2)}
.lec-controls{display:flex;flex-direction:column;gap:var(--space-3);width:100%;max-width:var(--measure);margin-inline:auto}
.lec-control-row{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-2);min-width:0;max-width:100%}
.lec-group-label{flex:0 0 auto;font-size:var(--text-sm);font-weight:500;color:var(--ink-2);
  padding-inline-start:var(--space-2);border-inline-start:var(--space-1) solid var(--brass)}
.lec-control-row .btn,.lec-control-row .chip,.lec-control-row .icon-btn,
.lec-control-row select,.lec-control-row input{min-height:var(--lec-touch)}
.lec-control-row select,.lec-control-row input{flex:0 1 auto;max-width:100%;min-width:0;padding-inline:var(--space-3);
  border-radius:var(--radius-pill);background:var(--paper-0);color:var(--ink-1);border-color:var(--sand-line)}
.lec-control-row select:focus,.lec-control-row input:focus{border-color:var(--olive)}
.lec-repeat-input{width:calc(var(--space-12) + var(--space-3));text-align:center}
.lec-play-btn{flex:1 1 auto;min-width:var(--lec-touch);font-weight:600}
.lec-record-btn{flex:1 1 auto;min-width:var(--lec-touch);font-weight:500}
.lec-time{margin-inline-start:auto;white-space:nowrap;color:var(--ink-2);font-size:var(--text-sm)}
.lec-kbd{display:inline-flex;align-items:center;justify-content:center;min-width:var(--space-6);min-height:var(--space-6);
  padding-inline:var(--space-1);border:1px solid var(--sand-line-strong);border-radius:var(--radius-control);
  background:var(--paper-0);color:var(--ink-1);font-family:var(--font-time);font-size:var(--text-sm);
  direction:ltr;unicode-bidi:isolate}
.lec-shortcut{display:inline-flex;align-items:center;gap:var(--space-1);font-size:var(--text-sm);color:var(--ink-2);white-space:nowrap}
@media(max-width:480px){
  .lec-player{gap:var(--space-2);padding:var(--space-3)}
  .lec-media{padding:var(--space-1)}
  .lec-player video{max-height:min(34dvh,56vw)}
  .lec-player-title{font-size:var(--text-md)}
  .lec-timeline{padding:var(--space-3)}
  .lec-shortcut{display:none}
  .lec-group-label{flex:1 1 100%}
  .lec-control-row .chip,.lec-control-row select{flex:1 1 auto}
  .lec-repeat-input{flex:0 0 calc(var(--space-12) + var(--space-3))}
  .lec-time{margin-inline-start:0}
}
@media(max-height:480px){
  .lec-player{gap:var(--space-2);padding:var(--space-3)}
  .lec-media{padding:var(--space-1)}
  .lec-player video{max-height:32dvh}
  .lec-timeline,.lec-controls{gap:var(--space-2)}
  .lec-timeline{padding:var(--space-2) var(--space-3)}
}
/* ── Listening folio: recessed media stage + sanad well + brass-rimmed controls ── */
@media(max-width:1023.98px){
  .lec-player{border-block-start-color:var(--m-brass-line);box-shadow:var(--m-folio-shadow)}
  .lec-media{background:var(--paper-0);border-color:var(--sand-line-strong);
    box-shadow:var(--m-well-shadow)}
  .lec-audio-deck{background:linear-gradient(135deg,
    color-mix(in oklch,var(--olive) 20%,var(--paper-0)),var(--paper-0) 78%)}
  .lec-audio-icon{border-color:var(--m-brass-line)}
  .lec-badge{border-color:var(--m-brass-line)}
  .lec-timeline{border-color:var(--sand-line-strong);border-block-start-color:var(--m-brass-line)}
  .lec-play-btn{box-shadow:inset 0 1px 0 color-mix(in oklch,var(--brass) 30%,transparent)}
  .lec-control-row .chip,.lec-control-row select,.lec-control-row input{
    background:var(--paper-0);box-shadow:var(--m-well-shadow)}
}
`;

export default function PlayerDeck({ lecture, notes = [], onTime, onNoteCreated, onToast,
  activeSec = 0, onSentenceSeek, onOpenReader, onNoteAtSentence }) {
  const mediaRef = useRef(null);
  const prefs = useMemo(() => ({
    speed: 1, skip_silence: 2, listen_only: false, loop_mode: 'once', repeat_n: 2, ...(lecture.playback_prefs || {}),
  }), [lecture.playback_prefs]);
  const [speed, setSpeed] = useState(prefs.speed);
  const [skipSec, setSkipSec] = useState(prefs.skip_silence);
  const [listenOnly, setListenOnly] = useState(prefs.listen_only || lecture.media_state === 'audio_only');
  const [loopMode, setLoopMode] = useState(prefs.loop_mode);
  const [repeatN, setRepeatN] = useState(prefs.repeat_n);
  const [autoFollow, setAutoFollow] = useState(prefs.auto_follow !== false);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(lecture.last_position_sec || 0);
  const [activeNote, setActiveNote] = useState(null);
  const [remaining, setRemaining] = useState(0);
  const [recording, setRecording] = useState(null); // { start }
  const [ab, setAb] = useState(null);
  const saveTick = useRef(0);
  const loopsDone = useRef(0);
  const lastPos = useRef(pos);
  /* Capture the initial position once per lecture id; never re-seek on renders or prefs changes. */
  const initialSeekRef = useRef({ lectureId: null, target: 0, done: false });
  if (initialSeekRef.current.lectureId !== lecture.id) {
    initialSeekRef.current = { lectureId: lecture.id, target: Number(activeSec) || 0, done: false };
  }

  const duration = lecture.duration_sec || 0;
  const gaps = useMemo(() => (lecture.silence_gaps || []).filter(g => g.end - g.start >= skipSec), [lecture.silence_gaps, skipSec]);
  const canVideo = lecture.media_state === 'full' && lecture.has_original;
  const canAudio = lecture.has_audio;
  const src = listenOnly || !canVideo
    ? (canAudio ? url(`/api/lectures/${lecture.id}/media?kind=audio`) : null)
    : url(`/api/lectures/${lecture.id}/media`);

  const persist = useCallback((position, extra = {}) => {
    post(`/api/lectures/${lecture.id}/progress`, {
      position_sec: position,
      playback_prefs: { speed, skip_silence: skipSec, listen_only: listenOnly, loop_mode: loopMode, repeat_n: repeatN, auto_follow: autoFollow, ...extra },
    }).catch(() => {});
  }, [lecture.id, speed, skipSec, listenOnly, loopMode, repeatN, autoFollow]);

  const applyInitialSeek = useCallback(() => {
    const st = initialSeekRef.current;
    if (st.done || st.lectureId !== lecture.id) return;
    const m = mediaRef.current;
    if (!m) return;
    const target = st.target;
    const max = Number.isFinite(m.duration) && m.duration > 0 ? m.duration : (duration || Infinity);
    const t = Math.min(max, Math.max(0, target));
    if (t > 0) {
      try { m.currentTime = t; } catch { return; }
      setPos(t); lastPos.current = t; onTime?.(t);
    }
    st.done = true;
  }, [lecture.id, duration, onTime]);

  useEffect(() => { applyInitialSeek(); }, [src, applyInitialSeek]);

  const seek = useCallback((sec) => {
    const m = mediaRef.current; if (!m) return;
    const t = Math.min(duration || Infinity, Math.max(0, sec));
    try { m.currentTime = t; } catch {}
    setPos(t); lastPos.current = t; onTime?.(t);
  }, [duration, onTime]);

  const play = useCallback(async () => {
    const m = mediaRef.current; if (!m || !src) return;
    try { await m.play(); setPlaying(true); } catch (e) { onToast?.(`تعذّر التشغيل: ${e.message}`); }
  }, [src, onToast]);

  const pause = useCallback(() => { mediaRef.current?.pause(); setPlaying(false); }, []);

  /** Note playback state machine: once / N repeats / forever within [start_sec, end_sec]. */
  const startNote = useCallback((note, mode = loopMode, n = repeatN) => {
    setActiveNote(note); loopsDone.current = 0;
    setRemaining(mode === 'count' ? n : mode === 'once' ? 1 : Infinity);
    seek(note.start_sec); play();
    onToast?.(`تشغيل الملاحظة: ${note.title || shortTime(note.start_sec)}`);
  }, [loopMode, repeatN, seek, play, onToast]);

  const stopNote = useCallback(() => { setActiveNote(null); setRemaining(0); }, []);

  const toggleRecord = useCallback(() => {
    if (recording) {
      const start = recording.start;
      const end = Math.max(start + 0.3, lastPos.current);
      setRecording(null);
      onNoteCreated?.({ start_sec: start, end_sec: end });
    } else {
      if (activeNote) stopNote();
      setRecording({ start: lastPos.current });
      play();
    }
  }, [recording, activeNote, stopNote, play, onNoteCreated]);

  useEffect(() => {
    const onKey = (e) => {
      if (!(e.target instanceof Element)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target.closest('input,textarea,[contenteditable]')) return;
      if (e.key.toLowerCase() === 'n') { e.preventDefault(); toggleRecord(); }
      if (e.key === 'Escape' && recording) setRecording(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleRecord, recording]);

  const onTick = () => {
    const m = mediaRef.current; if (!m) return;
    let t = m.currentTime;
    lastPos.current = t;

    /* Note loop bounds take priority over silence skipping and A→B */
    if (activeNote && t >= activeNote.end_sec - 0.05) {
      if (remaining === Infinity || (Number.isFinite(remaining) && remaining > 1)) {
        if (Number.isFinite(remaining)) setRemaining(r => r - 1);
        loopsDone.current++;
        m.currentTime = activeNote.start_sec;
        t = activeNote.start_sec;
      } else {
        stopNote(); pause();
        m.currentTime = activeNote.end_sec;
        setPos(activeNote.end_sec); onTime?.(activeNote.end_sec);
        persist(activeNote.end_sec);
        return;
      }
    } else if (ab && t >= ab.end - 0.05) {
      m.currentTime = ab.start; t = ab.start;
    } else if (skipSec > 0 && gaps.length) {
      const gap = gaps.find(g => t >= g.start && t < g.end - 0.1);
      if (gap) {
        const limit = activeNote ? activeNote.end_sec : Infinity;
        const target = Math.min(gap.end, limit);
        if (target > t) { m.currentTime = target; t = target; }
      }
    }
    setPos(t); onTime?.(t);
    if (Date.now() - saveTick.current > 2000) { saveTick.current = Date.now(); persist(t); }
  };

  useEffect(() => {
    const m = mediaRef.current; if (!m) return;
    m.playbackRate = speed;
  }, [speed, src]);

  /* Persist on unmount only, using the latest prefs/position via a ref. */
  const persistRef = useRef(persist);
  persistRef.current = persist;
  useEffect(() => () => persistRef.current(lastPos.current), []);

  return (
    <div className="player lec-player">
      <style>{PLAYER_CSS}</style>

      <div className="lec-player-head">
        <span className="lec-player-title">شريط التشغيل</span>
        <div className="lec-badges">
          {src
            ? <span className="chip lec-badge">
                {canVideo && !listenOnly ? <><Video size={14} aria-hidden="true" /> فيديو</> : <><Volume2 size={14} aria-hidden="true" /> صوت</>}
              </span>
            : <span className="chip lec-badge">نص فقط</span>}
          {recording && <span className="chip lec-badge lec-badge-rec" role="status">● تسجيل ملاحظة</span>}
          {activeNote && !recording && <span className="chip lec-badge lec-badge-note" role="status">ملاحظة نشطة</span>}
        </div>
      </div>

      <div className="lec-media">
        {src ? (
          canVideo && !listenOnly
            ? <video ref={mediaRef} src={src} controls={false} playsInline preload="metadata"
                onLoadedMetadata={applyInitialSeek} onCanPlay={applyInitialSeek}
                onTimeUpdate={onTick} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
                onEnded={() => setPlaying(false)} onClick={() => playing ? pause() : play()} />
            : <div className="lec-audio-deck">
                <audio ref={mediaRef} src={src} controls={false} preload="metadata"
                  onLoadedMetadata={applyInitialSeek} onCanPlay={applyInitialSeek}
                  onTimeUpdate={onTick} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
                  onEnded={() => setPlaying(false)} />
                <span className="lec-audio-icon" aria-hidden="true"><Volume2 size={20} /></span>
                <span className="lec-audio-text">{playing ? 'جارٍ الاستماع' : 'جاهز للاستماع'}</span>
                <span className="num small">{hms(duration)}</span>
              </div>
        ) : (
          <div className="lec-empty-media">الوسائط محذوفة (وضع «نص فقط») — النص والتوقيتات متاحة كاملة</div>
        )}
      </div>

      <SentenceBox segments={lecture.segments || []} activeSec={activeSec} notes={notes}
        autoFollow={autoFollow} onAutoFollowChange={v => { setAutoFollow(v); persist(lastPos.current, { auto_follow: v }); }}
        onNoteAtSentence={onNoteAtSentence || onNoteCreated} playing={playing}
        onSeek={onSentenceSeek} onOpenReader={onOpenReader} />

      <div className="lec-timeline m-well">
        <SanadStrip duration={duration} position={pos} notes={notes} activeNote={activeNote}
          onSeek={seek} onNoteClick={n => startNote(n)} />
      </div>

      <div className="lec-controls">
        <div className="lec-control-row lec-transport" role="group" aria-label="التحكم بالتشغيل">
          <button className="icon-btn" onClick={() => seek(pos - 10)} title="رجوع ١٠ ثوان" aria-label="رجوع ١٠ ثوان"><RotateCcw size={18} /></button>
          <button className="btn primary lec-play-btn" onClick={() => playing ? pause() : play()} disabled={!src}>
            {playing ? <Pause size={18} /> : <Play size={18} />} {playing ? 'إيقاف' : 'تشغيل'}
          </button>
          <button className="icon-btn" onClick={() => seek(pos + 10)} title="تقديم ١٠ ثوان" aria-label="تقديم ١٠ ثوان"><RotateCw size={18} /></button>
          <span className="num small lec-time">{hms(pos)} / {hms(duration)}</span>
        </div>

        <div className="lec-control-row" role="group" aria-label="إعدادات التشغيل">
          <span className="lec-group-label">إعدادات التشغيل</span>
          <select className="chip" aria-label="سرعة التشغيل" value={speed}
            onChange={e => { const v = Number(e.target.value); setSpeed(v); persist(lastPos.current, { speed: v }); }}>
            {SPEEDS.map(s => <option key={s} value={s}>{s}x</option>)}
          </select>
          <select className="chip" aria-label="تخطي الصمت" value={skipSec}
            onChange={e => { const v = Number(e.target.value); setSkipSec(v); persist(lastPos.current, { skip_silence: v }); }}>
            <option value={0}>بلا تخطي صمت</option><option value={2}>تخطي صمت ≥٢ث</option><option value={4}>تخطي صمت ≥٤ث</option>
          </select>
          {canVideo && <button className={`chip ${listenOnly ? 'active' : ''}`} onClick={() => {
            const v = !listenOnly; setListenOnly(v); persist(lastPos.current, { listen_only: v });
          }}><Volume2 size={14} /> استماع فقط</button>}
        </div>

        <div className="lec-control-row" role="group" aria-label="الملاحظات والتكرار">
          <span className="lec-group-label">الملاحظات والتكرار</span>
          <button className={`btn lec-record-btn ${recording ? 'danger' : 'primary'}`} onClick={toggleRecord} disabled={!src}>
            {recording ? <Square size={14} /> : <CircleDot size={14} />}
            {recording ? `إيقاف الملاحظة · ${shortTime(lastPos.current - recording.start)}` : 'ابدأ ملاحظة'}
          </button>
          <span className="lec-shortcut">اختصار <kbd className="lec-kbd">N</kbd></span>
          <button className={`chip ${ab ? 'active' : ''}`} onClick={() => setAb(ab ? null : { start: pos, end: duration > 0 ? Math.min(duration, pos + 30) : pos + 30 })}>
            <Scissors size={13} /> {ab ? `A→B ${shortTime(ab.start)}–${shortTime(ab.end)}` : 'تكرار A→B'}
          </button>
          <select className="chip" aria-label="وضع تشغيل الملاحظة" value={loopMode}
            onChange={e => { setLoopMode(e.target.value); persist(lastPos.current, { loop_mode: e.target.value }); }}>
            {LOOP_MODES.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
          {loopMode === 'count' && <input className="chip lec-repeat-input" type="number" min={1} max={99} value={repeatN}
            onChange={e => setRepeatN(Math.max(1, Number(e.target.value) || 1))} aria-label="عدد مرات التكرار" />}
          {activeNote && (
            <button className="chip active" onClick={stopNote}>
              <Repeat size={13} /> {activeNote.title || 'ملاحظة'} · {Number.isFinite(remaining) ? remaining : '∞'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
