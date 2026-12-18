import { Injectable } from '@nestjs/common';
import { AccessGate } from '../../access/index.js';
import { Db } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { decodeIdCursor, encodeIdCursor } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import type { MeasurementDto } from '../api/measurement.dto.js';
import { MeasurementRepository, type MeasurementRow } from '../infra/measurement.repository.js';

const num = (v: string | null): number | null => (v === null ? null : Number(v));
export const toMeasurementDto = (r: MeasurementRow): MeasurementDto => ({
  id: r.id, measuredOn: r.measured_on, weightKg: Number(r.weight_kg), waistCm: num(r.waist_cm), hipCm: num(r.hip_cm), chestCm: num(r.chest_cm),
  armCm: num(r.arm_cm), thighCm: num(r.thigh_cm), rev: r.client_rev, createdAt: r.created_at.toISOString(),
});

/**
 * Rota 92. O próprio aluno lê com (f) `health_diary` em vigor (sem ela: CONSENT_REQUIRED, critério 6); o treinador vinculado, com (a) `health`
 * e (f) em vigor, e o AccessGate grava `access.health_read` na mesma transação. O cursor leva só o id (L-94); a posição vem do banco.
 */
@Injectable()
export class MeasurementService {
  constructor(
    private readonly db: Db,
    private readonly gate: AccessGate,
    private readonly repo: MeasurementRepository,
  ) {}

  list(actor: Actor, athleteIdParam: string, q: { from?: string; to?: string; cursor?: string; limit: number }): Promise<{ items: MeasurementDto[]; nextCursor: string | null }> {
    if (q.from && q.to && q.from > q.to) throw new AppError('VALIDATION_FAILED', 422, [{ path: 'from', code: 'after_to' }]);
    const afterId = decodeIdCursor(q.cursor);
    return this.db.transaction(async () => {
      const grant = await this.gate.forAthlete(actor, athleteIdParam, { link: true, consent: ['health', 'health_diary'] }, 'measurement.list');
      if (grant.kind === 'self') await this.gate.assertOwnConsent(actor, 'health_diary');
      const after = afterId ? await this.repo.positionOf(grant, afterId) : null;
      if (afterId && !after) throw new AppError('VALIDATION_FAILED', 400);
      const rows = await this.repo.list(grant, { from: q.from, to: q.to, after, limit: q.limit });
      const page = rows.slice(0, q.limit);
      const last = page[page.length - 1];
      return { items: page.map(toMeasurementDto), nextCursor: rows.length > q.limit && last ? encodeIdCursor(last.id) : null };
    });
  }
}
