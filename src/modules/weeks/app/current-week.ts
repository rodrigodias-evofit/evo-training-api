import { Injectable } from '@nestjs/common';
import { Clock } from '../../../platform/clock/index.js';
import { Db } from '../../../platform/db/index.js';
import { NotFoundError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { ApproveRepository } from '../infra/approve.repository.js';
import { WeeksRepository } from '../infra/weeks.repository.js';
import { todayIndexIn } from './period-rules.js';
import { todayInZone } from './today.js';
import { WeekAccess } from './week-access.js';
import { WeekViews } from './week-views.js';

const SEVEN_DAYS_MS = 7 * 86_400_000;

@Injectable()
export class CurrentWeek {
  constructor(
    private readonly db: Db,
    private readonly repo: WeeksRepository,
    private readonly store: ApproveRepository,
    private readonly access: WeekAccess,
    private readonly views: WeekViews,
    private readonly clock: Clock,
  ) {}

  /**
   * Rota 62. O aluno lê só a própria semana: o aluno vem da sessão, nunca de parâmetro. Só versão `published`, sem olhar `delivered_at`.
   * A resposta usa `WeekViews.athlete`: sem marca de IA, lesão nem texto de revisão.
   */
  get(actor: Actor) {
    return this.db.transaction(async () => {
      const grant = await this.access.forAthlete(actor, 'me', 'week.read');
      const now = this.clock.now();
      const timezone = await this.repo.teamTimezone();
      const today = todayInZone(now, timezone);
      const [curId, nextId] = [await this.store.currentPublishedId(grant.athleteId, today), await this.store.nextPublishedId(grant.athleteId, today)];
      const load = async (id: string | null) => {
        if (!id) return null;
        const row = await this.repo.find(id);
        if (!row) throw new NotFoundError();
        return { row, view: await this.views.athlete(row) };
      };
      const current = await load(curId);
      const next = await load(nextId);
      const republished = !!current && current.row.versionNo > 1 && current.row.publishedAt !== null && now.getTime() - current.row.publishedAt.getTime() < SEVEN_DAYS_MS;
      return {
        current: current?.view ?? null, next: next?.view ?? null, republished, today, timezone,
        todayDayIndex: current ? todayIndexIn(current.row.startDate, today) : null,
      };
    });
  }
}
