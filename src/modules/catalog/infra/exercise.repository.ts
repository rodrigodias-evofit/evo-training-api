import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { EXERCISE_REGIONS } from '../domain/catalog-file.js';

export interface ExerciseSqlRow {
  id: string;
  tenant_id: string | null;
  slug: string;
  name_pt: string;
  name_key: string;
  pattern_code: string;
  kind: 'strength' | 'gymnastics' | 'cardio' | 'accessory';
  is_technique: boolean;
  high_impact: boolean;
  stress_regions: string[];
  video_query: string;
  archived: boolean;
  equipment: string[];
}
export interface SubstituteSqlRow {
  exercise_id: string;
  missing_equipment_code: string;
  substitute_id: string;
  slug: string;
  name_pt: string;
  archived: boolean;
}
export interface Position {
  name_key: string;
  id: string;
}
export interface NewExercise {
  slug: string;
  namePt: string;
  nameKey: string;
  patternCode: string;
  kind: string;
  videoQuery: string;
  isTechnique: boolean;
  highImpact: boolean;
  stressRegions: string[];
  createdBy: string;
}
export interface ExercisePatch {
  namePt: string | null;
  nameKey: string | null;
  patternCode: string | null;
  kind: string | null;
  videoQuery: string | null;
  isTechnique: boolean | null;
  highImpact: boolean | null;
  stressRegions: string[] | null;
}

/** Regiões na ordem fixa da lista, para a resposta não depender da ordem em que foram gravadas. */
export const sortRegions = (r: readonly string[]): Array<(typeof EXERCISE_REGIONS)[number]> => EXERCISE_REGIONS.filter((x) => r.includes(x));

/** Lê e grava `exercises`, `exercise_equipment` e `exercise_substitutes` na transação atual. A política de banco decide o que a equipe vê e grava. */
@Injectable()
export class ExerciseRepository {
  constructor(private readonly db: Db) {}

  async codes(table: 'equipment_types' | 'movement_patterns'): Promise<Set<string>> {
    const rows =
      table === 'equipment_types'
        ? await this.db.client().$queryRaw<{ code: string }[]>`SELECT code FROM equipment_types`
        : await this.db.client().$queryRaw<{ code: string }[]>`SELECT code FROM movement_patterns`;
    return new Set(rows.map((r) => r.code));
  }

  listEquipment() {
    return this.db.client().$queryRaw<{ code: string; name_pt: string }[]>`SELECT code, name_pt FROM equipment_types ORDER BY sort, code`;
  }
  listPatterns() {
    return this.db.client().$queryRaw<{ code: string; name_pt: string }[]>`SELECT code, name_pt FROM movement_patterns ORDER BY name_pt, code`;
  }

  /** Lista com filtros, na ordem `name_key, id`. Pede uma linha a mais que o limite para saber se há próxima página. */
  list(p: {
    q: string | null; // já escapado para LIKE
    pattern: string | null;
    kind: string | null;
    equipment: string[] | null;
    includeArchived: boolean;
    after: Position | null;
    limit: number;
  }): Promise<ExerciseSqlRow[]> {
    return this.db.client().$queryRaw<ExerciseSqlRow[]>`
      SELECT e.id, e.tenant_id, e.slug, e.name_pt, e.name_key, e.pattern_code, e.kind, e.is_technique, e.high_impact, e.stress_regions, e.video_query,
        (e.archived_at IS NOT NULL) AS archived,
        ARRAY(SELECT ee.equipment_code FROM exercise_equipment ee JOIN equipment_types t ON t.code = ee.equipment_code WHERE ee.exercise_id = e.id ORDER BY t.sort, t.code) AS equipment
      FROM exercises e
      WHERE (${p.includeArchived}::boolean OR e.archived_at IS NULL)
        AND (${p.q}::text IS NULL OR e.name_key LIKE '%' || ${p.q}::text || '%' ESCAPE '\\')
        AND (${p.pattern}::text IS NULL OR e.pattern_code = ${p.pattern}::text)
        AND (${p.kind}::text IS NULL OR e.kind = ${p.kind}::text)
        AND (${p.equipment}::text[] IS NULL OR EXISTS (
          SELECT 1 FROM exercise_equipment ee WHERE ee.exercise_id = e.id AND ee.equipment_code = ANY(${p.equipment}::text[])))
        AND (${p.after?.name_key ?? null}::text IS NULL OR (e.name_key, e.id) > (${p.after?.name_key ?? null}::text, ${p.after?.id ?? null}::uuid))
      ORDER BY e.name_key, e.id LIMIT ${p.limit + 1}::int`;
  }

  /** Posição de um exercício na ordem da lista. O banco calcula a chave: o cursor leva só o id. */
  async position(id: string): Promise<Position | null> {
    const r = await this.db.client().$queryRaw<Position[]>`SELECT name_key, id FROM exercises WHERE id = ${id}::uuid`;
    return r[0] ?? null;
  }

  /** `ids` nulo = todos os visíveis. Ordem `name_key, id`. */
  rows(ids: string[] | null, includeArchived: boolean): Promise<ExerciseSqlRow[]> {
    return this.db.client().$queryRaw<ExerciseSqlRow[]>`
      SELECT e.id, e.tenant_id, e.slug, e.name_pt, e.name_key, e.pattern_code, e.kind, e.is_technique, e.high_impact, e.stress_regions, e.video_query,
        (e.archived_at IS NOT NULL) AS archived,
        ARRAY(SELECT ee.equipment_code FROM exercise_equipment ee JOIN equipment_types t ON t.code = ee.equipment_code WHERE ee.exercise_id = e.id ORDER BY t.sort, t.code) AS equipment
      FROM exercises e
      WHERE (${ids}::uuid[] IS NULL OR e.id = ANY(${ids}::uuid[])) AND (${includeArchived}::boolean OR e.archived_at IS NULL)
      ORDER BY e.name_key, e.id`;
  }

  async byId(id: string): Promise<ExerciseSqlRow | null> {
    return (await this.rows([id], true))[0] ?? null;
  }

  substitutesOf(exerciseIds: string[]): Promise<SubstituteSqlRow[]> {
    return this.db.client().$queryRaw<SubstituteSqlRow[]>`
      SELECT es.exercise_id, es.missing_equipment_code, es.substitute_id, s.slug, s.name_pt, (s.archived_at IS NOT NULL) AS archived
      FROM exercise_substitutes es JOIN exercises s ON s.id = es.substitute_id
      WHERE es.exercise_id = ANY(${exerciseIds}::uuid[])
      ORDER BY es.missing_equipment_code`;
  }

  /** Há exercício que impede este nome? Base não arquivada visível, ou qualquer da própria equipe (a restrição do banco também barra). */
  async nameTaken(nameKey: string, exceptId: string | null): Promise<boolean> {
    const r = await this.db.client().$queryRaw<unknown[]>`
      SELECT 1 FROM exercises
      WHERE name_key = ${nameKey} AND (tenant_id = app_tenant_id() OR (tenant_id IS NULL AND archived_at IS NULL))
        AND (${exceptId}::uuid IS NULL OR id <> ${exceptId}::uuid)
      LIMIT 1`;
    return r.length > 0;
  }

  async teamSlugsLike(prefix: string): Promise<Set<string>> {
    const like = `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const r = await this.db.client().$queryRaw<{ slug: string }[]>`
      SELECT slug FROM exercises WHERE tenant_id = app_tenant_id() AND slug LIKE ${like} ESCAPE '\\'`;
    return new Set(r.map((x) => x.slug));
  }

  async insert(e: NewExercise): Promise<string> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`
      INSERT INTO exercises (tenant_id, slug, name_pt, name_key, pattern_code, kind, video_query, is_technique, high_impact, stress_regions, created_by)
      VALUES (app_tenant_id(), ${e.slug}, ${e.namePt}, ${e.nameKey}, ${e.patternCode}, ${e.kind}, ${e.videoQuery}, ${e.isTechnique}, ${e.highImpact},
        ${e.stressRegions}::text[], ${e.createdBy}::uuid)
      RETURNING id`;
    return r[0]!.id;
  }

  async update(id: string, p: ExercisePatch): Promise<void> {
    await this.db.client().$executeRaw`
      UPDATE exercises SET
        name_pt = COALESCE(${p.namePt}::varchar, name_pt),
        name_key = COALESCE(${p.nameKey}::text, name_key),
        pattern_code = COALESCE(${p.patternCode}::text, pattern_code),
        kind = COALESCE(${p.kind}::text, kind),
        video_query = COALESCE(${p.videoQuery}::varchar, video_query),
        is_technique = COALESCE(${p.isTechnique}::boolean, is_technique),
        high_impact = COALESCE(${p.highImpact}::boolean, high_impact),
        stress_regions = COALESCE(${p.stressRegions}::text[], stress_regions)
      WHERE id = ${id}::uuid AND tenant_id = app_tenant_id()`;
  }

  async archive(id: string): Promise<void> {
    await this.db.client().$executeRaw`UPDATE exercises SET archived_at = COALESCE(archived_at, now()) WHERE id = ${id}::uuid AND tenant_id = app_tenant_id()`;
  }

  async replaceEquipment(id: string, codes: string[]): Promise<void> {
    await this.db.client().$executeRaw`DELETE FROM exercise_equipment WHERE exercise_id = ${id}::uuid AND tenant_id = app_tenant_id()`;
    if (codes.length > 0) {
      await this.db.client().$executeRaw`
        INSERT INTO exercise_equipment (tenant_id, exercise_id, equipment_code)
        SELECT app_tenant_id(), ${id}::uuid, c FROM unnest(${codes}::text[]) AS c`;
    }
  }

  /** Apaga os substitutos deste exercício cujo equipamento ausente saiu da lista, e os que apontam para ele agora que ele exige o equipamento ausente. */
  async dropStaleSubstitutes(id: string, equipment: string[]): Promise<void> {
    await this.db.client().$executeRaw`
      DELETE FROM exercise_substitutes
      WHERE tenant_id = app_tenant_id()
        AND ((exercise_id = ${id}::uuid AND NOT (missing_equipment_code = ANY(${equipment}::text[])))
          OR (substitute_id = ${id}::uuid AND missing_equipment_code = ANY(${equipment}::text[])))`;
  }

  async replaceSubstitutes(id: string, list: { missingEquipmentCode: string; substituteId: string }[]): Promise<void> {
    await this.db.client().$executeRaw`DELETE FROM exercise_substitutes WHERE exercise_id = ${id}::uuid AND tenant_id = app_tenant_id()`;
    for (const s of list) {
      await this.db.client().$executeRaw`
        INSERT INTO exercise_substitutes (tenant_id, exercise_id, missing_equipment_code, substitute_id)
        VALUES (app_tenant_id(), ${id}::uuid, ${s.missingEquipmentCode}, ${s.substituteId}::uuid)`;
    }
  }
}
