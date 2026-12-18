import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import type { ExportContextPort } from '../../../platform/ports/index.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Porta EXPORT_CONTEXT (HIST-ET-027, L-67): `true` só se existe exportação `running` com este id e deste aluno.
 * O módulo `media` usa a porta em `PhotoService.readForOwnExport` sem ler `export_requests`.
 */
@Injectable()
export class ExportContextImpl implements ExportContextPort {
  constructor(private readonly db: Db) {}

  async isRunningFor(athleteId: string, exportRequestId: string): Promise<boolean> {
    if (!UUID.test(athleteId) || !UUID.test(exportRequestId)) return false;
    const r = await this.db.transaction(() => this.db.client().$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM export_requests WHERE id = ${exportRequestId}::uuid AND user_id = ${athleteId}::uuid AND status = 'running'`);
    return r[0]!.n === 1;
  }
}
