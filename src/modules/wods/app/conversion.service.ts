import { Injectable } from '@nestjs/common';
import { RUN_EQUIVALENTS } from '../../../method/index.js';
import { Db } from '../../../platform/db/index.js';
import { CatalogReader } from '../../catalog/index.js';
import { AthleteEquipmentReader } from '../domain/athlete-ports.js';
import type { ConversionSuggestionDto, WodDto } from '../domain/wod.types.js';
import { CohortRepository } from '../infra/cohort.repository.js';

/** Texto da tabela do motor para (equipamento ausente, calorias do movimento). Sem linha na tabela: nulo. */
export function conversionText(equipment: string, calories: number | null): string | null {
  if (equipment !== 'bike' || calories === null) return null;
  for (const [runM, row] of Object.entries(RUN_EQUIVALENTS)) {
    if (row.bikeCal.includes(calories)) return `Corrida de ${runM} m`;
  }
  return null;
}

@Injectable()
export class ConversionService {
  constructor(
    private readonly db: Db,
    private readonly cohorts: CohortRepository,
    private readonly catalog: CatalogReader,
    private readonly equipment: AthleteEquipmentReader,
  ) {}

  /** Uma sugestão por movimento e equipamento que ao menos um aluno-alvo não tem. Devolve só contagens, nunca nomes. */
  suggest(wod: WodDto): Promise<ConversionSuggestionDto[]> {
    return this.db.transaction(async () => {
      const exerciseIds = [...new Set(wod.blocks.flatMap((b) => b.movements.map((m) => m.exerciseId)))];
      const rows = new Map((await this.catalog.byIds(exerciseIds, { includeArchived: true })).map((e) => [e.id, e]));
      if (![...rows.values()].some((e) => e.equipment.length > 0)) return [];
      const targets = await this.cohorts.targetAthleteIds(wod.cohortId);
      if (targets.length === 0) return [];
      const owned = await this.equipment.equipmentOf(targets);
      const out: ConversionSuggestionDto[] = [];
      for (const b of wod.blocks) {
        for (const m of b.movements) {
          for (const code of [...(rows.get(m.exerciseId)?.equipment ?? [])].sort()) {
            const missing = targets.filter((id) => !owned.get(id)?.has(code)).length;
            if (missing === 0) continue;
            out.push({
              blockPosition: b.position,
              movementPosition: m.position,
              exerciseId: m.exerciseId,
              missingEquipment: code,
              athletesMissing: missing,
              conversion: conversionText(code, m.calories),
            });
          }
        }
      }
      return out;
    });
  }
}
