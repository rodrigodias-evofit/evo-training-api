import { Injectable } from '@nestjs/common';
import { FORMAT_CODES } from '../../../method/index.js';
import { Db, dbEnum, dbEnumOrNull } from '../../../platform/db/index.js';
import { CatalogReader } from '../../catalog/index.js';
import { footerSplit } from '../domain/footer.js';
import { PAIR_SPLITS, WOD_MODALITIES, type FormatParams, type WodDto } from '../domain/wod.types.js';
import { WodRepository, type WodRow } from '../infra/wod.repository.js';

/**
 * Leitura de WOD para a HIST-ET-022 (PDF e celular). Roda no contexto da equipe do chamador.
 * O aluno só recebe WOD publicado e visível a ele (turma de que é membro, ou equipe inteira).
 */
export abstract class WodQueryService {
  /** Publicados nos últimos `sinceDays` dias e visíveis ao aluno. Rascunho nunca. */
  abstract publishedForAthlete(athleteId: string, opts: { sinceDays: number }): Promise<WodDto[]>;
  /** `null` para rascunho, arquivado, de outra turma, de outra equipe ou inexistente: a mesma resposta nos cinco casos. */
  abstract getPublishedVisibleTo(athleteId: string, wodId: string): Promise<WodDto | null>;
  /** Qualquer estado, para o PDF. Quem chama é código interno, nunca uma rota do aluno. */
  abstract getForRender(wodId: string): Promise<WodDto | null>;
}

const EMPTY_PARAMS: FormatParams = { minutes: null, rounds: null, step: null, everyMin: null, times: null };

@Injectable()
export class WodQueryServiceImpl extends WodQueryService {
  constructor(
    private readonly db: Db,
    private readonly repo: WodRepository,
    private readonly catalog: CatalogReader,
  ) {
    super();
  }

  publishedForAthlete(athleteId: string, opts: { sinceDays: number }): Promise<WodDto[]> {
    return this.db.transaction(async () => {
      const ids = await this.repo.publishedIdsFor(athleteId, opts.sinceDays);
      const out: WodDto[] = [];
      for (const id of ids) {
        const row = await this.repo.byId(id);
        if (row) out.push(await this.assemble(row));
      }
      return out;
    });
  }

  getPublishedVisibleTo(athleteId: string, wodId: string): Promise<WodDto | null> {
    return this.db.transaction(async () => {
      const row = await this.repo.publishedVisibleTo(athleteId, wodId);
      return row ? this.assemble(row) : null;
    });
  }

  getForRender(wodId: string): Promise<WodDto | null> {
    return this.load(wodId);
  }

  /** Lê o WOD (qualquer estado) da equipe do contexto. Usado também pelo WodService. */
  load(wodId: string): Promise<WodDto | null> {
    return this.db.transaction(async () => {
      const row = await this.repo.byId(wodId);
      return row ? this.assemble(row) : null;
    });
  }

  /** Monta o DTO com nomes do catálogo (inclusive de exercício arquivado depois: o WOD publicado continua legível). */
  async assemble(row: WodRow): Promise<WodDto> {
    const blocks = await this.repo.blocksOf(row.id);
    const movements = await this.repo.movementsOf(row.id);
    const ids = [...new Set(movements.flatMap((m) => [m.exercise_id, ...(m.scaled_exercise_id ? [m.scaled_exercise_id] : [])]))];
    const exercises = new Map((await this.catalog.byIds(ids, { includeArchived: true })).map((e) => [e.id, e]));
    const nameOf = (id: string): string => exercises.get(id)?.namePt ?? '';
    const blockDtos = blocks.map((b) => ({
      id: b.id,
      position: b.position,
      title: b.title,
      description: b.description,
      movements: movements
        .filter((m) => m.block_id === b.id)
        .map((m) => ({
          id: m.id,
          position: m.position,
          exerciseId: m.exercise_id,
          exerciseName: nameOf(m.exercise_id),
          videoQuery: exercises.get(m.exercise_id)?.videoQuery ?? '',
          reps: m.reps,
          durationSec: m.duration_sec,
          distanceM: m.distance_m,
          calories: m.calories,
          rxText: m.rx_text,
          scaledExerciseId: m.scaled_exercise_id,
          scaledExerciseName: m.scaled_exercise_id ? nameOf(m.scaled_exercise_id) : null,
          scaledText: m.scaled_text,
        })),
    }));
    const modality = dbEnum(WOD_MODALITIES, row.modality, 'wods.modality');
    const pairSplit = dbEnumOrNull(PAIR_SPLITS, row.pair_split, 'wods.pair_split');
    return {
      id: row.id,
      title: row.title,
      format: dbEnum(FORMAT_CODES, row.format, 'wods.format'),
      formatParams: { ...EMPTY_PARAMS, ...row.format_params },
      timeCapSec: row.time_cap_sec,
      modality,
      pairSplit,
      state: row.state,
      cohortId: row.cohort_id,
      cohortName: row.cohort_name,
      notes: row.notes,
      publishedAt: row.published_at ? row.published_at.toISOString() : null,
      authorId: row.author_id,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      footerSplit: footerSplit({ modality, pairSplit, blocks: blockDtos }, nameOf),
      blocks: blockDtos,
    };
  }
}
