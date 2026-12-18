import { Injectable } from '@nestjs/common';
import { HealthText } from '../../../platform/crypto/index.js';
import { Db } from '../../../platform/db/index.js';
import { readPaged, type ErasePhase, type ExportEntry, type PersonalDataParticipant } from '../../../platform/privacy/index.js';

interface SessionRow {
  id: string; week_version_id: string; day_index: number; started_at: Date; finished_at: Date | null; effort_rpe: string | null; note_enc: Uint8Array | null;
}
interface SetRow {
  id: string; session_id: string; exercise_id: string; set_no: number; load_kg: string | null; reps: number | null; rpe: string | null; done: boolean; performed_at: Date;
}
interface PainRow { id: string; session_id: string; exercise_id: string; note_enc: Uint8Array | null; created_at: Date; seen_at: Date | null }
const num = (v: string | null): number | null => (v === null ? null : Number(v));

/**
 * Participante de dados pessoais do módulo `training` (HIST-ET-027). Fase `health`: os alertas de dor (dado de saúde, L-4).
 * Fase `rest`: as sessões (as séries saem em cascata). Roda antes de `weeks`: `workout_sessions.week_version_id` é ON DELETE RESTRICT.
 * As notas cifradas saem abertas na exportação: o arquivo é só do próprio titular.
 */
@Injectable()
export class TrainingPrivacyParticipant implements PersonalDataParticipant {
  readonly module = 'training';
  readonly tables = ['workout_sessions', 'workout_sets', 'pain_alerts'] as const;
  readonly keeps = [] as const;
  readonly order = 60;

  constructor(
    private readonly db: Db,
    private readonly text: HealthText,
  ) {}

  async *export(athleteId: string): AsyncIterable<ExportEntry> {
    const sessions = await readPaged((after, limit) => this.db.transaction(() => this.db.client().$queryRaw<SessionRow[]>`
      SELECT id, week_version_id, day_index::int AS day_index, started_at, finished_at, effort_rpe::text AS effort_rpe, note_enc FROM workout_sessions
      WHERE athlete_id = ${athleteId}::uuid AND (${after}::uuid IS NULL OR id > ${after}::uuid) ORDER BY id LIMIT ${limit}::int`));
    yield {
      path: 'sessoes',
      json: sessions.map((s) => ({
        id: s.id, versaoSemanaId: s.week_version_id, dia: s.day_index, inicio: s.started_at.toISOString(), fim: s.finished_at?.toISOString() ?? null,
        esforcoRpe: num(s.effort_rpe), nota: this.text.open('workout_sessions', 'note', s.id, s.note_enc),
      })),
    };
    const sets = await readPaged((after, limit) => this.db.transaction(() => this.db.client().$queryRaw<SetRow[]>`
      SELECT id, session_id, exercise_id, set_no::int AS set_no, load_kg::text AS load_kg, reps::int AS reps, rpe::text AS rpe, done, performed_at FROM workout_sets
      WHERE athlete_id = ${athleteId}::uuid AND (${after}::uuid IS NULL OR id > ${after}::uuid) ORDER BY id LIMIT ${limit}::int`));
    yield {
      path: 'series',
      json: sets.map((s) => ({
        id: s.id, sessaoId: s.session_id, exercicioId: s.exercise_id, serie: s.set_no, cargaKg: num(s.load_kg), repeticoes: s.reps, rpe: num(s.rpe), feita: s.done,
        feitaEm: s.performed_at.toISOString(),
      })),
    };
    const pains = await readPaged((after, limit) => this.db.transaction(() => this.db.client().$queryRaw<PainRow[]>`
      SELECT id, session_id, exercise_id, note_enc, created_at, seen_at FROM pain_alerts
      WHERE athlete_id = ${athleteId}::uuid AND (${after}::uuid IS NULL OR id > ${after}::uuid) ORDER BY id LIMIT ${limit}::int`));
    yield {
      path: 'alertas-dor',
      json: pains.map((p) => ({ id: p.id, sessaoId: p.session_id, exercicioId: p.exercise_id, nota: this.text.open('pain_alerts', 'note', p.id, p.note_enc), criadoEm: p.created_at.toISOString(), vistoEm: p.seen_at?.toISOString() ?? null })),
    };
  }

  async erase(athleteId: string, phase: ErasePhase): Promise<void> {
    if (phase === 'health') await this.db.client().$executeRaw`DELETE FROM pain_alerts WHERE athlete_id = ${athleteId}::uuid`;
    else {
      await this.db.client().$executeRaw`DELETE FROM workout_sessions WHERE athlete_id = ${athleteId}::uuid`;
      await this.db.client().$executeRaw`DELETE FROM workout_sets WHERE athlete_id = ${athleteId}::uuid`; // nenhuma deve sobrar; protege contra série solta
    }
  }
}
