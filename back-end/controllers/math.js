export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function movingAvg(history, pathFn, n = 20) {
  const slice = history.slice(-n);
  if (slice.length === 0) return null;
  const s = slice.reduce((acc, p) => acc + pathFn(p), 0);
  return s / slice.length;
}

export function rateOfChange(history, pathFn, secondsBack = 30) {
  if (history.length < 2) return null;
  const now = history[history.length - 1];
  const idx = Math.max(0, history.length - 1 - secondsBack);
  const prev = history[idx];
  const vNow = pathFn(now);
  const vPrev = pathFn(prev);
  const dtSec = Math.max(1, history.length - 1 - idx);
  return ((vNow - vPrev) / dtSec) * 60;
}
