import { Injectable } from '@nestjs/common';
import { ApproveRepository, WeekViews, WeeksRepository } from '../../weeks/index.js';
import { TrainingRepository } from '../infra/training.repository.js';

export type PackWeek = Awaited<ReturnType<WeekViews['athlete']>>;
export interface PackWeeks { current: PackWeek | null; next: PackWeek | null }

/**
 * Semana atual e próxima do pacote sem internet. Usa as mesmas consultas da rota 62 (`ApproveRepository.currentPublishedId`
 * e `nextPublishedId`, HIST-ET-015), para o aparelho e a rota mostrarem a mesma semana (L-116). Hoje é o dia no fuso da equipe.
 * Exige transação aberta.
 */
@Injectable()
export class PackWeekSource {
  constructor(
    private readonly weeks: WeeksRepository,
    private readonly published: ApproveRepository,
    private readonly views: WeekViews,
    private readonly repo: TrainingRepository,
  ) {}

  async read(athleteId: string): Promise<PackWeeks> {
    const today = await this.repo.teamToday();
    return {
      current: await this.view(await this.published.currentPublishedId(athleteId, today)),
      next: await this.view(await this.published.nextPublishedId(athleteId, today)),
    };
  }

  private async view(versionId: string | null): Promise<PackWeek | null> {
    if (!versionId) return null;
    const v = await this.weeks.find(versionId);
    return v && v.state === 'published' ? this.views.athlete(v) : null;
  }
}
