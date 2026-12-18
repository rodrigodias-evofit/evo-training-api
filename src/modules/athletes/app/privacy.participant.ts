import { Injectable } from '@nestjs/common';
import { HealthText } from '../../../platform/crypto/index.js';
import { Db } from '../../../platform/db/index.js';
import { readPaged, type ErasePhase, type ExportEntry, type PersonalDataParticipant } from '../../../platform/privacy/index.js';

/**
 * Participante de dados pessoais do módulo `athletes` (HIST-ET-027). Fase `health`: lesões (dado de saúde, L-3).
 * Fase `rest`: perfil de treino, equipamentos e marcas (1RM). A nota da lesão sai aberta: o arquivo é só do próprio titular.
 */
@Injectable()
export class AthletesPrivacyParticipant implements PersonalDataParticipant {
  readonly module = 'athletes';
  readonly tables = ['athlete_profiles', 'athlete_equipment', 'athlete_marks', 'injuries'] as const;
  readonly keeps = [] as const;
  readonly order = 90;

  constructor(
    private readonly db: Db,
    private readonly text: HealthText,
  ) {}

  async *export(athleteId: string): AsyncIterable<ExportEntry> {
    const q = <T>(fn: () => Promise<T>) => this.db.transaction(fn);
    const profile = await q(() => this.db.client().$queryRaw<
      { goal: string | null; level: string | null; days_per_week: number | null; minutes_per_session: number | null; show_on_board: boolean; updated_at: Date }[]
    >`SELECT goal, level, days_per_week::int AS days_per_week, minutes_per_session::int AS minutes_per_session, show_on_board, updated_at
      FROM athlete_profiles WHERE athlete_id = ${athleteId}::uuid`);
    const equipment = await q(() => this.db.client().$queryRaw<{ equipment_code: string }[]>`
      SELECT equipment_code FROM athlete_equipment WHERE athlete_id = ${athleteId}::uuid ORDER BY equipment_code`);
    const p = profile[0];
    yield {
      path: 'perfil',
      json: {
        perfil: p
          ? { objetivo: p.goal, nivel: p.level, diasPorSemana: p.days_per_week, minutosPorSessao: p.minutes_per_session, mostrarNoQuadro: p.show_on_board, alteradoEm: p.updated_at.toISOString() }
          : null,
        equipamentos: equipment.map((e) => e.equipment_code),
      },
    };
    const marks = await readPaged((after, limit) => q(() => this.db.client().$queryRaw<
      { id: string; exercise_id: string; one_rm_kg: string; measured_on: string; source: string }[]
    >`SELECT id, exercise_id, one_rm_kg::text AS one_rm_kg, measured_on::text AS measured_on, source FROM athlete_marks
      WHERE athlete_id = ${athleteId}::uuid AND (${after}::uuid IS NULL OR id > ${after}::uuid) ORDER BY id LIMIT ${limit}::int`));
    yield { path: 'marcas', json: marks.map((m) => ({ id: m.id, exercicioId: m.exercise_id, umRmKg: Number(m.one_rm_kg), medidaEm: m.measured_on, origem: m.source })) };
    const injuries = await readPaged((after, limit) => q(() => this.db.client().$queryRaw<
      { id: string; region: string; pattern_code: string | null; note_enc: Uint8Array | null; status: string; started_on: string; closed_on: string | null }[]
    >`SELECT id, region, pattern_code, note_enc, status, started_on::text AS started_on, closed_on::text AS closed_on FROM injuries
      WHERE athlete_id = ${athleteId}::uuid AND (${after}::uuid IS NULL OR id > ${after}::uuid) ORDER BY id LIMIT ${limit}::int`));
    yield {
      path: 'lesoes',
      json: injuries.map((i) => ({ id: i.id, regiao: i.region, padrao: i.pattern_code, nota: this.text.open('injuries', 'note', i.id, i.note_enc), estado: i.status, inicio: i.started_on, fim: i.closed_on })),
    };
  }

  async erase(athleteId: string, phase: ErasePhase): Promise<void> {
    const c = this.db.client();
    if (phase === 'health') {
      await c.$executeRaw`DELETE FROM injuries WHERE athlete_id = ${athleteId}::uuid`;
      return;
    }
    await c.$executeRaw`DELETE FROM athlete_profiles WHERE athlete_id = ${athleteId}::uuid`;
    await c.$executeRaw`DELETE FROM athlete_equipment WHERE athlete_id = ${athleteId}::uuid`;
    await c.$executeRaw`DELETE FROM athlete_marks WHERE athlete_id = ${athleteId}::uuid`;
  }
}
