import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import type { ResultKind, Scale } from '../domain/wod.types.js';

export interface ResultRow {
  athlete_id: string;
  athlete_name: string;
  scale: Scale;
  result_kind: ResultKind;
  time_ms: number | null;
  rounds: number | null;
  extra_reps: number | null;
  load_kg: string | null; // numeric(5,1) volta como texto
  performed_at: Date;
}

/** A linha ativa de um aluno num WOD, como o aluno a recebe (rota 83 e pacote sem internet). */
export interface MyResultRow {
  id: string;
  wod_id: string;
  scale: Scale;
  result_kind: ResultKind;
  time_ms: number | null;
  rounds: number | null;
  extra_reps: number | null;
  load_kg: string | null;
  performed_at: Date;
  client_rev: number;
}

/** O que a sincronização precisa saber de uma linha já gravada para decidir duplicate, stale ou conflito. */
export interface StoredResult {
  clientRev: number;
  athleteId: string;
  wodId: string;
  deleted: boolean;
}

/** Valores de uma operação `wod_result` já validada. O `athleteId` vem sempre da sessão. */
export interface ResultWrite {
  id: string;
  athleteId: string;
  wodId: string;
  rev: number;
  scale: Scale;
  resultKind: ResultKind;
  timeMs: number | null;
  rounds: number | null;
  extraReps: number | null;
  loadKg: number | null;
  performedAt: string;
}

/** SQL de `wod_results`, sempre na transação atual e na equipe do contexto (RLS). A escrita vem da sincronização (HIST-ET-022). */
@Injectable()
export class ResultRepository {
  constructor(private readonly db: Db) {}

  /** Todas as linhas do WOD sem apagadas. Quem decide o que cada leitor vê é o BoardService. */
  forWod(wodId: string): Promise<ResultRow[]> {
    return this.db.client().$queryRaw<ResultRow[]>`
      SELECT r.athlete_id, u.name AS athlete_name, r.scale, r.result_kind, r.time_ms, r.rounds, r.extra_reps, r.load_kg::text AS load_kg, r.performed_at
      FROM wod_results r JOIN users u ON u.id = r.athlete_id
      WHERE r.wod_id = ${wodId}::uuid AND r.deleted_at IS NULL`;
  }

  /** A linha ativa do aluno em cada WOD da lista (no máximo uma por WOD, pelo índice `wod_results_one_per_athlete`). */
  activeOf(athleteId: string, wodIds: readonly string[]): Promise<MyResultRow[]> {
    if (wodIds.length === 0) return Promise.resolve([]);
    return this.db.client().$queryRaw<MyResultRow[]>`
      SELECT id, wod_id, scale, result_kind, time_ms, rounds::int AS rounds, extra_reps::int AS extra_reps, load_kg::text AS load_kg, performed_at, client_rev
      FROM wod_results WHERE athlete_id = ${athleteId}::uuid AND wod_id = ANY(${[...wodIds]}::uuid[]) AND deleted_at IS NULL`;
  }

  async find(id: string): Promise<StoredResult | null> {
    const r = await this.db.client().$queryRaw<{ client_rev: number; athlete_id: string; wod_id: string; deleted: boolean }[]>`
      SELECT client_rev, athlete_id, wod_id, deleted_at IS NOT NULL AS deleted FROM wod_results WHERE id = ${id}::uuid`;
    const x = r[0];
    return x ? { clientRev: x.client_rev, athleteId: x.athlete_id, wodId: x.wod_id, deleted: x.deleted } : null;
  }

  /** Outro resultado ativo do aluno no mesmo WOD, com id diferente (seria `DUPLICATE_RESULT`). */
  async otherActive(wodId: string, athleteId: string, id: string): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM wod_results WHERE wod_id = ${wodId}::uuid AND athlete_id = ${athleteId}::uuid AND deleted_at IS NULL AND id <> ${id}::uuid`;
    return (r[0]?.n ?? 0) > 0;
  }

  /**
   * Insere, ou edita a linha do mesmo aluno e do mesmo WOD quando a revisão é maior e a linha não foi apagada.
   * Devolve a revisão gravada, ou `null` quando nada mudou (a linha existe e a regra acima não deixou editar).
   */
  async upsert(w: ResultWrite): Promise<number | null> {
    const r = await this.db.client().$queryRaw<{ client_rev: number }[]>`
      INSERT INTO wod_results (id, tenant_id, client_rev, wod_id, athlete_id, scale, result_kind, time_ms, rounds, extra_reps, load_kg, performed_at)
      VALUES (${w.id}::uuid, app_tenant_id(), ${w.rev}::int, ${w.wodId}::uuid, ${w.athleteId}::uuid, ${w.scale}, ${w.resultKind}, ${w.timeMs}::int,
              ${w.rounds}::smallint, ${w.extraReps}::smallint, ${w.loadKg}::numeric, ${w.performedAt}::timestamptz)
      ON CONFLICT (id) DO UPDATE SET
        client_rev = EXCLUDED.client_rev, scale = EXCLUDED.scale, result_kind = EXCLUDED.result_kind,
        time_ms = EXCLUDED.time_ms, rounds = EXCLUDED.rounds, extra_reps = EXCLUDED.extra_reps,
        load_kg = EXCLUDED.load_kg, performed_at = EXCLUDED.performed_at
      WHERE wod_results.client_rev < EXCLUDED.client_rev
        AND wod_results.athlete_id = EXCLUDED.athlete_id AND wod_results.wod_id = EXCLUDED.wod_id
        AND wod_results.deleted_at IS NULL
      RETURNING client_rev`;
    return r[0]?.client_rev ?? null;
  }

  /** Apaga (marca `deleted_at`) a linha do próprio aluno quando a revisão é maior. `null`: nada mudou. */
  async softDelete(id: string, athleteId: string, rev: number): Promise<number | null> {
    const r = await this.db.client().$queryRaw<{ client_rev: number }[]>`
      UPDATE wod_results SET deleted_at = now(), client_rev = ${rev}::int
      WHERE id = ${id}::uuid AND athlete_id = ${athleteId}::uuid AND client_rev < ${rev}::int AND deleted_at IS NULL
      RETURNING client_rev`;
    return r[0]?.client_rev ?? null;
  }

  async dbNow(): Promise<Date> {
    const r = await this.db.client().$queryRaw<{ now: Date }[]>`SELECT now() AS now`;
    return r[0]!.now;
  }
}
