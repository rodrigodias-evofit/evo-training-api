import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import type { BlockInput, FormatParams, WodInput, WodState } from '../domain/wod.types.js';

export interface WodRow {
  id: string;
  title: string;
  format: string;
  format_params: FormatParams;
  time_cap_sec: number | null;
  modality: string;
  pair_split: string | null;
  state: WodState;
  cohort_id: string | null;
  cohort_name: string | null;
  notes: string | null;
  published_at: Date | null;
  author_id: string;
  created_at: Date;
  updated_at: Date;
}
export interface WodListRow {
  id: string;
  title: string;
  format: string;
  modality: string;
  state: WodState;
  cohort_id: string | null;
  cohort_name: string | null;
  published_at: Date | null;
  updated_at: Date;
}
export interface MovementRow {
  id: string;
  block_id: string;
  position: number;
  exercise_id: string;
  reps: number | null;
  duration_sec: number | null;
  distance_m: number | null;
  calories: number | null;
  rx_text: string | null;
  scaled_exercise_id: string | null;
  scaled_text: string | null;
}
export interface BlockRow {
  id: string;
  position: number;
  title: string | null;
  description: string | null;
}

/** Todas as consultas rodam na transação atual, na equipe do contexto (RLS). */
@Injectable()
export class WodRepository {
  constructor(private readonly db: Db) {}

  async byId(id: string, opts: { lock?: boolean } = {}): Promise<WodRow | null> {
    // FOR UPDATE não vale com LEFT JOIN no lado anulável; a trava é só na linha do WOD.
    const r = opts.lock
      ? await this.db.client().$queryRaw<WodRow[]>`
          SELECT w.id, w.title, w.format, w.format_params, w.time_cap_sec, w.modality, w.pair_split, w.state, w.cohort_id,
             c.name AS cohort_name, w.notes, w.published_at, w.author_id, w.created_at, w.updated_at FROM wods w LEFT JOIN cohorts c ON c.id = w.cohort_id WHERE w.id = ${id}::uuid FOR UPDATE OF w`
      : await this.db.client().$queryRaw<WodRow[]>`
          SELECT w.id, w.title, w.format, w.format_params, w.time_cap_sec, w.modality, w.pair_split, w.state, w.cohort_id,
             c.name AS cohort_name, w.notes, w.published_at, w.author_id, w.created_at, w.updated_at FROM wods w LEFT JOIN cohorts c ON c.id = w.cohort_id WHERE w.id = ${id}::uuid`;
    return r[0] ?? null;
  }

  /** WOD publicado e visível a este aluno: da turma de que ele é membro, ou da equipe inteira. Rascunho nunca. */
  async publishedVisibleTo(athleteId: string, wodId: string): Promise<WodRow | null> {
    const r = await this.db.client().$queryRaw<WodRow[]>`
      SELECT w.id, w.title, w.format, w.format_params, w.time_cap_sec, w.modality, w.pair_split, w.state, w.cohort_id,
             c.name AS cohort_name, w.notes, w.published_at, w.author_id, w.created_at, w.updated_at FROM wods w LEFT JOIN cohorts c ON c.id = w.cohort_id
      WHERE w.id = ${wodId}::uuid AND w.state = 'published'
        AND (w.cohort_id IS NULL OR EXISTS (SELECT 1 FROM cohort_members m WHERE m.cohort_id = w.cohort_id AND m.athlete_id = ${athleteId}::uuid))`;
    return r[0] ?? null;
  }

  /** Ids dos WOD publicados visíveis ao aluno nos últimos `sinceDays` dias, do mais novo para o mais antigo. */
  async publishedIdsFor(athleteId: string, sinceDays: number): Promise<string[]> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`
      SELECT w.id FROM wods w
      WHERE w.state = 'published' AND w.published_at >= now() - make_interval(days => ${sinceDays}::int)
        AND (w.cohort_id IS NULL OR EXISTS (SELECT 1 FROM cohort_members m WHERE m.cohort_id = w.cohort_id AND m.athlete_id = ${athleteId}::uuid))
      ORDER BY w.published_at DESC, w.id DESC`;
    return r.map((x) => x.id);
  }

  list(p: { state: WodState | null; afterId: string | null; limit: number }): Promise<WodListRow[]> {
    return this.db.client().$queryRaw<WodListRow[]>`
      SELECT w.id, w.title, w.format, w.modality, w.state, w.cohort_id, c.name AS cohort_name, w.published_at, w.updated_at
      FROM wods w LEFT JOIN cohorts c ON c.id = w.cohort_id
      WHERE (${p.state}::text IS NULL OR w.state = ${p.state}::text)
        AND (${p.afterId}::uuid IS NULL OR w.id < ${p.afterId}::uuid)
      ORDER BY w.id DESC LIMIT ${p.limit + 1}::int`;
  }

  async blocksOf(wodId: string): Promise<BlockRow[]> {
    return this.db.client().$queryRaw<BlockRow[]>`
      SELECT id, position::int AS position, title, description FROM wod_blocks WHERE wod_id = ${wodId}::uuid ORDER BY position`;
  }

  async movementsOf(wodId: string): Promise<MovementRow[]> {
    return this.db.client().$queryRaw<MovementRow[]>`
      SELECT m.id, m.block_id, m.position::int AS position, m.exercise_id, m.reps, m.duration_sec, m.distance_m, m.calories,
             m.rx_text, m.scaled_exercise_id, m.scaled_text
      FROM wod_movements m JOIN wod_blocks b ON b.id = m.block_id
      WHERE b.wod_id = ${wodId}::uuid ORDER BY b.position, m.position`;
  }

  async insertWod(input: WodInput, authorId: string): Promise<string> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`
      INSERT INTO wods (tenant_id, author_id, cohort_id, title, format, format_params, time_cap_sec, modality, pair_split, notes)
      VALUES (app_tenant_id(), ${authorId}::uuid, ${input.cohortId}::uuid, ${input.title}, ${input.format},
              ${JSON.stringify(input.formatParams)}::jsonb, ${input.timeCapSec}::int, ${input.modality}, ${input.pairSplit}, ${input.notes})
      RETURNING id`;
    return r[0]!.id;
  }

  async updateHeader(id: string, input: WodInput): Promise<void> {
    await this.db.client().$executeRaw`
      UPDATE wods SET cohort_id = ${input.cohortId}::uuid, title = ${input.title}, format = ${input.format},
        format_params = ${JSON.stringify(input.formatParams)}::jsonb, time_cap_sec = ${input.timeCapSec}::int,
        modality = ${input.modality}, pair_split = ${input.pairSplit}, notes = ${input.notes}
      WHERE id = ${id}::uuid`;
  }

  /** Troca a estrutura inteira de um rascunho (o banco recusa se o WOD já foi publicado). */
  async replaceBlocks(wodId: string, blocks: BlockInput[]): Promise<void> {
    await this.db.client().$executeRaw`DELETE FROM wod_blocks WHERE wod_id = ${wodId}::uuid`;
    for (const [bi, b] of blocks.entries()) {
      const r = await this.db.client().$queryRaw<{ id: string }[]>`
        INSERT INTO wod_blocks (tenant_id, wod_id, position, title, description)
        VALUES (app_tenant_id(), ${wodId}::uuid, ${bi + 1}::smallint, ${b.title}, ${b.description}) RETURNING id`;
      const blockId = r[0]!.id;
      for (const [mi, m] of b.movements.entries()) {
        await this.db.client().$executeRaw`
          INSERT INTO wod_movements (tenant_id, block_id, position, exercise_id, reps, duration_sec, distance_m, calories, rx_text, scaled_exercise_id, scaled_text)
          VALUES (app_tenant_id(), ${blockId}::uuid, ${mi + 1}::smallint, ${m.exerciseId}::uuid, ${m.reps}::int, ${m.durationSec}::int, ${m.distanceM}::int,
                  ${m.calories}::int, ${m.rxText}, ${m.scaledExerciseId}::uuid, ${m.scaledText})`;
      }
    }
  }

  /** rascunho -> publicado, com a turma escolhida (nula = equipe inteira). */
  async markPublished(id: string, cohortId: string | null): Promise<void> {
    await this.db.client().$executeRaw`
      UPDATE wods SET state = 'published', published_at = now(), cohort_id = ${cohortId}::uuid WHERE id = ${id}::uuid AND state = 'draft'`;
  }
}

