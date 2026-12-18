import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { readPaged, type ErasePhase, type ExportEntry, type PersonalDataParticipant } from '../../../platform/privacy/index.js';

interface Row {
  id: string; measured_on: string; weight_kg: string; waist_cm: string | null; hip_cm: string | null; chest_cm: string | null; arm_cm: string | null;
  thigh_cm: string | null; created_at: Date;
}
const num = (v: string | null): number | null => (v === null ? null : Number(v));

/** Participante de dados pessoais do módulo `body` (HIST-ET-027). A medida é dado de saúde (L-3): sai na fase `health`. As fotos do álbum são do módulo `media`. */
@Injectable()
export class BodyPrivacyParticipant implements PersonalDataParticipant {
  readonly module = 'body';
  readonly tables = ['body_measurements'] as const;
  readonly keeps = [] as const;
  readonly order = 20;

  constructor(private readonly db: Db) {}

  async *export(athleteId: string): AsyncIterable<ExportEntry> {
    const rows = await readPaged((after, limit) => this.db.transaction(() => this.db.client().$queryRaw<Row[]>`
      SELECT id, measured_on::text AS measured_on, weight_kg::text AS weight_kg, waist_cm::text AS waist_cm, hip_cm::text AS hip_cm,
             chest_cm::text AS chest_cm, arm_cm::text AS arm_cm, thigh_cm::text AS thigh_cm, created_at
      FROM body_measurements WHERE athlete_id = ${athleteId}::uuid AND (${after}::uuid IS NULL OR id > ${after}::uuid) ORDER BY id LIMIT ${limit}::int`));
    yield {
      path: 'medidas',
      json: rows.map((r) => ({
        id: r.id, medidaEm: r.measured_on, pesoKg: Number(r.weight_kg), cinturaCm: num(r.waist_cm), quadrilCm: num(r.hip_cm), peitoCm: num(r.chest_cm),
        bracoCm: num(r.arm_cm), coxaCm: num(r.thigh_cm), criadaEm: r.created_at.toISOString(),
      })),
    };
  }

  async erase(athleteId: string, phase: ErasePhase): Promise<void> {
    if (phase !== 'health') return;
    await this.db.client().$executeRaw`DELETE FROM body_measurements WHERE athlete_id = ${athleteId}::uuid`;
  }
}
