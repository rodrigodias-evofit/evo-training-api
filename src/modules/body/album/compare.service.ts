import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { AppError, NotFoundError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { AccessGate, ConsentService } from '../../access/index.js';
import { PhotoService, type PhotoMeta } from '../../media/index.js';
import type { MeasurementDto } from '../api/measurement.dto.js';

interface MeasurementSql {
  id: string; measured_on: string; weight_kg: string; waist_cm: string | null; hip_cm: string | null; chest_cm: string | null; arm_cm: string | null;
  thigh_cm: string | null; client_rev: number; created_at: Date;
}
const num = (v: string | null): number | null => (v === null ? null : Number(v));

/**
 * A medida de cada dia da comparação (rota 94): a linha mais recente (`received_at DESC`) de `body_measurements` com `measured_on` no dia.
 * A tabela é da HIST-ET-025. Quem chama confere (f) `health_diary` antes; o valor nunca vai para registro.
 */
@Injectable()
export class AlbumMeasurements {
  constructor(private readonly db: Db) {}

  async latestOn(athleteId: string, days: string[]): Promise<Map<string, MeasurementDto>> {
    const rows = await this.db.client().$queryRaw<MeasurementSql[]>`
      SELECT DISTINCT ON (m.measured_on) m.id, m.measured_on::text AS measured_on, m.weight_kg::text AS weight_kg, m.waist_cm::text AS waist_cm,
             m.hip_cm::text AS hip_cm, m.chest_cm::text AS chest_cm, m.arm_cm::text AS arm_cm, m.thigh_cm::text AS thigh_cm, m.client_rev, m.created_at
      FROM body_measurements m
      WHERE m.athlete_id = ${athleteId}::uuid AND m.measured_on = ANY(${days}::date[]) AND m.deleted_at IS NULL
      ORDER BY m.measured_on, m.received_at DESC, m.id DESC`;
    return new Map(rows.map((r) => [r.measured_on, {
      id: r.id, measuredOn: r.measured_on, weightKg: Number(r.weight_kg), waistCm: num(r.waist_cm), hipCm: num(r.hip_cm), chestCm: num(r.chest_cm),
      armCm: num(r.arm_cm), thighCm: num(r.thigh_cm), rev: r.client_rev, createdAt: r.created_at.toISOString(),
    }]));
  }
}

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
    private readonly measurements: AlbumMeasurements,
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
      const byDay = withDiary ? await this.measurements.latestOn(actor.userId, [...new Set([pa.takenOn, pb.takenOn])]) : new Map<string, MeasurementDto>();
      const side = (p: PhotoMeta, link: { url: string; expiresAt: string }): CompareSideDto => ({
        photoId: p.id, takenOn: p.takenOn!, angle: p.angle!, link, measurements: byDay.get(p.takenOn!) ?? null,
      });
      return { a: side(pa, linkA), b: side(pb, linkB) };
    });
  }
}
