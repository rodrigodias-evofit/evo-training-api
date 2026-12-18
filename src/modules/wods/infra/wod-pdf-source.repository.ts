import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';

/** O que o PDF do WOD lê fora do WOD: só o nome e a cor da equipe do contexto. Nenhum dado de aluno. */
@Injectable()
export class WodPdfSourceRepository {
  constructor(private readonly db: Db) {}

  async team(): Promise<{ name: string; accentHex: string | null }> {
    const r = await this.db.client().$queryRaw<{ name: string; accent_hex: string | null }[]>`SELECT name, accent_hex FROM teams WHERE id = app_tenant_id()`;
    return { name: r[0]?.name ?? 'Equipe', accentHex: r[0]?.accent_hex ?? null };
  }
}
