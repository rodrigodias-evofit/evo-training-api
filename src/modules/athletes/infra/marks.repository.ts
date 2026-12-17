import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';

export interface MarkRow {
  exercise_id: string;
  one_rm_kg: string; // numeric como texto: sem perder casa decimal
  measured_on: string;
  source: 'tested' | 'estimated';
}

/** Marcas de 1RM. A marca vigente de cada exercício é a de `measured_on` mais recente. */
@Injectable()
export class MarksRepository {
  constructor(private readonly db: Db) {}

  current(athleteId: string): Promise<MarkRow[]> {
    return this.db.client().$queryRaw<MarkRow[]>`
      SELECT DISTINCT ON (exercise_id) exercise_id, one_rm_kg::text AS one_rm_kg, to_char(measured_on, 'YYYY-MM-DD') AS measured_on, source
      FROM athlete_marks WHERE athlete_id = ${athleteId}::uuid
      ORDER BY exercise_id, measured_on DESC`;
  }

  /** A marca vigente antes desta data (a do mesmo dia é a que está sendo corrigida). */
  async previousKg(athleteId: string, exerciseId: string, before: string): Promise<string | null> {
    const r = await this.db.client().$queryRaw<{ one_rm_kg: string }[]>`
      SELECT one_rm_kg::text AS one_rm_kg FROM athlete_marks
      WHERE athlete_id = ${athleteId}::uuid AND exercise_id = ${exerciseId}::uuid AND measured_on < ${before}::date
      ORDER BY measured_on DESC LIMIT 1`;
    return r[0]?.one_rm_kg ?? null;
  }

  async upsert(athleteId: string, exerciseId: string, kg: number, measuredOn: string, source: string): Promise<MarkRow> {
    const r = await this.db.client().$queryRaw<MarkRow[]>`
      INSERT INTO athlete_marks (tenant_id, athlete_id, exercise_id, one_rm_kg, measured_on, source)
      VALUES (app_tenant_id(), ${athleteId}::uuid, ${exerciseId}::uuid, ${kg}::numeric, ${measuredOn}::date, ${source})
      ON CONFLICT (athlete_id, exercise_id, measured_on) DO UPDATE SET one_rm_kg = EXCLUDED.one_rm_kg, source = EXCLUDED.source
      RETURNING exercise_id, one_rm_kg::text AS one_rm_kg, to_char(measured_on, 'YYYY-MM-DD') AS measured_on, source`;
    return r[0]!;
  }
}
