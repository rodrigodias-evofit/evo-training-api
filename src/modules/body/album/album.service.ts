import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { AppError, ForbiddenError, NotFoundError } from '../../../platform/errors/index.js';
import { decodeIdCursor, encodeIdCursor } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { AccessGate, type AccessGrant } from '../../access/index.js';
import { PhotoService, type PhotoMeta } from '../../media/index.js';

export interface AlbumPhotoDto { photoId: string; angle: string; takenOn: string; width: number; height: number; createdAt: string }

/** A lista mostra só metadados: nunca link, chave de armazenamento nem bytes. */
export const toAlbumPhotoDto = (m: PhotoMeta): AlbumPhotoDto => ({
  photoId: m.id, angle: m.angle ?? '', takenOn: m.takenOn ?? '', width: m.width, height: m.height, createdAt: m.createdAt.toISOString(),
});

/**
 * Rotas 93 e 95 (HIST-ET-026). Toda leitura e apagamento de foto passa por `PhotoService` (interface fechada da HIST-ET-023):
 * este arquivo não lê `photos` por SQL e só apaga por `markDeleting`. Nenhum id de foto vai para registro.
 */
@Injectable()
export class AlbumService {
  constructor(
    private readonly db: Db,
    private readonly gate: AccessGate,
    private readonly photos: PhotoService,
  ) {}

  /**
   * Rota 93. O aluno lê com (c) `album` em vigor; o treinador vinculado, com (c) e (d) `album_coach` em vigor, e o AccessGate grava
   * `access.photo_view` (`purpose = 'album'`) na mesma transação. Treinador sem vínculo, com vínculo encerrado ou de outra equipe: 404.
   */
  list(actor: Actor, athleteIdParam: string, q: { cursor?: string; limit: number }): Promise<{ items: AlbumPhotoDto[]; nextCursor: string | null }> {
    const afterId = decodeIdCursor(q.cursor);
    return this.db.transaction(async () => {
      const grant = await this.grant(actor, athleteIdParam);
      // L-94: cursor de foto que não é do álbum deste aluno (outro aluno, outra equipe, inexistente): 400, nunca outra página.
      if (afterId && (await this.photos.listMeta(grant.athleteId, 'album', { statuses: ['pending', 'active', 'deleting'], ids: [afterId] })).length === 0) {
        throw new AppError('VALIDATION_FAILED', 400, [{ path: 'cursor', code: 'invalid' }]);
      }
      const rows = await this.photos.listMeta(grant.athleteId, 'album', { statuses: ['active'], afterId, limit: q.limit + 1 });
      const page = rows.slice(0, q.limit);
      const last = page[page.length - 1];
      return { items: page.map(toAlbumPhotoDto), nextCursor: rows.length > q.limit && last ? encodeIdCursor(last.id) : null };
    });
  }

  /**
   * Rota 95. Uma transação: cada foto ativa pedida (ou todas as ativas do álbum) vai para `deleting` por `PhotoService.markDeleting`, que
   * enfileira `media.purge` na mesma transação. Apagar não exige (c). Algum id que não é foto do álbum deste aluno: 404 e nada é apagado.
   * Foto já em apagamento não soma (repetir devolve 0).
   */
  remove(actor: Actor, idsParam: string | undefined): Promise<{ deleted: number }> {
    const ids = idsParam === undefined ? undefined : [...new Set(idsParam.toLowerCase().split(','))];
    return this.db.transaction(async () => {
      const rows = await this.photos.listMeta(actor.userId, 'album', { statuses: ids ? ['active', 'deleting'] : ['active'], ids });
      if (ids) {
        const known = new Set(rows.map((r) => r.id));
        if (ids.some((id) => !known.has(id))) throw new NotFoundError();
      }
      const targets = rows.filter((r) => r.status === 'active');
      for (const r of targets) await this.photos.markDeleting(r.id);
      return { deleted: targets.length };
    });
  }

  private async grant(actor: Actor, athleteIdParam: string): Promise<AccessGrant> {
    let grant: AccessGrant;
    try {
      grant = await this.gate.forAthlete(actor, athleteIdParam, { link: true, consent: ['album', 'album_coach'] }, 'album.list');
    } catch (e) {
      // Treinador sem vínculo (ou com vínculo encerrado): 404, como aluno de outra equipe. O administrador sem papel de treinador recebe 403.
      if (e instanceof ForbiddenError && actor.roles.coach) throw new NotFoundError();
      throw e;
    }
    if (grant.kind === 'self') await this.gate.assertOwnConsent(actor, 'album');
    return grant;
  }
}
