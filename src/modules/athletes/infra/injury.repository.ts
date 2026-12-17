import { Injectable } from '@nestjs/common';
import type { AccessGrant } from '../../access/index.js';
import { Db } from '../../../platform/db/index.js';

export interface InjuryRow {
  id: string;
  region: string;
  pattern_code: string | null;
  note: string | null;
  status: 'active' | 'closed';
  started_on: string;
  closed_on: string | null;
  recorded_by: string;
}
/**
 * Lesão é dado de saúde. Toda leitura recebe o `AccessGrant` como primeiro parâmetro: sem concessão do AccessGate, o código não compila.
 * A escrita também o recebe e usa o aluno da concessão, nunca um id solto. Só o apagamento da revogação (`eraseForAthlete`) vai direto.
 */
@Injectable()
export class InjuryRepository {
  constructor(private readonly db: Db) {}

  list(grant: AccessGrant): Promise<InjuryRow[]> {
    return this.db.client().$queryRaw<InjuryRow[]>`
      SELECT id, region, pattern_code, note, status, to_char(started_on, 'YYYY-MM-DD') AS started_on, to_char(closed_on, 'YYYY-MM-DD') AS closed_on, recorded_by
      FROM injuries WHERE athlete_id = ${grant.athleteId}::uuid ORDER BY (status = 'active') DESC, started_on DESC, id DESC`;
  }

  async findById(grant: AccessGrant, injuryId: string): Promise<InjuryRow | null> {
    const r = await this.db.client().$queryRaw<InjuryRow[]>`
      SELECT id, region, pattern_code, note, status, to_char(started_on, 'YYYY-MM-DD') AS started_on, to_char(closed_on, 'YYYY-MM-DD') AS closed_on, recorded_by
      FROM injuries WHERE athlete_id = ${grant.athleteId}::uuid AND id = ${injuryId}::uuid`;
    return r[0] ?? null;
  }

  activeRestrictions(grant: AccessGrant): Promise<{ region: string; pattern_code: string | null }[]> {
    return this.db.client().$queryRaw<{ region: string; pattern_code: string | null }[]>`
      SELECT region, pattern_code FROM injuries WHERE athlete_id = ${grant.athleteId}::uuid AND status = 'active' ORDER BY started_on, id`;
  }

  async patternExists(code: string): Promise<boolean> {
    return (await this.db.client().$queryRaw<unknown[]>`SELECT 1 FROM movement_patterns WHERE code = ${code}`).length > 0;
  }

  /** `null` quando já existe lesão ativa na mesma região e no mesmo padrão (índice parcial único). */
  async insert(grant: AccessGrant, p: { region: string; patternCode: string | null; note: string | null; startedOn: string }): Promise<InjuryRow | null> {
    const r = await this.db.client().$queryRaw<InjuryRow[]>`
      INSERT INTO injuries (tenant_id, athlete_id, region, pattern_code, note, status, started_on, recorded_by)
      VALUES (app_tenant_id(), ${grant.athleteId}::uuid, ${p.region}, ${p.patternCode}, ${p.note}, 'active', ${p.startedOn}::date, ${grant.actorUserId}::uuid)
      ON CONFLICT (athlete_id, region, COALESCE(pattern_code, '')) WHERE status = 'active' DO NOTHING
      RETURNING id, region, pattern_code, note, status, to_char(started_on, 'YYYY-MM-DD') AS started_on, to_char(closed_on, 'YYYY-MM-DD') AS closed_on, recorded_by`;
    return r[0] ?? null;
  }

  async update(grant: AccessGrant, injuryId: string, p: { note: string | null | undefined; close: string | null }): Promise<InjuryRow> {
    const setNote = p.note !== undefined;
    const note = setNote ? p.note : null;
    const r = await this.db.client().$queryRaw<InjuryRow[]>`
      UPDATE injuries SET
        note = CASE WHEN ${setNote}::boolean THEN ${note}::text ELSE note END,
        status = CASE WHEN ${p.close}::date IS NULL THEN status ELSE 'closed' END,
        closed_on = COALESCE(${p.close}::date, closed_on)
      WHERE athlete_id = ${grant.athleteId}::uuid AND id = ${injuryId}::uuid
      RETURNING id, region, pattern_code, note, status, to_char(started_on, 'YYYY-MM-DD') AS started_on, to_char(closed_on, 'YYYY-MM-DD') AS closed_on, recorded_by`;
    return r[0]!;
  }

  /** Apagamento de verdade, na transação da revogação (decisão L-43). Idempotente. */
  async eraseForAthlete(athleteId: string): Promise<number> {
    return this.db.client().$executeRaw`DELETE FROM injuries WHERE athlete_id = ${athleteId}::uuid`;
  }
}
