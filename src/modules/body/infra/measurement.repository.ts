import { Injectable } from '@nestjs/common';
import type { AccessGrant } from '../../access/index.js';
import { Db } from '../../../platform/db/index.js';

export interface MeasurementRow {
  id: string;
  measured_on: string; // AAAA-MM-DD
  weight_kg: string;
  waist_cm: string | null;
  hip_cm: string | null;
  chest_cm: string | null;
  arm_cm: string | null;
  thigh_cm: string | null;
  client_rev: number;
  created_at: Date;
}
/** Posição de uma linha na ordem da rota 92 (`measured_on`, `received_at`, `id`, tudo decrescente). */
export interface MeasurementPosition { measuredOn: string; receivedAt: Date; id: string }
export interface MeasurementListFilter { from?: string; to?: string; after: MeasurementPosition | null; limit: number }
export interface MeasurementWrite {
  id: string; athleteId: string; rev: number; measuredOn: string; weightKg: number;
  waistCm: number | null; hipCm: number | null; chestCm: number | null; armCm: number | null; thighCm: number | null;
}
export interface MeasurementOwner { athleteId: string; clientRev: number }

/**
 * Medida corporal é dado de saúde (L-3). Toda leitura recebe o `AccessGrant` como primeiro parâmetro: sem concessão do AccessGate, o código não compila
 * (`test/body/measurement-grant.spec-d.ts`). A escrita da sincronização usa só o id do ator (nunca o do corpo). Os valores nunca vão a registro.
 */
@Injectable()
export class MeasurementRepository {
  constructor(private readonly db: Db) {}

  /** Rota 92: `measured_on`, `received_at` e `id`, tudo decrescente. `from` e `to` filtram `measured_on`, inclusive. Traz `limit + 1` para saber se há mais. */
  list(grant: AccessGrant, f: MeasurementListFilter): Promise<MeasurementRow[]> {
    const a = f.after;
    return this.db.client().$queryRaw<MeasurementRow[]>`
      SELECT id, measured_on::text AS measured_on, weight_kg::text AS weight_kg, waist_cm::text AS waist_cm, hip_cm::text AS hip_cm,
             chest_cm::text AS chest_cm, arm_cm::text AS arm_cm, thigh_cm::text AS thigh_cm, client_rev, created_at
      FROM body_measurements
      WHERE athlete_id = ${grant.athleteId}::uuid
        AND (${f.from ?? null}::date IS NULL OR measured_on >= ${f.from ?? null}::date)
        AND (${f.to ?? null}::date IS NULL OR measured_on <= ${f.to ?? null}::date)
        AND (${a?.id ?? null}::uuid IS NULL
             OR (measured_on, received_at, id) < (${a?.measuredOn ?? null}::date, ${a?.receivedAt ?? null}::timestamptz, ${a?.id ?? null}::uuid))
      ORDER BY measured_on DESC, received_at DESC, id DESC
      LIMIT ${f.limit + 1}`;
  }

  /** Posição da linha do cursor (L-94: o cursor leva só o id). `null`: a linha não existe ou não é deste aluno. */
  async positionOf(grant: AccessGrant, id: string): Promise<MeasurementPosition | null> {
    const r = await this.db.client().$queryRaw<{ measured_on: string; received_at: Date }[]>`
      SELECT measured_on::text AS measured_on, received_at FROM body_measurements WHERE id = ${id}::uuid AND athlete_id = ${grant.athleteId}::uuid`;
    const x = r[0];
    return x ? { measuredOn: x.measured_on, receivedAt: x.received_at, id } : null;
  }

  // ---- Sincronização (escrita do próprio aluno) ----

  /**
   * Grava só com revisão maior e mesmo aluno. `null`: nada foi gravado (a linha existe com revisão igual ou maior, ou é de outro aluno).
   * O banco arredonda a 1 casa. Linha de outra equipe (escondida pela RLS) faz o banco lançar 42501.
   */
  async upsert(w: MeasurementWrite): Promise<number | null> {
    const r = await this.db.client().$queryRaw<{ client_rev: number }[]>`
      INSERT INTO body_measurements (id, tenant_id, client_rev, athlete_id, measured_on, weight_kg, waist_cm, hip_cm, chest_cm, arm_cm, thigh_cm)
      VALUES (${w.id}::uuid, app_tenant_id(), ${w.rev}::int, ${w.athleteId}::uuid, ${w.measuredOn}::date, round(${w.weightKg}::numeric, 1),
              round(${w.waistCm}::numeric, 1), round(${w.hipCm}::numeric, 1), round(${w.chestCm}::numeric, 1), round(${w.armCm}::numeric, 1),
              round(${w.thighCm}::numeric, 1))
      ON CONFLICT (id) DO UPDATE SET client_rev = EXCLUDED.client_rev, measured_on = EXCLUDED.measured_on, weight_kg = EXCLUDED.weight_kg,
        waist_cm = EXCLUDED.waist_cm, hip_cm = EXCLUDED.hip_cm, chest_cm = EXCLUDED.chest_cm, arm_cm = EXCLUDED.arm_cm, thigh_cm = EXCLUDED.thigh_cm
      WHERE body_measurements.client_rev < EXCLUDED.client_rev AND body_measurements.athlete_id = EXCLUDED.athlete_id
      RETURNING client_rev`;
    return r[0]?.client_rev ?? null;
  }

  /** Dono e revisão da linha visível (equipe do token). `null`: a linha não existe nesta equipe. */
  async owner(id: string): Promise<MeasurementOwner | null> {
    const r = await this.db.client().$queryRaw<{ athlete_id: string; client_rev: number }[]>`
      SELECT athlete_id, client_rev FROM body_measurements WHERE id = ${id}::uuid`;
    const x = r[0];
    return x ? { athleteId: x.athlete_id, clientRev: x.client_rev } : null;
  }

  /** Apagar remove a linha (sem lápide). `false`: nada apagado (linha inexistente, de outro aluno ou com revisão igual ou maior). */
  async remove(athleteId: string, id: string, rev: number): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`
      DELETE FROM body_measurements WHERE id = ${id}::uuid AND athlete_id = ${athleteId}::uuid AND client_rev < ${rev}::int RETURNING id`;
    return r.length === 1;
  }

  /** Revogação de (f) com apagar: remove todas as medidas do aluno. */
  removeAll(athleteId: string): Promise<number> {
    return this.db.client().$executeRaw`DELETE FROM body_measurements WHERE athlete_id = ${athleteId}::uuid`;
  }
}
