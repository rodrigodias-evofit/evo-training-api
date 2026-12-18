import { Inject, Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { AppError, NotFoundError } from '../../../platform/errors/index.js';
import { decodeIdCursor, encodeIdCursor } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { CatalogReader } from '../../catalog/index.js';
import { validateWod } from '../domain/wod-rules.js';
import { WOD_PDF_REQUEST, type WodPdfRequestPort } from '../domain/wod-pdf-request.port.js';
import type { WodDto, WodInput, WodState } from '../domain/wod.types.js';
import { CohortRepository } from '../infra/cohort.repository.js';
import { WodRepository } from '../infra/wod.repository.js';
import { ConversionService } from './conversion.service.js';
import { WodQueryServiceImpl } from './wod-query.service.js';

const COPY_SUFFIX = ' (cópia)';

/** Estrutura de um WOD já gravado, no formato que as regras avaliam. */
const toInput = (w: WodDto, cohortId: string | null): WodInput => ({
  title: w.title,
  format: w.format,
  formatParams: w.formatParams,
  timeCapSec: w.timeCapSec,
  modality: w.modality,
  pairSplit: w.pairSplit,
  cohortId,
  notes: w.notes,
  blocks: w.blocks.map((b) => ({
    title: b.title,
    description: b.description,
    movements: b.movements.map((m) => ({
      exerciseId: m.exerciseId, reps: m.reps, durationSec: m.durationSec, distanceM: m.distanceM, calories: m.calories,
      rxText: m.rxText, scaledExerciseId: m.scaledExerciseId, scaledText: m.scaledText,
    })),
  })),
});

@Injectable()
export class WodService {
  constructor(
    private readonly db: Db,
    private readonly repo: WodRepository,
    private readonly cohorts: CohortRepository,
    private readonly catalog: CatalogReader,
    private readonly query: WodQueryServiceImpl,
    private readonly conversions: ConversionService,
    @Inject(WOD_PDF_REQUEST) private readonly pdf: WodPdfRequestPort,
  ) {}

  list(q: { state?: WodState; cursor?: string; limit: number }) {
    const afterId = decodeIdCursor(q.cursor);
    return this.db.transaction(async () => {
      if (afterId !== null && !(await this.repo.byId(afterId))) throw new AppError('VALIDATION_FAILED', 400); // o WOD do cursor não existe nesta equipe
      const rows = await this.repo.list({ state: q.state ?? null, afterId, limit: q.limit });
      const page = rows.slice(0, q.limit);
      const last = page.at(-1);
      return {
        items: page.map((r) => ({
          id: r.id, title: r.title, format: r.format, modality: r.modality, state: r.state, cohortId: r.cohort_id, cohortName: r.cohort_name,
          publishedAt: r.published_at ? r.published_at.toISOString() : null, updatedAt: r.updated_at.toISOString(),
        })),
        nextCursor: rows.length > q.limit && last ? encodeIdCursor(last.id) : null,
      };
    });
  }

  async get(id: string) {
    return this.db.transaction(async () => {
      const wod = await this.query.load(id);
      if (!wod) throw new NotFoundError();
      return { wod, conversions: await this.conversions.suggest(wod) };
    });
  }

  create(actor: Actor, input: WodInput): Promise<WodDto> {
    return this.db.transaction(async () => {
      await this.assertCohort(input.cohortId);
      await this.assertRules(input);
      const id = await this.repo.insertWod(input, actor.userId);
      await this.repo.replaceBlocks(id, input.blocks);
      return this.reload(id);
    });
  }

  update(id: string, input: WodInput): Promise<WodDto> {
    return this.db.transaction(async () => {
      const row = await this.repo.byId(id, { lock: true });
      if (!row) throw new NotFoundError();
      if (row.state !== 'draft') throw new AppError('WOD_NOT_EDITABLE', 409);
      await this.assertCohort(input.cohortId);
      await this.assertRules(input);
      await this.repo.updateHeader(id, input);
      await this.repo.replaceBlocks(id, input.blocks);
      return this.reload(id);
    });
  }

  /** Rascunho -> publicado, na mesma transação do pedido de PDF. A chave de idempotência vem do interceptor da rota. */
  publish(id: string, body: { cohortId?: string | null }): Promise<WodDto> {
    return this.db.transaction(async () => {
      const row = await this.repo.byId(id, { lock: true });
      if (!row) throw new NotFoundError();
      if (row.state !== 'draft') throw new AppError('WOD_NOT_EDITABLE', 409);
      const cohortId = body.cohortId === undefined ? row.cohort_id : body.cohortId;
      const current = await this.query.assemble(row);
      await this.assertRules(toInput(current, cohortId));
      await this.assertCohort(cohortId); // vale também para a turma já gravada no rascunho: ela pode ter sido arquivada depois
      await this.repo.markPublished(id, cohortId);
      await this.pdf.requestOnPublish(id);
      return this.reload(id);
    });
  }

  duplicate(actor: Actor, id: string): Promise<WodDto> {
    return this.db.transaction(async () => {
      const source = await this.query.load(id);
      if (!source) throw new NotFoundError();
      // A cópia mantém o texto " (cópia)" inteiro e corta o título original para caber em 80 caracteres.
      const title = `${source.title.slice(0, 80 - COPY_SUFFIX.length)}${COPY_SUFFIX}`;
      const input = { ...toInput(source, source.cohortId), title };
      const copyId = await this.repo.insertWod(input, actor.userId);
      await this.repo.replaceBlocks(copyId, input.blocks);
      return this.reload(copyId);
    });
  }

  private async reload(id: string): Promise<WodDto> {
    const wod = await this.query.load(id);
    if (!wod) throw new NotFoundError();
    return wod;
  }

  private async assertCohort(cohortId: string | null): Promise<void> {
    if (cohortId !== null && !(await this.cohorts.isActive(cohortId))) throw new NotFoundError();
  }

  /** Exercício visível = da plataforma ou da equipe e não arquivado. Qualquer violação recusa o pedido inteiro. */
  private async assertRules(input: WodInput): Promise<void> {
    const ids = [...new Set(input.blocks.flatMap((b) => b.movements.flatMap((m) => [m.exerciseId, ...(m.scaledExerciseId ? [m.scaledExerciseId] : [])])))];
    const visible = new Set((await this.catalog.byIds(ids)).map((e) => e.id));
    const violations = validateWod(input, visible);
    if (violations.length > 0) throw new AppError('WOD_RULE_VIOLATION', 422, violations);
  }
}
