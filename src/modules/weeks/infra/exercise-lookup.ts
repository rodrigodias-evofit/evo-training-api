import { Injectable } from '@nestjs/common';
import type { ExerciseRef } from '../../../method/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { CatalogReader } from '../../catalog/index.js';

export interface ExerciseInfo { id: string; namePt: string; videoQuery: string; archived: boolean }

/** Única porta da árvore para o catálogo. Exercício de outra equipe (ou inexistente) não volta: a RLS do catálogo o esconde. */
@Injectable()
export class ExerciseLookup {
  constructor(private readonly catalog: CatalogReader) {}

  async infos(ids: string[]): Promise<Map<string, ExerciseInfo>> {
    const rows = await this.catalog.byIds([...new Set(ids)], { includeArchived: true });
    return new Map(rows.map((r) => [r.id, { id: r.id, namePt: r.namePt, videoQuery: r.videoQuery, archived: r.archived }]));
  }

  async refs(ids: string[]): Promise<Map<string, ExerciseRef>> {
    const unique = [...new Set(ids)];
    return new Map((await this.catalog.refs({ ids: unique, includeArchived: true })).map((r) => [r.code, r]));
  }

  /** `VALIDATION_FAILED` limpo antes do INSERT: o gatilho do banco é a segunda trava. */
  async assertVisible(ids: string[]): Promise<void> {
    const found = await this.infos(ids);
    const missing = [...new Set(ids)].find((id) => !found.has(id));
    if (missing) throw new AppError('VALIDATION_FAILED', 422, [{ exerciseId: missing }]);
  }
}
