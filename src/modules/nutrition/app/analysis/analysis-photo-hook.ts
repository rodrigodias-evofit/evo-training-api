import { Injectable } from '@nestjs/common';
import type { PhotoDeletingHook } from '../../../media/index.js';
import { AnalysisRepository } from '../../infra/analysis.repository.js';
import { OpenRequests } from './open-requests.js';

/**
 * Gancho de `PhotoService.markDeleting` (HIST-ET-024), na transação de quem apaga a foto (rota 91, refeição apagada, foto trocada, revogação
 * com apagar). As análises que usam a foto saem antes dela: a FK de `meal_analyses` impediria apagar a linha de `photos` depois.
 */
@Injectable()
export class AnalysisPhotoHook implements PhotoDeletingHook {
  constructor(
    private readonly repo: AnalysisRepository,
    private readonly open: OpenRequests,
  ) {}

  async deleteForPhoto(photoId: string): Promise<void> {
    await this.open.close((await this.repo.pendingRequestsOfPhoto(photoId)).map((r) => r.ai_request_id), 'AI_BAD_REQUEST');
    await this.repo.deleteForPhoto(photoId);
  }
}
