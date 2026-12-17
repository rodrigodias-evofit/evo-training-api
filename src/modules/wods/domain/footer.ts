import { trioCheck } from '../../../method/index.js';
import { wodTexts } from '../../../platform/errors/messages.pt-BR.js';
import type { PairSplit, WodModality } from './wod.types.js';

interface FooterShape {
  modality: WodModality;
  pairSplit: PairSplit | null;
  blocks: Array<{ movements: Array<{ exerciseId: string; reps: number | null }> }>;
}

/**
 * Rodapé de divisão. Dupla: revezam ou divisão livre. Trio: repetições por atleta (`reps ÷ 3`); um número só quando todos os
 * movimentos com repetição dão o mesmo, senão um por movimento. Repetição que não divide por 3 não entra (a validação a recusa antes).
 */
export function footerSplit(input: FooterShape, nameOf: (id: string) => string): string | null {
  if (input.modality === 'pair') return input.pairSplit === 'alternate' ? wodTexts.pairAlternate : wodTexts.pairFree;
  if (input.modality !== 'trio') return null;
  const perAthlete: Array<{ id: string; n: number }> = [];
  for (const b of input.blocks) {
    for (const m of b.movements) {
      if (m.reps === null) continue;
      const c = trioCheck(m.reps);
      if (c.ok && c.perAthlete !== null) perAthlete.push({ id: m.exerciseId, n: c.perAthlete });
    }
  }
  if (perAthlete.length === 0) return null;
  if (new Set(perAthlete.map((p) => p.n)).size === 1) return wodTexts.perAthlete(perAthlete[0]!.n);
  return perAthlete.map((p) => wodTexts.perAthleteNamed(nameOf(p.id), p.n)).join(' · ');
}
