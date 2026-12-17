import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';

export interface TeamRow {
  id: string;
  name: string;
  accent_hex: string | null;
  timezone: string;
}

/** Roda na transação atual (com a equipe do contexto). */
@Injectable()
export class TeamRepository {
  constructor(private readonly db: Db) {}

  async findCurrent(): Promise<TeamRow | null> {
    const rows = await this.db.client().$queryRaw<TeamRow[]>`SELECT id, name, accent_hex, timezone FROM teams WHERE id = app_tenant_id()`;
    return rows[0] ?? null;
  }

  /** Cria a equipe do contexto (a equipe do `asTenant` já define o id). */
  async insert(id: string, name: string, key: string): Promise<void> {
    await this.db.client().$executeRaw`INSERT INTO teams (id, name, name_key) VALUES (${id}::uuid, ${name}, ${key})`;
  }

  /** `accentHex` indefinido não altera; nulo volta ao tema neutro (coluna nula). */
  async update(name: string | undefined, key: string | undefined, accentHex: string | null | undefined): Promise<TeamRow> {
    const rows = await this.db.client().$queryRaw<TeamRow[]>`
      UPDATE teams SET
        name = COALESCE(${name ?? null}, name),
        name_key = COALESCE(${key ?? null}, name_key),
        accent_hex = CASE WHEN ${accentHex !== undefined} THEN ${accentHex ?? null}::char(7) ELSE accent_hex END
      WHERE id = app_tenant_id()
      RETURNING id, name, accent_hex, timezone`;
    return rows[0]!;
  }
}
