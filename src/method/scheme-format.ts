import type { WeekItem } from './types.js';

const num = (n: number): string => String(n).replace('.', ',');

export function formatScheme(i: Pick<WeekItem, 'sets' | 'reps' | 'durationSec' | 'distanceM' | 'calories' | 'load'>): string {
  let base = '';
  if (i.sets != null && i.reps != null) base = `${i.sets}x${i.reps}`;
  else if (i.reps != null) base = `${i.reps} reps`;
  else if (i.durationSec != null) {
    const s = i.durationSec;
    base = s < 60 ? `${s}s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  } else if (i.distanceM != null) base = i.distanceM >= 1000 ? `${num(i.distanceM / 1000)} km` : `${i.distanceM} m`;
  else if (i.calories != null) base = `${i.calories} cal`;

  let load = '';
  const v = i.load.value;
  if (v != null) {
    if (i.load.kind === 'pct_1rm') load = ` @ ${num(v)}%`;
    else if (i.load.kind === 'rpe') load = ` @ RPE ${num(v)}`;
    else if (i.load.kind === 'kg') load = ` @ ${num(v)} kg`;
  }
  return (base + load).trimStart();
}
