import { Injectable } from '@nestjs/common';
import type { ConsentKind, ConsentRevokedEvent, ConsentRevokedHandler } from '../../access/index.js';
import { PhotoService } from '../../media/index.js';

/**
 * Revogação de (c) `album` (HIST-ET-026, critério 6), na transação da rota 39. Com `eraseData: false` não faz nada: as fotos ficam guardadas,
 * sem uso (nenhuma rota as devolve enquanto (c) está revogada, e a escrita nova é recusada). Com `true`: cada foto de álbum `pending` ou `active`
 * vai para `deleting` pelo mesmo caminho da rota 95 (`markDeleting`, com `media.purge` na mesma transação). Revogar (d) não apaga nada.
 * Erro aqui desfaz a revogação inteira.
 */
@Injectable()
export class AlbumConsentRevokedHandler implements ConsentRevokedHandler {
  readonly kinds: readonly ConsentKind[] = ['album'];
  constructor(private readonly photos: PhotoService) {}

  async onRevoked(e: ConsentRevokedEvent): Promise<void> {
    if (!e.eraseData || e.kind !== 'album') return;
    for (const id of await this.photos.listIdsForAthlete(e.athleteId, 'album', ['pending', 'active'])) await this.photos.markDeleting(id);
  }
}
