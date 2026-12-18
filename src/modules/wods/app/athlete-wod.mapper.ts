import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { Db } from '../../../platform/db/index.js';
import { PdfArtifactsRepository, type PdfStatus } from '../../pdf/index.js';
import type { athleteWodSchema } from '../api/athlete-wod.dto.js';
import { allowedResultKinds } from '../domain/result-kinds.js';
import type { WodDto } from '../domain/wod.types.js';
import { ResultRepository, type MyResultRow } from '../infra/result.repository.js';
import { WodQueryService } from './wod-query.service.js';

export type AthleteWodDto = z.infer<typeof athleteWodSchema>;

/** O aluno nunca vê `qa_failed` (L-109, L-119): para ele é `failed`. Sem artefato: `none`. */
export const athletePdfStatus = (s: PdfStatus | undefined): AthleteWodDto['pdf']['status'] => (s === undefined ? 'none' : s === 'qa_failed' ? 'failed' : s);

const toMyResult = (r: MyResultRow): NonNullable<AthleteWodDto['myResult']> => ({
  id: r.id, scale: r.scale, resultKind: r.result_kind, timeMs: r.time_ms, rounds: r.rounds, extraReps: r.extra_reps,
  loadKg: r.load_kg === null ? null : Number(r.load_kg), performedAt: r.performed_at.toISOString(), rev: r.client_rev,
});

/** O `WodDto` sem autor e sem id de turma, mais o que o aluno precisa para registrar o resultado. */
export function toAthleteWod(w: WodDto, mine: MyResultRow | undefined, pdf: PdfStatus | undefined): AthleteWodDto {
  const { authorId, cohortId, ...rest } = w;
  void authorId;
  void cohortId;
  return { ...rest, allowedResultKinds: [...allowedResultKinds[w.format]], myResult: mine ? toMyResult(mine) : null, pdf: { status: athletePdfStatus(pdf) } };
}

/**
 * Lista do aluno (rota 83 e seção `wods` do pacote sem internet): WOD publicados nos últimos `sinceDays` dias e visíveis a ele,
 * do mais novo para o mais antigo, com a linha ativa dele (nunca a de outro aluno) e o estado do PDF. Roda na equipe do contexto.
 */
@Injectable()
export class AthleteWodMapper {
  constructor(
    private readonly db: Db,
    private readonly query: WodQueryService,
    private readonly results: ResultRepository,
    private readonly artifacts: PdfArtifactsRepository,
  ) {}

  list(athleteId: string, opts: { sinceDays: number }): Promise<AthleteWodDto[]> {
    return this.db.transaction(async () => {
      const wods = await this.query.publishedForAthlete(athleteId, opts);
      const ids = wods.map((w) => w.id);
      const mine = new Map((await this.results.activeOf(athleteId, ids)).map((r) => [r.wod_id, r]));
      const pdf = await this.artifacts.latestStatusByWods(ids);
      return wods.map((w) => toAthleteWod(w, mine.get(w.id), pdf.get(w.id)));
    });
  }
}
