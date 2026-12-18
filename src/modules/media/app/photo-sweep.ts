import { Injectable, Logger } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { PhotoRepository } from '../infra/photo.repository.js';
import { PhotoService } from './photo.service.js';

/**
 * Varredura `media.photos` (a cada 5 minutos, por equipe). Usa o relógio do banco. Registra só contagens, nunca id.
 * (a) `pending` com mais de 1 hora e (b) `deleting` com mais de 1 hora: apaga objeto e linha agora.
 * (c) foto de refeição `active` sem refeição há mais de 7 dias: vai para `deleting` (a fila apaga).
 */
@Injectable()
export class PhotoSweep {
  private readonly log = new Logger('PhotoSweep');
  constructor(
    private readonly db: Db,
    private readonly repo: PhotoRepository,
    private readonly photos: PhotoService,
  ) {}

  async run(): Promise<{ pending: number; deleting: number; orphans: number }> {
    const { pending, deleting, orphans } = await this.db.transaction(async () => ({
      pending: await this.repo.stalePending(),
      deleting: await this.repo.staleDeleting(),
      orphans: await this.repo.orphanMealPhotos(),
    }));
    let failed = 0;
    for (const id of [...pending, ...deleting]) {
      try {
        await this.photos.purgeNow(id);
      } catch {
        failed += 1; // o objeto fica; a próxima varredura tenta de novo
      }
    }
    if (orphans.length) await this.db.transaction(async () => { for (const id of orphans) await this.photos.markDeleting(id); });
    if (pending.length + deleting.length + orphans.length > 0 || failed > 0) {
      this.log.log(`PHOTO_SWEEP pending=${pending.length} deleting=${deleting.length} orphans=${orphans.length} failed=${failed}`);
    }
    return { pending: pending.length, deleting: deleting.length, orphans: orphans.length };
  }
}
