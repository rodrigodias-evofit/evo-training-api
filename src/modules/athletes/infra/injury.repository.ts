import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client.js';
import type { AccessGrant } from '../../access/index.js';
import { HealthText } from '../../../platform/crypto/index.js';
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
/** Linha como vem do banco: a nota fica cifrada em `note_enc` (migração 031). */
type StoredInjury = Omit<InjuryRow, 'note'> & { note_enc: Uint8Array | null };
const COLS = Prisma.raw(`id, region, pattern_code, note_enc, status, to_char(started_on, 'YYYY-MM-DD') AS started_on, to_char(closed_on, 'YYYY-MM-DD') AS closed_on, recorded_by`);

/**
 * Lesão é dado de saúde. Toda leitura recebe o `AccessGrant` como primeiro parâmetro: sem concessão do AccessGate, o código não compila.
 * A escrita também o recebe e usa o aluno da concessão, nunca um id solto. Só o apagamento da revogação (`eraseForAthlete`) vai direto.
 * A nota é gravada cifrada (`note_enc`, ligada à equipe e ao id da lesão) e aberta só aqui, na leitura com concessão.
 */
@Injectable()
export class InjuryRepository {
  constructor(
    private readonly db: Db,
    private readonly text: HealthText,
  ) {}

  private toRow = (r: StoredInjury): InjuryRow => {
    const { note_enc, ...rest } = r;
    return { ...rest, note: this.text.open('injuries', 'note', r.id, note_enc) };
  };

  async list(grant: AccessGrant): Promise<InjuryRow[]> {
    const rows = await this.db.client().$queryRaw<StoredInjury[]>`
      SELECT ${COLS}
      FROM injuries WHERE athlete_id = ${grant.athleteId}::uuid ORDER BY (status = 'active') DESC, started_on DESC, id DESC`;
    return rows.map(this.toRow);
  }

  async findById(grant: AccessGrant, injuryId: string): Promise<InjuryRow | null> {
    const r = await this.db.client().$queryRaw<StoredInjury[]>`
      SELECT ${COLS}
      FROM injuries WHERE athlete_id = ${grant.athleteId}::uuid AND id = ${injuryId}::uuid`;
    return r[0] ? this.toRow(r[0]) : null;
  }

  activeRestrictions(grant: AccessGrant): Promise<{ region: string; pattern_code: string | null }[]> {
    return this.db.client().$queryRaw<{ region: string; pattern_code: string | null }[]>`
      SELECT region, pattern_code FROM injuries WHERE athlete_id = ${grant.athleteId}::uuid AND status = 'active' ORDER BY started_on, id`;
  }

  async patternExists(code: string): Promise<boolean> {
    return (await this.db.client().$queryRaw<unknown[]>`SELECT 1 FROM movement_patterns WHERE code = ${code}`).length > 0;
  }

  /** `null` quando já existe lesão ativa na mesma região e no mesmo padrão (índice parcial único). */
  /** O id nasce antes da linha (uuidv7 do banco): a nota cifrada precisa dele no dado associado. */
  async insert(grant: AccessGrant, p: { region: string; patternCode: string | null; note: string | null; startedOn: string }): Promise<InjuryRow | null> {
    const id = (await this.db.client().$queryRaw<{ id: string }[]>`SELECT uuidv7() AS id`)[0]!.id;
    const noteEnc = this.text.sealOrNull('injuries', 'note', id, p.note);
    const r = await this.db.client().$queryRaw<StoredInjury[]>`
      INSERT INTO injuries (id, tenant_id, athlete_id, region, pattern_code, note_enc, status, started_on, recorded_by)
      VALUES (${id}::uuid, app_tenant_id(), ${grant.athleteId}::uuid, ${p.region}, ${p.patternCode}, ${noteEnc}::bytea, 'active', ${p.startedOn}::date, ${grant.actorUserId}::uuid)
      ON CONFLICT (athlete_id, region, COALESCE(pattern_code, '')) WHERE status = 'active' DO NOTHING
      RETURNING ${COLS}`;
    return r[0] ? this.toRow(r[0]) : null;
  }

  async update(grant: AccessGrant, injuryId: string, p: { note: string | null | undefined; close: string | null }): Promise<InjuryRow> {
    const setNote = p.note !== undefined;
    const noteEnc = setNote ? this.text.sealOrNull('injuries', 'note', injuryId, p.note) : null;
    const r = await this.db.client().$queryRaw<StoredInjury[]>`
      UPDATE injuries SET
        note_enc = CASE WHEN ${setNote}::boolean THEN ${noteEnc}::bytea ELSE note_enc END,
        status = CASE WHEN ${p.close}::date IS NULL THEN status ELSE 'closed' END,
        closed_on = COALESCE(${p.close}::date, closed_on)
      WHERE athlete_id = ${grant.athleteId}::uuid AND id = ${injuryId}::uuid
      RETURNING ${COLS}`;
    return this.toRow(r[0]!);
  }

  /** Apagamento de verdade, na transação da revogação (decisão L-43). Idempotente. */
  async eraseForAthlete(athleteId: string): Promise<number> {
    return this.db.client().$executeRaw`DELETE FROM injuries WHERE athlete_id = ${athleteId}::uuid`;
  }
}
