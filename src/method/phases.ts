import { INTENTS, type Intent, type Phase, type InjuryRef } from './types.js';

export type IntentReason = 'ok' | 'INJURY_ONLY_READAPT' | 'ONLY_DELOAD_AFTER_PEAK' | 'PEAK_AFTER_PEAK' | 'NOT_ALLOWED_FROM_PHASE';

export const hasActiveInjury = (injuries: InjuryRef[]): boolean => injuries.some(i => i.active);

type Row = Partial<Record<Intent, Phase>>;
// Ausente = proibido. 'readaptacao' das linhas sem lesão fica fora da tabela e é tratada abaixo.
const TABLE: Record<Phase | 'null', Row> = {
  null:        { progredir: 'base', segurar: 'base', renovar: 'base', progredir_carga_volume: 'base' },
  readaptacao: { progredir: 'base', segurar: 'readaptacao', renovar: 'readaptacao', progredir_carga_volume: 'readaptacao', readaptacao: 'readaptacao' },
  base:        { progredir: 'progressao', segurar: 'base', renovar: 'base', progredir_carga_volume: 'base' },
  progressao:  { progredir: 'progressao', segurar: 'progressao', renovar: 'progressao', progredir_carga_volume: 'progressao', pico: 'pico' },
  pico:        { deload: 'deload' },
  deload:      { progredir: 'recomeco', segurar: 'recomeco', renovar: 'recomeco', progredir_carga_volume: 'recomeco' },
  recomeco:    { progredir: 'progressao', segurar: 'recomeco', renovar: 'recomeco', progredir_carga_volume: 'progressao', pico: 'pico' },
};

export function nextPhase(prev: Phase | null, intent: Intent, hasInjury: boolean): Phase | null {
  if (hasInjury) return intent === 'readaptacao' ? 'readaptacao' : null;   // lesão ativa: só readaptação, em qualquer fase
  if (intent === 'readaptacao') return prev === 'readaptacao' ? 'readaptacao' : null;
  return TABLE[prev ?? 'null'][intent] ?? null;
}

export const allowedIntents = (prev: Phase | null, injury: boolean): Intent[] =>
  INTENTS.filter(i => nextPhase(prev, i, injury) !== null);

export function recommendedIntent(prev: Phase | null, injury: boolean, progressionStreak: number): Intent {
  if (injury) return 'readaptacao';
  if (prev === 'progressao') return progressionStreak >= 2 ? 'pico' : 'progredir';
  if (prev === 'pico') return 'deload';
  return 'progredir';
}

export function reasonForIntent(prev: Phase | null, intent: Intent, injury: boolean): IntentReason {
  if (injury && intent !== 'readaptacao') return 'INJURY_ONLY_READAPT';
  if (nextPhase(prev, intent, injury) !== null) return 'ok';
  if (prev === 'pico') return intent === 'pico' ? 'PEAK_AFTER_PEAK' : 'ONLY_DELOAD_AFTER_PEAK';
  return 'NOT_ALLOWED_FROM_PHASE';
}
