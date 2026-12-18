import { Injectable } from '@nestjs/common';
import { AccessGate, type AccessGrant } from '../../access/index.js';
import { Db } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { decodeTimeCursor, encodeTimeCursor } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { MealRepository, type MealRow } from '../infra/meal.repository.js';

export interface MealDto {
  id: string; eatenAt: string; kind: MealRow['kind']; description: string; kcal: number | null; proteinG: number | null; carbsG: number | null;
  fatG: number | null; confirmed: boolean; source: 'manual' | 'ai'; photoId: string | null; rev: number; analysis: null;
}
const num = (v: string | null): number | null => (v === null ? null : Number(v));
export const toMealDto = (r: MealRow): MealDto => ({
  id: r.id, eatenAt: r.eaten_at.toISOString(), kind: r.kind, description: r.description, kcal: r.kcal, proteinG: num(r.protein_g), carbsG: num(r.carbs_g),
  fatG: num(r.fat_g), confirmed: r.confirmed, source: r.source, photoId: r.photo_id, rev: r.client_rev, analysis: null, // `analysis` é da HIST-ET-024
});
const round1 = (n: number): number => Math.round(n * 10) / 10;

/**
 * Rotas 84 e 85. O próprio aluno lê com (f) `health_diary` em vigor (sem ela: CONSENT_REQUIRED, critério 8);
 * o treinador vinculado, com (a) `health` e (f) em vigor, e o AccessGate grava `access.health_read` na mesma transação.
 */
@Injectable()
export class MealsService {
  constructor(
    private readonly db: Db,
    private readonly gate: AccessGate,
    private readonly repo: MealRepository,
  ) {}

  list(actor: Actor, athleteIdParam: string, q: { from?: string; to?: string; mealId?: string; cursor?: string; limit: number }): Promise<{ items: MealDto[]; nextCursor: string | null }> {
    if (q.from && q.to && q.from > q.to) throw new AppError('VALIDATION_FAILED', 422, [{ path: 'from', code: 'after_to' }]);
    const after = decodeTimeCursor(q.cursor);
    return this.db.transaction(async () => {
      const grant = await this.grant(actor, athleteIdParam, 'meal.list');
      const rows = await this.repo.list(grant, { from: q.from, to: q.to, mealId: q.mealId, after, limit: q.limit });
      const page = rows.slice(0, q.limit);
      const last = page[page.length - 1];
      return { items: page.map(toMealDto), nextCursor: rows.length > q.limit && last ? encodeTimeCursor(last.eaten_at, last.id) : null };
    });
  }

  summary(actor: Actor, athleteIdParam: string, date: string) {
    return this.db.transaction(async () => {
      const grant = await this.grant(actor, athleteIdParam, 'meal.summary');
      const { timezone, rows } = await this.repo.day(grant, date);
      const confirmed = rows.filter((r) => r.confirmed);
      const sum = (pick: (r: MealRow) => number | null) => confirmed.reduce((acc, r) => acc + (pick(r) ?? 0), 0);
      return {
        date,
        timezone,
        totals: { kcal: sum((r) => r.kcal), proteinG: round1(sum((r) => num(r.protein_g))), carbsG: round1(sum((r) => num(r.carbs_g))), fatG: round1(sum((r) => num(r.fat_g))) },
        confirmedCount: confirmed.length,
        withoutValueCount: confirmed.filter((r) => r.kcal === null && r.protein_g === null && r.carbs_g === null && r.fat_g === null).length,
        items: rows.map(toMealDto),
      };
    });
  }

  private async grant(actor: Actor, athleteIdParam: string, why: 'meal.list' | 'meal.summary'): Promise<AccessGrant> {
    const grant = await this.gate.forAthlete(actor, athleteIdParam, { link: true, consent: ['health', 'health_diary'] }, why);
    if (grant.kind === 'self') await this.gate.assertOwnConsent(actor, 'health_diary');
    return grant;
  }
}
