import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import type { VersionRow } from '../domain/week.types.js';
import { WeeksRepository } from './weeks.repository.js';

export interface BaseVersion { versionId: string; startDate: string; kind: 'previous_week' | 'previous_version' }
export interface ChangeRow { id: string; field: 'pct_1rm' | 'rpe' | null; from: number | null; state: 'pending' | 'confirmed' | 'reverted' | null }

/** SQL da revisão (rotas 51 a 54), na transação atual. A árvore inteira é lida e gravada por `tree-reader` e `tree-writer`. */
@Injectable()
export class ReviewRepository {
  constructor(
    private readonly db: Db,
    private readonly weeks: WeeksRepository,
  ) {}

  /**
   * Base da diferença (L-104). Versão 1: a semana publicada mais recente que começa antes. Versão 2 ou maior: a versão de maior número abaixo desta,
   * da mesma semana, que já foi publicada ou arquivada (a que o aluno viu).
   */
  async baseOf(v: Pick<VersionRow, 'athleteId' | 'weekId' | 'startDate' | 'versionNo'>): Promise<BaseVersion | null> {
    if (v.versionNo <= 1) {
      const p = await this.weeks.previousPublished(v.athleteId, v.startDate);
      return p ? { versionId: p.versionId, startDate: p.startDate, kind: 'previous_week' } : null;
    }
    const r = await this.db.client().$queryRaw<{ version_id: string; start_date: string }[]>`
      SELECT pv.id AS version_id, w.start_date::text AS start_date
      FROM week_versions pv JOIN weeks w ON w.id = pv.week_id AND w.tenant_id = pv.tenant_id
      WHERE pv.week_id = ${v.weekId}::uuid AND pv.version_no < ${v.versionNo}::int AND pv.state IN ('published', 'archived')
      ORDER BY pv.version_no DESC LIMIT 1`;
    return r[0] ? { versionId: r[0].version_id, startDate: r[0].start_date, kind: 'previous_version' } : null;
  }

  /** Trava os itens da lista que pertencem à versão. Item de outra versão ou de outra equipe não volta (a RLS o esconde). */
  async lockItems(versionId: string, ids: string[]): Promise<ChangeRow[]> {
    const r = await this.db.client().$queryRaw<{ id: string; change_field: 'pct_1rm' | 'rpe' | null; change_from: number | null; change_state: ChangeRow['state'] }[]>`
      SELECT i.id, i.change_field, i.change_from::float8 AS change_from, i.change_state
      FROM week_items i JOIN week_blocks b ON b.id = i.block_id JOIN week_days d ON d.id = b.day_id
      WHERE d.version_id = ${versionId}::uuid AND i.id = ANY(${ids}::uuid[])
      ORDER BY i.id
      FOR UPDATE OF i`;
    return r.map((x) => ({ id: x.id, field: x.change_field, from: x.change_from, state: x.change_state }));
  }

  async confirm(itemId: string): Promise<void> {
    await this.db.client().$executeRaw`UPDATE week_items SET change_state = 'confirmed' WHERE id = ${itemId}::uuid AND change_state = 'pending'`;
  }

  /** Devolve a carga ao valor de `change_from` (o tipo da carga volta ao do campo da mudança) e marca `reverted`. */
  async revert(itemId: string): Promise<void> {
    await this.db.client().$executeRaw`
      UPDATE week_items SET load_kind = change_field, load_value = change_from, change_state = 'reverted'
      WHERE id = ${itemId}::uuid AND change_state = 'pending'`;
  }

  /** Sobe a revisão (sempre a anterior mais 1) e, se pedido, muda o estado. */
  async touch(versionId: string, revision: number, state?: 'draft'): Promise<void> {
    if (state) await this.db.client().$executeRaw`UPDATE week_versions SET revision = ${revision}::int, state = ${state} WHERE id = ${versionId}::uuid`;
    else await this.weeks.bumpRevision(versionId, revision);
  }
}
