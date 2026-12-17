import { Injectable } from '@nestjs/common';
import { WeekViews, WeeksRepository } from '../../weeks/index.js';
import { TrainingRepository } from '../infra/training.repository.js';

export type PackWeek = Awaited<ReturnType<WeekViews['athlete']>>;
export interface PackWeeks { current: PackWeek | null; next: PackWeek | null }

const PAGE = 100;
const addDay = (iso: string): string => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) + 1)).toISOString().slice(0, 10);

/**
 * Semana atual e próxima do pacote sem internet, só com as peças da HIST-ET-013 (`WeeksRepository`, `WeekViews.athlete`).
 * `current`: a semana publicada de maior `startDate` até hoje. `next`: a publicada de menor `startDate` depois de hoje. Hoje é o dia no fuso da equipe.
 * Na junção com a HIST-ET-015 esta classe é trocada por `CurrentWeekQuery`, se a leitura for a mesma. Exige transação aberta.
 */
@Injectable()
export class PackWeekSource {
  constructor(
    private readonly weeks: WeeksRepository,
    private readonly views: WeekViews,
    private readonly repo: TrainingRepository,
  ) {}

  async read(athleteId: string): Promise<PackWeeks> {
    const today = await this.repo.teamToday();
    const current = (await this.weeks.list({ athleteId, from: null, to: today, after: null, onlyPublished: true, limit: 1 }))[0];
    return { current: await this.view(current?.version_id), next: await this.view(await this.nextVersionId(athleteId, addDay(today))) };
  }

  /** A lista da 013 vem da data mais nova para a mais antiga: a próxima semana é a última da última página. */
  private async nextVersionId(athleteId: string, from: string): Promise<string | undefined> {
    let after: { startDate: string; weekId: string } | null = null;
    for (;;) {
      const rows = await this.weeks.list({ athleteId, from, to: null, after, onlyPublished: true, limit: PAGE });
      const page = rows.slice(0, PAGE);
      if (rows.length <= PAGE) return page[page.length - 1]?.version_id;
      const last = page[page.length - 1]!;
      after = { startDate: last.start_date, weekId: last.week_id };
    }
  }

  private async view(versionId: string | undefined): Promise<PackWeek | null> {
    if (!versionId) return null;
    const v = await this.weeks.find(versionId);
    return v && v.state === 'published' ? this.views.athlete(v) : null;
  }
}
