import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { readPaged, type ErasePhase, type ExportEntry, type PersonalDataParticipant } from '../../../platform/privacy/index.js';

interface ResultRow {
  id: string; wod_id: string; wod_title: string; scale: string; result_kind: string; time_ms: number | null; rounds: number | null; extra_reps: number | null;
  load_kg: string | null; performed_at: Date;
}

/**
 * Participante de dados pessoais do módulo `wods` (HIST-ET-027). Fase `rest`: os resultados e as participações em turma do aluno.
 * O WOD, a turma, os blocos e os movimentos são da equipe e não são tocados (NOT_PERSONAL).
 */
@Injectable()
export class WodsPrivacyParticipant implements PersonalDataParticipant {
  readonly module = 'wods';
  readonly tables = ['wod_results', 'cohort_members'] as const;
  readonly keeps = [] as const;
  readonly order = 50;

  constructor(private readonly db: Db) {}

  async *export(athleteId: string): AsyncIterable<ExportEntry> {
    const results = await readPaged((after, limit) => this.db.transaction(() => this.db.client().$queryRaw<ResultRow[]>`
      SELECT r.id, r.wod_id, w.title AS wod_title, r.scale, r.result_kind, r.time_ms, r.rounds::int AS rounds, r.extra_reps::int AS extra_reps,
             r.load_kg::text AS load_kg, r.performed_at
      FROM wod_results r JOIN wods w ON w.tenant_id = r.tenant_id AND w.id = r.wod_id
      WHERE r.athlete_id = ${athleteId}::uuid AND (${after}::uuid IS NULL OR r.id > ${after}::uuid) ORDER BY r.id LIMIT ${limit}::int`));
    yield {
      path: 'wod-resultados',
      json: results.map((r) => ({
        id: r.id, wodId: r.wod_id, wod: r.wod_title, escala: r.scale, tipo: r.result_kind, tempoMs: r.time_ms, rodadas: r.rounds, repeticoesExtras: r.extra_reps,
        cargaKg: r.load_kg === null ? null : Number(r.load_kg), feitoEm: r.performed_at.toISOString(),
      })),
    };
    const cohorts = await this.db.transaction(() => this.db.client().$queryRaw<{ cohort_id: string; name: string; added_at: Date }[]>`
      SELECT m.cohort_id, c.name, m.added_at FROM cohort_members m JOIN cohorts c ON c.tenant_id = m.tenant_id AND c.id = m.cohort_id
      WHERE m.athlete_id = ${athleteId}::uuid ORDER BY m.added_at, m.cohort_id`);
    yield { path: 'turmas', json: cohorts.map((c) => ({ turmaId: c.cohort_id, turma: c.name, entrouEm: c.added_at.toISOString() })) };
  }

  async erase(athleteId: string, phase: ErasePhase): Promise<void> {
    if (phase !== 'rest') return;
    await this.db.client().$executeRaw`DELETE FROM wod_results WHERE athlete_id = ${athleteId}::uuid`;
    await this.db.client().$executeRaw`DELETE FROM cohort_members WHERE athlete_id = ${athleteId}::uuid`;
  }
}
