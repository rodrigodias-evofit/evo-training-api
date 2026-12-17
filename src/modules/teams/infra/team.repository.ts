import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';

export interface TeamRow {
  id: string;
  name: string;
  accent_hex: string | null;
  timezone: string;
}

/** Só entidade e leitura (a administração da equipe é de outra história). Roda na transação atual. */
@Injectable()
export class TeamRepository {
  constructor(private readonly db: Db) {}

  async findCurrent(): Promise<TeamRow | null> {
    const rows = await this.db.client().$queryRaw<TeamRow[]>`SELECT id, name, accent_hex, timezone FROM teams WHERE id = app_tenant_id()`;
    return rows[0] ?? null;
  }
}
