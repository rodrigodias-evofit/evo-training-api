import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { AppError, NotFoundError } from '../../../platform/errors/index.js';
import { settleIdempotentResponse } from '../../../platform/idempotency/index.js';
import { BossService, enqueueInTx } from '../../../platform/queue/index.js';
import { currentContext } from '../../../platform/tenancy/index.js';
import { PdfArtifactsRepository } from '../../pdf/index.js';
import type { WodPdfRequestPort } from '../domain/wod-pdf-request.port.js';
import { WodRepository } from '../infra/wod.repository.js';

/**
 * Pedido do PDF do WOD (HIST-ET-022). Cria o artefato `pending` e enfileira `pdf.render` na MESMA transação de quem chama, sem rede.
 * O `objectId` do trabalho é o id do artefato (L-40). Falha ao gravar ou ao enfileirar desfaz a transação inteira (a publicação, na rota 78).
 * O PDF atrasado nunca esconde o WOD: o aluno vê o WOD publicado com o PDF em `pending`.
 */
@Injectable()
export class WodPdfRequester implements WodPdfRequestPort {
  constructor(
    private readonly db: Db,
    private readonly artifacts: PdfArtifactsRepository,
    private readonly wods: WodRepository,
    private readonly boss: BossService,
  ) {}

  /** Chamado por `WodService.publish`, dentro da transação da publicação. */
  async requestOnPublish(wodId: string): Promise<void> {
    await this.create(wodId);
  }

  /**
   * Rota 82. Só WOD publicado da equipe (inexistente ou de outra equipe: 404; não publicado: 409 CONFLICT).
   * Se o último artefato está em `pending` ou `rendering`, devolve esse mesmo; nos outros casos cria um novo, que passa a valer.
   * A resposta da chave de idempotência é gravada na mesma transação: a repetição da chave depois de uma queda não cria outro artefato.
   */
  request(wodId: string): Promise<{ artifactId: string; status: 'pending' | 'rendering' }> {
    return this.db.transaction(async () => {
      const row = await this.wods.byId(wodId);
      if (!row) throw new NotFoundError();
      if (row.state !== 'published') throw new AppError('CONFLICT', 409);
      await this.artifacts.lockWod(wodId); // dois pedidos ao mesmo tempo: o segundo espera e vê o artefato do primeiro
      const last = await this.artifacts.latestByWod(wodId);
      const out: { artifactId: string; status: 'pending' | 'rendering' } =
        last && (last.status === 'pending' || last.status === 'rendering') ? { artifactId: last.id, status: last.status } : { artifactId: await this.create(wodId), status: 'pending' };
      await settleIdempotentResponse(this.db, out);
      return out;
    });
  }

  private async create(wodId: string): Promise<string> {
    const ctx = currentContext();
    const tenantId = ctx?.tenantId;
    if (!tenantId) throw new Error('pedido de PDF sem equipe no contexto'); // defeito de programa: sempre roda numa rota autenticada
    const tx = this.db.client();
    const artifactId = await this.artifacts.insertForWod(tx, { tenantId, wodId });
    await enqueueInTx(this.boss.boss, tx, 'pdf.render', { tenantId, objectId: artifactId, requestId: ctx.requestId.slice(0, 64) });
    return artifactId;
  }
}
