import { Injectable } from '@nestjs/common';
import type { BlockKind, ExerciseRef, Format, Phase, WeekItem, WeekTree } from '../../../method/index.js';
import type { TreeDay } from '../domain/week.types.js';
import { ExerciseLookup } from '../infra/exercise-lookup.js';
import { WeeksRepository } from '../infra/weeks.repository.js';
import { TreeReader, exerciseIdsOf } from './tree-reader.js';

/** Árvore gravada para a árvore que o motor valida. `refs` e `videoQueries` vêm do catálogo visível. Sem tradução de vocabulário. */
export function toMethodTree(days: TreeDay[], refs: ReadonlyMap<string, ExerciseRef>, videoQueries: ReadonlyMap<string, string>): WeekTree {
  return {
    days: days.map((d) => ({
      dayIndex: d.dayIndex,
      items: d.blocks.flatMap((b) =>
        b.items.flatMap((i): WeekItem[] => {
          const exercise = refs.get(i.exerciseId);
          if (!exercise) return []; // não acontece: a chave estrangeira e o catálogo da equipe garantem o exercício
          return [{
            id: i.id, exercise, blockKind: b.kind as BlockKind, part: b.part, position: i.position, sets: i.sets, reps: i.reps, durationSec: i.durationSec, restSec: i.restSec ?? null,
            distanceM: i.distanceM, calories: i.calories, load: { kind: i.loadKind, value: i.loadValue }, format: b.format as Format | null,
            formatParams: Object.fromEntries(Object.entries(b.formatParams).filter((e): e is [string, number] => e[1] !== null)), groupMode: 'solo',
            videoQuery: videoQueries.get(i.exerciseId) ?? null, changeState: i.change?.state ?? null,
          }];
        }),
      ),
    })),
  };
}

export interface PreviousWeek { versionId: string; phase: Phase; days: TreeDay[]; tree: WeekTree }

/** Semana anterior publicada (a base da IA e do motor). A HIST-ET-014 e a 015 reutilizam este montador. */
@Injectable()
export class WeekMethodContext {
  constructor(
    private readonly repo: WeeksRepository,
    private readonly reader: TreeReader,
    private readonly lookup: ExerciseLookup,
  ) {}

  async previousPublished(athleteId: string, startDate: string): Promise<PreviousWeek | null> {
    const prev = await this.repo.previousPublished(athleteId, startDate);
    if (!prev) return null;
    const days = await this.reader.read(prev.versionId);
    const ids = exerciseIdsOf(days);
    const [refs, infos] = await Promise.all([this.lookup.refs(ids), this.lookup.infos(ids)]);
    const queries = new Map([...infos].map(([id, x]) => [id, x.videoQuery]));
    return { versionId: prev.versionId, phase: prev.phase, days, tree: toMethodTree(days, refs, queries) };
  }
}
