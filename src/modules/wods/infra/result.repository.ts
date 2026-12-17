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

/** Só leitura: a criação de `wod_results` é da HIST-ET-022. */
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
}
