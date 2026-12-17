import { Injectable } from '@nestjs/common';
import { INTENTS, hasActiveInjury, reasonForIntent, recommendedIntent, type Intent, type InjuryRef } from '../../../method/index.js';
import { Clock } from '../../../platform/clock/index.js';
import { Db } from '../../../platform/db/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { MarksService, ProfileService } from '../../athletes/index.js';
import { DISABLED_TEXT, RECOMMENDED_TEXT } from '../domain/intent-texts.js';
import { WeeksRepository } from '../infra/weeks.repository.js';
import { HealthContext } from './health-context.js';
import { todayInZone } from './today.js';
import { WeekAccess } from './week-access.js';

const PROGRESSION: readonly Intent[] = ['progredir', 'progredir_carga_volume'];

/** Quantas semanas publicadas seguidas, da mais nova para trás, têm intenção de progressão. A regra de quando aliviar é do motor. */
export function progressionStreak(intentsNewestFirst: Intent[]): number {
  let n = 0;
  for (const i of intentsNewestFirst) {
    if (!PROGRESSION.includes(i)) break;
    n += 1;
  }
  return n;
}

@Injectable()
export class IntentOptions {
  constructor(
    private readonly db: Db,
    private readonly repo: WeeksRepository,
    private readonly access: WeekAccess,
    private readonly health: HealthContext,
    private readonly profile: ProfileService,
    private readonly marks: MarksService,
    private readonly clock: Clock,
  ) {}

  /** Rota 47. Sem custo de IA e sem gravar nada além do registro de leitura de saúde, quando há autorização. */
  get(actor: Actor, athleteId: string, startDateParam: string | undefined) {
    return this.db.transaction(async () => {
      const grant = await this.access.forAthlete(actor, athleteId, 'week.read');
      const today = todayInZone(this.clock.now(), await this.repo.teamTimezone());
      const startDate = startDateParam ?? today;
      const healthOk = await this.health.healthOk(grant.athleteId);
      const injuries: InjuryRef[] = healthOk ? await this.health.injuriesFor(actor, grant.athleteId, 'week.read') : [];
      const prev = await this.repo.previousPublished(grant.athleteId, startDate);
      const hasInj = hasActiveInjury(injuries);
      const streak = progressionStreak(await this.repo.publishedIntentsBefore(grant.athleteId, startDate));
      const recommended = recommendedIntent(prev?.phase ?? null, hasInj, streak);
      const noMarks = Object.keys(await this.marks.currentMarks(grant)).length === 0;
      return {
        startDate, today, recommended, reasons: [RECOMMENDED_TEXT[recommended]],
        options: INTENTS.map((intent) => {
          const reason = reasonForIntent(prev?.phase ?? null, intent, hasInj);
          if (reason !== 'ok') return { intent, allowed: false, disabledReason: DISABLED_TEXT[reason], disabledCode: reason };
          if (intent === 'pico' && noMarks) return { intent, allowed: false, disabledReason: DISABLED_TEXT.NO_ONE_RM_FOR_PEAK, disabledCode: 'NO_ONE_RM_FOR_PEAK' as const };
          return { intent, allowed: true, disabledReason: null, disabledCode: null };
        }),
        previousPublished: prev ? { weekId: prev.weekId, versionId: prev.versionId, startDate: prev.startDate, intent: prev.intent } : null,
        profileMissing: (await this.profile.completeness(grant)).missing,
        restrictionConfirmRequired: !healthOk,
      };
    });
  }
}
