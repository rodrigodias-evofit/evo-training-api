import { Injectable } from '@nestjs/common';

/**
 * Gancho chamado por `PhotoService.markDeleting`, na transação do chamador, ANTES de a foto virar `deleting`.
 * Serve a quem guarda linha que aponta para a foto (por exemplo, a análise de refeição da HIST-ET-024): a linha de apoio some antes da foto.
 */
export interface PhotoDeletingHook {
  deleteForPhoto(photoId: string): Promise<void>;
}

/** Os módulos registram o gancho no `onModuleInit` (L-27). Erro de um gancho desfaz a transação do chamador. */
@Injectable()
export class PhotoDeletingHooks {
  private readonly hooks: PhotoDeletingHook[] = [];
  register(h: PhotoDeletingHook): void {
    this.hooks.push(h);
  }
  async runAll(photoId: string): Promise<void> {
    for (const h of this.hooks) await h.deleteForPhoto(photoId);
  }
}
