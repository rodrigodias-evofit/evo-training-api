import type { WeekDraft } from './week.js';

/** L-39: a IA só vê `e1`, `e2`, ... O slug e o uuid do catálogo nunca vão ao fornecedor. */
export class ExerciseAliases {
  private readonly toRealMap = new Map<string, string>(); // 'e3' -> exercise id real (uuid do catálogo = ExerciseRef.code do motor)
  private readonly toShortMap = new Map<string, string>();

  /** Ordem de entrada = numeração; ids repetidos entram uma vez. */
  static from(realIds: readonly string[]): ExerciseAliases {
    const a = new ExerciseAliases();
    let n = 0;
    for (const id of realIds) {
      if (a.toShortMap.has(id)) continue;
      n += 1;
      a.toShortMap.set(id, `e${n}`);
      a.toRealMap.set(`e${n}`, id);
    }
    return a;
  }
  toShort(realId: string): string | null {
    return this.toShortMap.get(realId) ?? null;
  }
  /** null = código que não existe no pedido: a resposta inteira é rejeitada. */
  toReal(shortId: string): string | null {
    return this.toRealMap.get(shortId) ?? null;
  }
  shortIds(): Set<string> {
    return new Set(this.toRealMap.keys());
  }
  /** Devolve uma cópia do rascunho com `exercise` real. Só roda depois de acceptWeekDraft ter conferido que todo código existe. */
  translate(d: WeekDraft): WeekDraft {
    return {
      ...d,
      days: d.days.map((day) => ({
        ...day,
        blocks: day.blocks.map((b) => ({
          ...b,
          items: b.items.map((it) => {
            const real = this.toReal(it.exercise);
            if (real === null) throw new Error('código de exercício fora do pedido'); // erro de programa: acceptWeekDraft confere antes
            return { ...it, exercise: real };
          }),
        })),
      })),
    };
  }
}
