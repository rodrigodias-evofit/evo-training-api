import { Injectable } from '@nestjs/common';
import type { ExerciseRef, Region } from '../../../method/index.js';
import { Db, dbEnumList } from '../../../platform/db/index.js';
import { EXERCISE_REGIONS } from '../domain/catalog-file.js';
import { ExerciseRepository, sortRegions, type ExerciseSqlRow } from '../infra/exercise.repository.js';

export interface ExerciseRow {
  id: string;
  tenantId: string | null;
  slug: string;
  namePt: string;
  patternCode: string;
  kind: 'strength' | 'gymnastics' | 'cardio' | 'accessory';
  isTechnique: boolean;
  highImpact: boolean;
  stressRegions: Region[];
  videoQuery: string;
  archived: boolean;
  equipment: string[];
  /** Equipamento ausente -> id do substituto (só substituto não arquivado). */
  substitutes: Record<string, string>;
}

/** Porta pública do catálogo para os outros módulos. Roda na equipe do contexto: a política do banco esconde as outras equipes. */
export abstract class CatalogReader {
  /** Base + equipe, sem arquivados. */
  abstract visible(): Promise<ExerciseRow[]>;
  /** Ids de outra equipe (ou inexistentes) não voltam. */
  abstract byIds(ids: string[], opts?: { includeArchived?: boolean }): Promise<ExerciseRow[]>;
  /** `ExerciseRef` do motor: `code` = id, `visible` = não arquivado. */
  abstract refs(opts?: { ids?: string[]; includeArchived?: boolean }): Promise<ExerciseRef[]>;
}

export function toRow(r: ExerciseSqlRow, substitutes: Record<string, string>): ExerciseRow {
  return {
    id: r.id,
    tenantId: r.tenant_id,
    slug: r.slug,
    namePt: r.name_pt,
    patternCode: r.pattern_code,
    kind: r.kind,
    isTechnique: r.is_technique,
    highImpact: r.high_impact,
    stressRegions: sortRegions(dbEnumList(EXERCISE_REGIONS, r.stress_regions, 'exercises.stress_regions')), // valor fora da lista: erro, nunca some calado
    videoQuery: r.video_query,
    archived: r.archived,
    equipment: r.equipment,
    substitutes,
  };
}

@Injectable()
export class CatalogReaderImpl extends CatalogReader {
  constructor(
    private readonly db: Db,
    private readonly repo: ExerciseRepository,
  ) {
    super();
  }

  visible(): Promise<ExerciseRow[]> {
    return this.load(null, false);
  }
  byIds(ids: string[], opts: { includeArchived?: boolean } = {}): Promise<ExerciseRow[]> {
    return ids.length === 0 ? Promise.resolve([]) : this.load(ids, opts.includeArchived === true);
  }
  async refs(opts: { ids?: string[]; includeArchived?: boolean } = {}): Promise<ExerciseRef[]> {
    const rows = opts.ids ? await this.byIds(opts.ids, opts) : await this.load(null, opts.includeArchived === true);
    return rows.map((r) => ({
      code: r.id,
      namePt: r.namePt,
      pattern: r.patternCode,
      kind: r.kind,
      isTechnique: r.isTechnique,
      highImpact: r.highImpact,
      stressRegions: r.stressRegions,
      equipment: r.equipment,
      substitutes: r.substitutes,
      visible: !r.archived,
    }));
  }

  private load(ids: string[] | null, includeArchived: boolean): Promise<ExerciseRow[]> {
    return this.db.transaction(async () => {
      const rows = await this.repo.rows(ids, includeArchived);
      if (rows.length === 0) return [];
      const subs = await this.repo.substitutesOf(rows.map((r) => r.id));
      return rows.map((r) =>
        toRow(r, Object.fromEntries(subs.filter((s) => s.exercise_id === r.id && !s.archived).map((s) => [s.missing_equipment_code, s.substitute_id]))),
      );
    });
  }
}
