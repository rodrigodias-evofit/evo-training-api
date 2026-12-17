import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { isValidVideoQuery, normalizeVideoQuery } from '../../../method/index.js';
import { Db, isUniqueViolation } from '../../../platform/db/index.js';
import { AppError, NotFoundError } from '../../../platform/errors/index.js';
import { decodeIdCursor, encodeIdCursor } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { nameKey } from '../../../platform/text/index.js';
import type {
  createExerciseRequestSchema, exerciseDetailSchema, exerciseSchema, exercisesQuerySchema, setSubstitutesRequestSchema, updateExerciseRequestSchema,
} from '../api/dto/catalog.dto.js';
import { escapeLike, freeSlug, slugify } from '../domain/slug.js';
import { ExerciseRepository, sortRegions, type ExerciseSqlRow, type SubstituteSqlRow } from '../infra/exercise.repository.js';

export type ExerciseDto = z.infer<typeof exerciseSchema>;
export type ExerciseDetailDto = z.infer<typeof exerciseDetailSchema>;
type Query = z.infer<typeof exercisesQuerySchema>;
type CreateBody = z.infer<typeof createExerciseRequestSchema>;
type UpdateBody = z.infer<typeof updateExerciseRequestSchema>;
type SubstitutesBody = z.infer<typeof setSubstitutesRequestSchema>;

const toDto = (r: ExerciseSqlRow): ExerciseDto => ({
  id: r.id,
  slug: r.slug,
  namePt: r.name_pt,
  patternCode: r.pattern_code,
  kind: r.kind,
  isTechnique: r.is_technique,
  highImpact: r.high_impact,
  stressRegions: sortRegions(r.stress_regions) as ExerciseDto['stressRegions'],
  videoQuery: r.video_query,
  equipment: r.equipment,
  scope: r.tenant_id === null ? 'base' : 'team',
  archived: r.archived,
});
const toSubstitutes = (rows: SubstituteSqlRow[]) =>
  rows.map((s) => ({ missingEquipmentCode: s.missing_equipment_code, substitute: { id: s.substitute_id, slug: s.slug, namePt: s.name_pt } }));
const canManage = (actor: Actor) => actor.roles.admin || actor.roles.coach;
const invalid = () => new AppError('VALIDATION_FAILED', 422);

@Injectable()
export class CatalogService {
  constructor(
    private readonly db: Db,
    private readonly repo: ExerciseRepository,
  ) {}

  /** Rota 41. O cursor leva só o id do último item; a posição vem do banco. */
  list(actor: Actor, query: Query): Promise<{ items: ExerciseDto[]; nextCursor: string | null }> {
    const afterId = decodeIdCursor(query.cursor);
    const equipment = query.equipment === undefined ? null : [...new Set(query.equipment.split(',').map((c) => c.trim()))];
    const key = query.q === undefined ? null : nameKey(query.q);
    return this.db.transaction(async () => {
      if (query.pattern !== undefined && !(await this.repo.codes('movement_patterns')).has(query.pattern)) throw invalid();
      if (equipment !== null) {
        const known = await this.repo.codes('equipment_types');
        if (equipment.some((c) => !known.has(c))) throw invalid();
      }
      const after = afterId === null ? null : await this.repo.position(afterId);
      if (afterId !== null && !after) throw new AppError('VALIDATION_FAILED', 400); // o item do cursor não existe mais para esta equipe
      const rows = await this.repo.list({
        q: key === null ? null : escapeLike(key),
        pattern: query.pattern ?? null,
        kind: query.kind ?? null,
        equipment,
        includeArchived: query.includeArchived === 'true' && canManage(actor),
        after,
        limit: query.limit,
      });
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);
      return { items: page.map(toDto), nextCursor: rows.length > query.limit && last ? encodeIdCursor(last.id) : null };
    });
  }

  /** Rota 42. Outra equipe, inexistente e arquivado para o aluno respondem igual: 404. */
  detail(actor: Actor, id: string): Promise<ExerciseDetailDto> {
    return this.db.transaction(async () => {
      const row = await this.repo.byId(id);
      if (!row || (row.archived && !canManage(actor))) throw new NotFoundError();
      return this.detailOf(row);
    });
  }

  /** Rota 43. */
  async create(actor: Actor, body: CreateBody): Promise<ExerciseDetailDto> {
    const namePt = body.namePt.trim();
    const key = nameKey(namePt);
    const videoQuery = body.videoQuery ?? normalizeVideoQuery(namePt);
    if (!isValidVideoQuery(videoQuery)) throw new AppError('VIDEO_QUERY_INVALID', 422);
    const base = slugify(namePt);
    if (base.length < 2) throw invalid();
    return this.db.transaction(async () => {
      await this.assertCodes(body.patternCode, body.equipment);
      if (await this.repo.nameTaken(key, null)) throw new AppError('EXERCISE_NAME_TAKEN', 409);
      const slug = freeSlug(base, await this.repo.teamSlugsLike(base));
      if (slug === null) throw invalid();
      let id: string;
      try {
        id = await this.repo.insert({
          slug, namePt, nameKey: key, patternCode: body.patternCode, kind: body.kind, videoQuery, isTechnique: body.isTechnique, highImpact: body.highImpact,
          stressRegions: sortRegions(body.stressRegions), createdBy: actor.userId,
        });
      } catch (e) {
        throw this.mapWriteError(e);
      }
      await this.repo.replaceEquipment(id, body.equipment);
      return this.detailOf((await this.repo.byId(id))!);
    });
  }

  /** Rota 44. */
  async update(id: string, body: UpdateBody): Promise<ExerciseDetailDto> {
    const namePt = body.namePt?.trim();
    if (namePt !== undefined && nameKey(namePt) === '') throw invalid();
    if (body.videoQuery !== undefined && !isValidVideoQuery(body.videoQuery)) throw new AppError('VIDEO_QUERY_INVALID', 422);
    return this.db.transaction(async () => {
      await this.ownRow(id);
      await this.assertCodes(body.patternCode, body.equipment ?? []);
      const key = namePt === undefined ? null : nameKey(namePt);
      if (key !== null && (await this.repo.nameTaken(key, id))) throw new AppError('EXERCISE_NAME_TAKEN', 409);
      try {
        await this.repo.update(id, {
          namePt: namePt ?? null, nameKey: key, patternCode: body.patternCode ?? null, kind: body.kind ?? null, videoQuery: body.videoQuery ?? null,
          isTechnique: body.isTechnique ?? null, highImpact: body.highImpact ?? null,
          stressRegions: body.stressRegions === undefined ? null : sortRegions(body.stressRegions),
        });
      } catch (e) {
        throw this.mapWriteError(e);
      }
      if (body.equipment !== undefined) {
        await this.repo.replaceEquipment(id, body.equipment);
        await this.repo.dropStaleSubstitutes(id, body.equipment);
      }
      return this.detailOf((await this.repo.byId(id))!);
    });
  }

  /** Rota 45. Repetir também responde 204 e mantém o primeiro `archived_at`. */
  archive(id: string): Promise<void> {
    return this.db.transaction(async () => {
      await this.ownRow(id);
      await this.repo.archive(id);
    });
  }

  /** Rota 46. Troca a lista inteira; qualquer item recusado desfaz tudo. */
  setSubstitutes(id: string, body: SubstitutesBody): Promise<{ substitutes: ExerciseDetailDto['substitutes'] }> {
    return this.db.transaction(async () => {
      const row = await this.ownRow(id);
      const seen = new Set<string>();
      const refused = (index: number, reason: string) => new AppError('SUBSTITUTE_INVALID', 422, [{ index, reason }]);
      for (const [index, s] of body.substitutes.entries()) {
        if (!row.equipment.includes(s.missingEquipmentCode)) throw refused(index, 'not_required');
        if (seen.has(s.missingEquipmentCode)) throw refused(index, 'duplicate');
        seen.add(s.missingEquipmentCode);
        if (s.substituteId === id) throw refused(index, 'self');
        const sub = await this.repo.byId(s.substituteId); // a política de banco esconde exercício de outra equipe
        if (!sub) throw refused(index, 'not_found');
        if (sub.archived) throw refused(index, 'archived');
        if (sub.equipment.includes(s.missingEquipmentCode)) throw refused(index, 'requires_missing');
      }
      try {
        await this.repo.replaceSubstitutes(id, body.substitutes);
      } catch (e) {
        throw this.mapWriteError(e);
      }
      return { substitutes: toSubstitutes(await this.repo.substitutesOf([id])) };
    });
  }

  /** Linha da equipe para escrever: base responde 403, outra equipe ou inexistente 404. */
  private async ownRow(id: string): Promise<ExerciseSqlRow> {
    const row = await this.repo.byId(id);
    if (!row) throw new NotFoundError();
    if (row.tenant_id === null) throw new AppError('EXERCISE_READONLY', 403);
    return row;
  }

  private async assertCodes(patternCode: string | undefined, equipment: string[]): Promise<void> {
    if (patternCode !== undefined && !(await this.repo.codes('movement_patterns')).has(patternCode)) throw invalid();
    if (equipment.length > 0) {
      const known = await this.repo.codes('equipment_types');
      if (equipment.some((c) => !known.has(c))) throw invalid();
    }
  }

  private mapWriteError(e: unknown): unknown {
    if (isUniqueViolation(e, 'exercises_name_key_uq')) return new AppError('EXERCISE_NAME_TAKEN', 409);
    if (isUniqueViolation(e, 'exercises_slug_uq') || isUniqueViolation(e, 'exercise_substitutes_uq')) return invalid();
    return e;
  }

  private async detailOf(row: ExerciseSqlRow): Promise<ExerciseDetailDto> {
    return { ...toDto(row), substitutes: toSubstitutes(await this.repo.substitutesOf([row.id])) };
  }
}
