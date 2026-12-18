import { formatBadge, itemLimitViolations, type Format } from '../../../method/index.js';
import type { ExerciseAliases } from '../contracts/exercise-aliases.js';
import { WeekDraftSchema, type WeekDraft } from '../contracts/week.js';

export interface BaseItem {
  dayIndex: number;
  blockKind: string;
  exercise: string; // id curto
  loadKind: 'none' | 'pct_1rm' | 'rpe';
  loadValue: number | null;
}
/** Recebe o rascunho já TRADUZIDO (exercise = id real); devolve as `rule` de erro abertas, ex.: ['R06','R01']. A HIST-ET-013 liga o validateWeek do método. */
export type WeekValidator = (draft: WeekDraft) => string[];

/** O código vai em `reasons`, que volta ao fornecedor como dica: só código curto e sem espaço; o resto vira INVALID. */
const safe = (s: string): string => (/^[A-Za-z0-9_.-]{1,40}$/.test(s) ? s : 'INVALID');

/** O motor recusa formato sem o parâmetro obrigatório ou fora da faixa; sem esta conferência o erro só apareceria ao mostrar a semana. */
const formatOk = (format: Format | null, params: Record<string, number | null>): boolean => {
  if (format === null) return true;
  try {
    formatBadge(format, Object.fromEntries(Object.entries(params).filter((e): e is [string, number] => e[1] !== null)));
    return true;
  } catch {
    return false;
  }
};

/**
 * A resposta da IA é entrada não confiável. Uma única violação reprova a resposta inteira (RF-4.12).
 * Ordem: esquema fechado, dia e parte, parâmetros do formato, exercício dentro da lista, faixas do item (as da edição manual), mudança marcada,
 * e só então as regras duras do método.
 */
export function acceptWeekDraft(
  raw: unknown,
  ctx: { aliases: ExerciseAliases; base: BaseItem[]; validate: WeekValidator },
): { ok: true; draft: WeekDraft } | { ok: false; reasons: string[] } {
  const p = WeekDraftSchema.safeParse(raw);
  if (!p.success) return { ok: false, reasons: ['SCHEMA'] };
  const reasons: string[] = [];
  const days = new Set<number>();
  for (const d of p.data.days) {
    if (d.dayIndex < 1 || d.dayIndex > 7 || days.has(d.dayIndex)) reasons.push(`DAY_INDEX:${d.dayIndex}`);
    days.add(d.dayIndex);
    for (const b of d.blocks) {
      if (b.part < 1 || b.part > 2) reasons.push(`PART:${d.dayIndex}:${b.part}`);
      if (!formatOk(b.format, b.formatParams)) reasons.push(`FORMAT_PARAMS:${d.dayIndex}:${b.format}`);
      for (const it of b.items) {
        if (ctx.aliases.toReal(it.exercise) === null) reasons.push(`FORBIDDEN_EXERCISE:${safe(it.exercise)}`); // código desconhecido (e99, slug, uuid): rejeita a resposta inteira (L-39)
        // Mesmas faixas da edição manual (src/method/item-limits.ts): reps 5000, sets 99, pct_1rm 500 ou rpe 0 não chegam ao banco.
        for (const f of itemLimitViolations({ ...it, loadKind: it.load.kind, loadValue: it.load.value })) reasons.push(`LIMIT:${d.dayIndex}:${safe(it.exercise)}:${f}`);
        const base = ctx.base.find((x) => x.dayIndex === d.dayIndex && x.blockKind === b.kind && x.exercise === it.exercise);
        if (!base) {
          if (it.change) reasons.push(`CHANGE_WITHOUT_BASE:${d.dayIndex}:${safe(it.exercise)}`);
          continue;
        }
        const changed = base.loadKind !== it.load.kind || base.loadValue !== it.load.value;
        const ok = !it.change
          ? !changed
          : changed && it.change.field === it.load.kind && base.loadKind === it.load.kind && it.change.from === base.loadValue && it.change.to === it.load.value;
        if (!ok) reasons.push(`UNMARKED_CHANGE:${d.dayIndex}:${b.kind}:${safe(it.exercise)}`);
      }
    }
  }
  if (reasons.length > 0) return { ok: false, reasons };
  const real = ctx.aliases.translate(p.data); // só depois de todo código existir
  for (const r of ctx.validate(real)) reasons.push(`HARD:${r}`);
  return reasons.length ? { ok: false, reasons } : { ok: true, draft: real };
}
