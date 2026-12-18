import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { AppError, NotFoundError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { AccessGate, ConsentService } from '../../access/index.js';
import { PhotoService, type PhotoMeta } from '../../media/index.js';
import type { MeasurementDto } from '../api/measurement.dto.js';
import { toMeasurementDto } from '../app/measurement.service.js';
import { MeasurementRepository } from '../infra/measurement.repository.js';

export interface CompareSideDto {
  photoId: string; takenOn: string; angle: string; link: { url: string; expiresAt: string }; measurements: MeasurementDto | null;
}

/**
 * Rota 94 (HIST-ET-026): duas fotos do álbum do próprio aluno, lado a lado. Exige (c) `album` em vigor. As duas precisam ser fotos `active`
 * do álbum do aluno (outro caso: 404); a mesma foto duas vezes ou ângulos diferentes: 422 COMPARE_INVALID. Os links vêm de
 * `PhotoService.issueLink` (mesma política da rota 89). `measurements` só com (f) `health_diary` em vigor; sem ela, `null`.
 */
@Injectable()
export class CompareService {
  constructor(
    private readonly db: Db,
    private readonly gate: AccessGate,
    private readonly consents: ConsentService,
    private readonly photos: PhotoService,
    private readonly measurements: MeasurementRepository,
  ) {}

  compare(actor: Actor, aParam: string, bParam: string): Promise<{ a: CompareSideDto; b: CompareSideDto }> {
    const [a, b] = [aParam.toLowerCase(), bParam.toLowerCase()];
    return this.db.transaction(async () => {
      await this.gate.assertOwnConsent(actor, 'album');
      if (a === b) throw new AppError('COMPARE_INVALID', 422);
      const rows = await this.photos.listMeta(actor.userId, 'album', { statuses: ['active'], ids: [a, b] });
      const pa = rows.find((r) => r.id === a);
      const pb = rows.find((r) => r.id === b);
      if (!pa || !pb || !pa.takenOn || !pb.takenOn) throw new NotFoundError();
      if (pa.angle !== pb.angle) throw new AppError('COMPARE_INVALID', 422);
      const [linkA, linkB] = [await this.photos.issueLink(actor, a), await this.photos.issueLink(actor, b)];
      // L-41: só a decisão vigente conta; sem (f) a medida não aparece, e a comparação continua.
      const withDiary = (await this.consents.missing(actor.userId, ['health_diary'])).length === 0;
      const byDay = withDiary ? await this.latestOn(actor, [...new Set([pa.takenOn, pb.takenOn])]) : new Map<string, MeasurementDto>();
      const side = (p: PhotoMeta, link: { url: string; expiresAt: string }): CompareSideDto => ({
        photoId: p.id, takenOn: p.takenOn!, angle: p.angle!, link, measurements: byDay.get(p.takenOn!) ?? null,
      });
      return { a: side(pa, linkA), b: side(pb, linkB) };
    });
  }

  /**
   * A medida de cada dia da comparação: a linha mais recente do dia, lida pela consulta da rota 92 (`MeasurementRepository.list`, HIST-ET-025)
   * com `from` e `to` no dia e `limit` 1. A ordem dela (`measured_on`, `received_at` e `id`, tudo decrescente) põe a mais recente primeiro.
   * Quem chama já conferiu (f) `health_diary`; a concessão `self` do AccessGate não grava registro de acesso. O valor nunca vai para registro.
   */
  private async latestOn(actor: Actor, days: string[]): Promise<Map<string, MeasurementDto>> {
    const grant = await this.gate.forAthlete(actor, 'me', { consent: ['health_diary'] }, 'album.compare');
    const out = new Map<string, MeasurementDto>();
    for (const day of days) {
      const [latest] = await this.measurements.list(grant, { from: day, to: day, after: null, limit: 1 });
      if (latest) out.set(day, toMeasurementDto(latest));
    }
    return out;
  }
}
