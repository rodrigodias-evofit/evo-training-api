import { Injectable } from '@nestjs/common';
import type { OfflinePackSection } from '../../../platform/sync/index.js';
import { AthleteWodMapper } from './athlete-wod.mapper.js';

/** Janela do pacote sem internet: WOD publicados nos últimos 14 dias (a mesma lista da rota 83 com o valor padrão). */
export const PACK_WOD_DAYS = 14;

/** Seção `wods` do pacote (rota 63). O módulo `training` não importa `wods`: a seção entra pelo `OfflinePackRegistry`. */
@Injectable()
export class WodOfflineSection implements OfflinePackSection {
  readonly key = 'wods';
  constructor(private readonly mapper: AthleteWodMapper) {}

  build(athleteId: string): Promise<unknown> {
    return this.mapper.list(athleteId, { sinceDays: PACK_WOD_DAYS });
  }
}
