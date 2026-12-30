import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, RotateCw, Volume2, Video, CircleDot, Square, Repeat, Scissors, Check } from 'lucide-react';
import SanadStrip from './SanadStrip';
import { url, post } from '../api';
import { hms, shortTime } from '../utils';

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const LOOP_MODES = [
  { id: 'once', label: 'مرة واحدة' },
  { id: 'count', label: 'عدد مرات' },
  { id: 'forever', label: 'دائماً' },
];

export default function PlayerDeck({ lecture, notes = [], onTime, onNoteCreated, onToast }) {
  const mediaRef = useRef(null);
  const prefs = useMemo(() => ({
    speed: 1, skip_silence: 2, listen_only: false, loop_mode: 'once', repeat_n: 2, ...(lecture.playback_prefs || {}),
  }), [lecture.playback_prefs]);
  const [speed, setSpeed] = useState(prefs.speed);
  const [skipSec, setSkipSec] = useState(prefs.skip_silence);
  const [listenOnly, setListenOnly] = useState(prefs.listen_only || lecture.media_state === 'audio_only');
  const [loopMode, setLoopMode] = useState(prefs.loop_mode);
  const [repeatN, setRepeatN] = useState(prefs.repeat_n);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(lecture.last_position_sec || 0);
  const [activeNote, setActiveNote] = useState(null);
  const [remaining, setRemaining] = useState(0);
  const [recording, setRecording] = useState(null); // { start }
  const [ab, setAb] = useState(null);
  const saveTick = useRef(0);
  const loopsDone = useRef(0);
  const lastPos = useRef(pos);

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
      playback_prefs: { speed, skip_silence: skipSec, listen_only: listenOnly, loop_mode: loopMode, repeat_n: repeatN, ...extra },
    }).catch(() => {});
  }, [lecture.id, speed, skipSec, listenOnly, loopMode, repeatN]);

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

  useEffect(() => () => persist(lastPos.current), [persist]);

  return (
    <div className="player">
      {src ? (
        canVideo && !listenOnly
          ? <video ref={mediaRef} src={src} controls={false} playsInline preload="metadata"
              onTimeUpdate={onTick} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
              onEnded={() => setPlaying(false)} onClick={() => playing ? pause() : play()} />
          : <audio ref={mediaRef} src={src} controls={false} preload="metadata"
              onTimeUpdate={onTick} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
              onEnded={() => setPlaying(false)} />
      ) : (
        <div className="empty" style={{ padding: 24 }}>الوسائط محذوفة (وضع «نص فقط») — النص والتوقيتات متاحة كاملة</div>
      )}
      <div style={{ marginBlock: 12 }}>
        <SanadStrip duration={duration} position={pos} notes={notes} activeNote={activeNote}
          onSeek={seek} onNoteClick={n => startNote(n)} />
      </div>
      <div className="row wrap" style={{ gap: 6 }}>
        <button className="icon-btn" onClick={() => seek(pos - 10)} title="رجوع ١٠ ثوان"><RotateCcw size={18} /></button>
        <button className="btn primary" onClick={() => playing ? pause() : play()} disabled={!src}>
          {playing ? <Pause size={18} /> : <Play size={18} />} {playing ? 'إيقاف' : 'تشغيل'}
        </button>
        <button className="icon-btn" onClick={() => seek(pos + 10)} title="تقديم ١٠ ثوان"><RotateCw size={18} /></button>
        <span className="num small muted">{hms(pos)} / {hms(duration)}</span>
        <span style={{ flex: 1 }} />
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
      <div className="row wrap mt-2" style={{ gap: 8 }}>
        <button className={`btn sm ${recording ? 'danger' : 'primary'}`} onClick={toggleRecord} disabled={!src}>
          {recording ? <Square size={14} /> : <CircleDot size={14} />}
          {recording ? `إيقاف الملاحظة · ${shortTime(lastPos.current - recording.start)}` : 'ابدأ ملاحظة'}
        </button>
        <span className="small muted">اختصار <kbd>N</kbd></span>
        <span style={{ flex: 1 }} />
        <button className={`chip ${ab ? 'active' : ''}`} onClick={() => setAb(ab ? null : { start: pos, end: Math.min(duration, pos + 30) })}>
          <Scissors size={13} /> {ab ? `A→B ${shortTime(ab.start)}–${shortTime(ab.end)}` : 'تكرار A→B'}
        </button>
        <select className="chip" aria-label="وضع تشغيل الملاحظة" value={loopMode}
          onChange={e => { setLoopMode(e.target.value); persist(lastPos.current, { loop_mode: e.target.value }); }}>
          {LOOP_MODES.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
        {loopMode === 'count' && <input className="chip" type="number" min={1} max={99} value={repeatN}
          onChange={e => setRepeatN(Math.max(1, Number(e.target.value) || 1))} style={{ width: 56 }} aria-label="عدد مرات التكرار" />}
        {activeNote && (
          <button className="chip active" onClick={stopNote}>
            <Repeat size={13} /> {activeNote.title || 'ملاحظة'} · {Number.isFinite(remaining) ? remaining : '∞'}
          </button>
        )}
      </div>
    </div>
  );
}
