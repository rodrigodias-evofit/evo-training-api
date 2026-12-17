import { Injectable } from '@nestjs/common';
import { RANGES, RULES, formatBadge, validateWeek, type AthleteContext, type ExerciseRef, type Format, type Violation } from '../../../method/index.js';
import { Db } from '../../../platform/db/index.js';
import { AppError, NotFoundError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { MarksService, ProfileService } from '../../athletes/index.js';
import { mergeContent, mergedToTreeDays, type DayIn } from '../domain/week-merge.js';
import type { TreeDay, VersionRow } from '../domain/week.types.js';
import { ExerciseLookup } from '../infra/exercise-lookup.js';
import { WeeksRepository } from '../infra/weeks.repository.js';
import { HealthContext } from './health-context.js';
import { TreeReader, exerciseIdsOf } from './tree-reader.js';
import { WeekAccess } from './week-access.js';
import { WeekMethodContext, toMethodTree } from './week-method-context.js';

export interface ViolationDto {
  rule: string; code: string; severity: 'error' | 'warning'; title: string; dayIndex: number | null; itemId: string | null;
  exerciseName: string | null; suggestion: string | null; detail: Record<string, string | number | boolean | null>;
}
export interface ValidationDto {
  errors: ViolationDto[]; warnings: ViolationDto[]; rowsPerDay: Array<{ dayIndex: number; part: 1 | 2; rows: number; max: number }>; ok: boolean;
  pendingChangeCount: number; restrictionConfirmRequired: boolean;
}

/** Chaves de `detail` que saem por regra. `injuryRegion` (R03) nunca sai: a resposta não cita região de lesão (L-57). Regra fora da lista sai sem `detail`. */
const DETAIL_KEYS: Record<string, readonly string[]> = {
  R01: ['previousPhase', 'intent'], R02: ['previousPhase', 'intent'], R03: ['reason', 'exerciseCode'], R04: ['reason', 'load', 'max', 'kind', 'intent', 'exerciseCode'],
  R05: ['missing', 'substituteCode'], R06: ['reason', 'exerciseCode', 'days'], R07: ['part', 'lines'], R08: ['exerciseCode'], R09: ['reason'], R10: ['exerciseCode'],
  R11: ['reps'], W01: ['intent', 'reason', 'value', 'variation'], W02: ['part', 'lines'], W03: ['previous', 'current', 'changePct'], W04: ['previous', 'current'],
};
const TITLES = new Map(RULES.map((r) => [r.id, r.titlePt]));
const CUT_HINT = 'Corte um acessório ou divida o dia em Parte 1 e Parte 2.';

/** Linhas por (dia, parte): itens fora do aquecimento, como em R07 e W02 do motor. Uma linha por parte que tem algum item. */
export function rowsPerDay(days: TreeDay[]): ValidationDto['rowsPerDay'] {
  const out: ValidationDto['rowsPerDay'] = [];
  for (const d of days) {
    const parts = new Map<1 | 2, number>();
    for (const b of d.blocks) {
      if (b.items.length === 0) continue;
      parts.set(b.part, (parts.get(b.part) ?? 0) + (b.kind === 'warmup' ? 0 : b.items.length));
    }
    for (const [part, rows] of parts) out.push({ dayIndex: d.dayIndex, part, rows, max: RANGES.pageFullLines });
  }
  return out.sort((a, b) => a.dayIndex - b.dayIndex || a.part - b.part);
}

/**
 * Montador único da validação (rotas 51, 52 e 54; a aprovação reutiliza). Roda `validateWeek` do motor com o contexto de agora.
 * Lesão: só pelo AccessGate e só com a autorização `health` em vigor (L-2, L-41); sem ela a lista vai vazia e nada cita lesão.
 */
@Injectable()
export class WeekValidator {
  constructor(
    private readonly access: WeekAccess,
    private readonly health: HealthContext,
    private readonly profile: ProfileService,
    private readonly marks: MarksService,
    private readonly methodCtx: WeekMethodContext,
    private readonly lookup: ExerciseLookup,
  ) {}

  /** Exige transação: a leitura de saúde grava `access.health_read` uma vez por chamada. */
  async validate(actor: Actor, v: VersionRow, days: TreeDay[]): Promise<ValidationDto> {
    const grant = await this.access.forVersionOf(actor, v.athleteId, 'week.validate');
    const healthOk = await this.health.healthOk(v.athleteId);
    const injuries = healthOk ? await this.health.injuriesFor(actor, v.athleteId, 'week.validate') : [];
    const [equipment, marks, previous] = await Promise.all([
      this.profile.equipmentCodes(grant), this.marks.currentMarks(grant), this.methodCtx.previousPublished(v.athleteId, v.startDate),
    ]);
    const ids = exerciseIdsOf(days);
    const [refs, infos] = await Promise.all([this.lookup.refs(ids), this.lookup.infos(ids)]);
    const tree = toMethodTree(days, refs, new Map([...infos].map(([id, x]) => [id, x.videoQuery])));
    const ctx: AthleteContext = { intent: v.intent, previousPhase: previous?.phase ?? null, previousTree: previous?.tree ?? null, injuries, equipment, marks };
    const result = validateWeek(tree, ctx, { allowArchived: v.state === 'archived' || v.state === 'published' });

    const substitutes = [...new Set([...result.errors, ...result.warnings].flatMap((x) => (typeof x.detail.substituteCode === 'string' ? [x.detail.substituteCode] : [])))];
    const names = new Map<string, ExerciseRef>([...refs, ...(substitutes.length ? await this.lookup.refs(substitutes) : [])]);
    const itemName = new Map(days.flatMap((d) => d.blocks.flatMap((b) => b.items.map((i): [string, string] => [i.id, refs.get(i.exerciseId)?.namePt ?? ''])))); // nome pelo item
    const dto = (x: Violation): ViolationDto => this.toDto(x, itemName, names);
    const errors = result.errors.map(dto);
    return {
      errors, warnings: result.warnings.map(dto), rowsPerDay: rowsPerDay(days), ok: errors.length === 0,
      pendingChangeCount: days.reduce((n, d) => n + d.blocks.reduce((m, b) => m + b.items.filter((i) => i.change?.state === 'pending').length, 0), 0),
      restrictionConfirmRequired: !healthOk && v.restrictionConfirmedAt === null,
    };
  }

  private toDto(x: Violation, itemName: Map<string, string>, names: Map<string, ExerciseRef>): ViolationDto {
    const keep = DETAIL_KEYS[x.rule] ?? [];
    const detail = Object.fromEntries(Object.entries(x.detail).filter(([k]) => keep.includes(k)));
    const persisted = x.itemId !== null && !x.itemId.startsWith('new:');
    const code = typeof x.detail.exerciseCode === 'string' ? x.detail.exerciseCode : null;
    const substitute = typeof x.detail.substituteCode === 'string' ? names.get(x.detail.substituteCode)?.namePt : undefined;
    let suggestion: string | null = null;
    if (x.rule === 'R05' && substitute) suggestion = `Troque por ${substitute}.`;
    else if (x.rule === 'R07' || x.rule === 'W02') suggestion = CUT_HINT;
    return {
      rule: x.rule, code: x.code, severity: x.severity, title: TITLES.get(x.rule) ?? x.rule, dayIndex: x.dayIndex, itemId: persisted ? x.itemId : null,
      exerciseName: (x.itemId ? itemName.get(x.itemId) : undefined) || (code ? names.get(code)?.namePt : undefined) || null, suggestion, detail,
    };
  }
}

/** Valida o corpo ou a árvore gravada sem escrever nada. A rota 51 usa `WeekValidator` e `mergeContent` da mesma forma. */
@Injectable()
export class ValidateWeek {
  constructor(
    private readonly db: Db,
    private readonly repo: WeeksRepository,
    private readonly reader: TreeReader,
    private readonly lookup: ExerciseLookup,
    private readonly access: WeekAccess,
    private readonly validator: WeekValidator,
  ) {}

  /** Rota 52. Sem `days`: a árvore gravada. Com `days`: a árvore enviada, resolvida como se fosse gravada. Não escreve (`revision` e `updated_at` não mudam). */
  validate(actor: Actor, versionId: string, input: DayIn[] | undefined) {
    return this.db.transaction(async () => {
      const v = await this.repo.find(versionId);
      if (!v) throw new NotFoundError();
      await this.access.forVersionOf(actor, v.athleteId, 'week.validate'); // vínculo antes de qualquer dado: sem ele, 404
      const stored = await this.reader.read(versionId);
      if (input === undefined) return this.validator.validate(actor, v, stored);
      await assertUsableExercises(this.lookup, input);
      const merged = mergeContent(input, stored);
      assertShape(merged);
      return this.validator.validate(actor, v, mergedToTreeDays(merged.days));
    });
  }
}

/** Exercício que a equipe não vê (ou de outra equipe) e exercício arquivado: `VALIDATION_FAILED` 422 com o id. */
export async function assertUsableExercises(lookup: ExerciseLookup, days: DayIn[]): Promise<void> {
  const ids = [...new Set(days.flatMap((d) => d.blocks.flatMap((b) => b.items.map((i) => i.exerciseId))))];
  if (ids.length === 0) return;
  const found = await lookup.infos(ids);
  const bad = ids.find((id) => !found.get(id) || found.get(id)!.archived);
  if (bad) throw new AppError('VALIDATION_FAILED', 422, [{ exerciseId: bad }]);
}

/** Erros de forma que o esquema do corpo não vê: id de item de outra versão ou repetido, parte maior que as partes do dia, parâmetro do formato fora da faixa. */
export function assertShape(m: { invalidItemIds: string[]; badPartDays: number[]; days: Array<{ dayIndex: number; blocks: Array<{ format: string | null; formatParams: Record<string, number | null> }> }> }): void {
  if (m.invalidItemIds.length > 0) throw new AppError('VALIDATION_FAILED', 422, [{ itemId: m.invalidItemIds[0] }]);
  if (m.badPartDays.length > 0) throw new AppError('VALIDATION_FAILED', 422, [{ dayIndex: m.badPartDays[0] }]);
  for (const d of m.days) {
    for (const b of d.blocks) {
      if (b.format === null) continue;
      const params = Object.fromEntries(Object.entries(b.formatParams).filter((e): e is [string, number] => e[1] !== null));
      try {
        formatBadge(b.format as Format, params);
      } catch (e) {
        const field = e instanceof Error ? e.message.split(':')[1] : undefined;
        throw new AppError('VALIDATION_FAILED', 422, [{ dayIndex: d.dayIndex, field: field ?? 'formatParams' }]);
      }
    }
  }
}
