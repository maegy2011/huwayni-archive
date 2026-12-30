export const toHindiDigits = (s) => String(s).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[+d]);
export function hms(sec = 0) {
  const s = Math.max(0, Math.floor(sec));
  return toHindiDigits(`${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`);
}
export function shortTime(sec = 0) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  return toHindiDigits(`${m}:${String(s % 60).padStart(2, '0')}`);
}
/** WCAG contrast guard for customizable accent colors. */
export function relativeLuminance(rgb) {
  const lin = rgb.map(v => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}
export function contrastRatio(a, b) {
  const l1 = relativeLuminance(a), l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
export function hexToRgb(hex) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : null;
}
/** Pick accessible foreground (#12110e or #faf8f3) for a given accent hex. */
export function onColor(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return '#faf8f3';
  return contrastRatio(rgb, [18, 17, 14]) >= contrastRatio(rgb, [250, 248, 243]) ? '#12110e' : '#faf8f3';
}
export const PRESETS = {
  olive_brass: { label: 'زيتوني ونحاسي', olive: '#5f8a66', brass: '#c59a54' },
  emerald_gold: { label: 'زمردي وذهبي', olive: '#2f8f6b', brass: '#d4a843' },
  ink_copper: { label: 'حبر ونحاس', olive: '#4a6f7a', brass: '#c08356' },
  plum_sand: { label: 'برقوقي ورملي', olive: '#7c5f7e', brass: '#c8a16b' },
};
