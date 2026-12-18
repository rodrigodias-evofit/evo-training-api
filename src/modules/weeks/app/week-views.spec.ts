// Achado de qualidade (onda 3): a visão do aluno recebe só versão publicada; sem data de publicação o erro é explícito, não TypeError.
import { describe, expect, it } from 'vitest';
import type { AiRequestService } from '../../ai/index.js';
import type { VersionRow } from '../domain/week.types.js';
import type { ExerciseLookup } from '../infra/exercise-lookup.js';
import type { WeeksRepository } from '../infra/weeks.repository.js';
import type { TreeReader } from './tree-reader.js';
import { WeekViews } from './week-views.js';

const reader = { read: async () => [] } as unknown as TreeReader;
const lookup = { infos: async () => new Map() } as unknown as ExerciseLookup;
const views = new WeekViews({} as WeeksRepository, reader, lookup, {} as AiRequestService);
const version = (publishedAt: Date | null) =>
  ({ versionId: 'v1', weekId: 'w1', startDate: '2027-01-04', versionNo: 1, intent: 'progredir', publishedAt, deliveredAt: null, changeSummary: null }) as VersionRow;

describe('WeekViews.athlete', () => {
  it('sem publishedAt: WEEK_VIEW_NOT_PUBLISHED', async () => {
    await expect(views.athlete(version(null))).rejects.toThrow('WEEK_VIEW_NOT_PUBLISHED');
  });
  it('com publishedAt: devolve a data em ISO', async () => {
    expect(await views.athlete(version(new Date('2027-01-03T12:00:00Z')))).toMatchObject({ view: 'athlete', publishedAt: '2027-01-03T12:00:00.000Z' });
  });
});
