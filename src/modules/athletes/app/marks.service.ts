import { Injectable } from '@nestjs/common';
import { AccessGate, type AccessGrant } from '../../access/index.js';
import { CatalogReader } from '../../catalog/index.js';
import { Db } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { todayInZone } from '../domain/dates.js';
import type { MarkDto } from '../domain/types.js';
import { MarksRepository, type MarkRow } from '../infra/marks.repository.js';
import { ProfileRepository } from '../infra/profile.repository.js';

export interface PutMarkInput {
  oneRmKg: number;
  measuredOn: string;
  source: 'tested' | 'estimated';
  confirmUnusual?: boolean;
}
/** Decisão L-32. Em centésimos de kg, para comparar sem erro de ponto flutuante. */
const CEILING_CENTS = 30000;
const toCents = (kg: string | number): number => Math.round(Number(kg) * 100);
const collator = new Intl.Collator('pt-BR');

@Injectable()
export class MarksService {
  constructor(
    private readonly db: Db,
    private readonly repo: MarksRepository,
    private readonly profile: ProfileRepository,
    private readonly catalog: CatalogReader,
    private readonly gate: AccessGate,
  ) {}

  /** Rota 31: a marca vigente de cada exercício, por nome do exercício. */
  list(actor: Actor, athleteIdParam: string): Promise<{ marks: MarkDto[] }> {
    return this.db.transaction(async () => {
      const grant = await this.gate.forAthlete(actor, athleteIdParam, { link: true }, 'athlete.marks');
      const rows = await this.repo.current(grant.athleteId);
      const names = new Map((await this.catalog.byIds(rows.map((r) => r.exercise_id), { includeArchived: true })).map((e) => [e.id, e.namePt]));
      const marks = rows
        .filter((r) => names.has(r.exercise_id))
        .map((r) => toDto(r, names.get(r.exercise_id)!))
        .sort((a, b) => collator.compare(a.exerciseNamePt, b.exerciseNamePt) || a.exerciseId.localeCompare(b.exerciseId));
      return { marks };
    });
  }

  /** Rota 32. `now` entra por parâmetro: os testes passam um valor fixo. */
  put(actor: Actor, athleteIdParam: string, exerciseId: string, input: PutMarkInput, now: Date = new Date()): Promise<MarkDto> {
    return this.db.transaction(async () => {
      const grant = await this.gate.forAthlete(actor, athleteIdParam, { link: true, write: true }, 'athlete.marks');
      const [exercise] = await this.catalog.byIds([exerciseId], { includeArchived: true });
      const reason = !exercise ? 'not_found' : exercise.archived ? 'archived' : exercise.kind !== 'strength' ? 'not_strength' : null;
      if (reason || !exercise) throw new AppError('MARK_EXERCISE_INVALID', 422, [{ reason }]);

      if (input.measuredOn > todayInZone(now, await this.profile.teamTimezone())) throw new AppError('VALIDATION_FAILED', 422);

      const cents = toCents(input.oneRmKg);
      const previous = await this.repo.previousKg(grant.athleteId, exerciseId, input.measuredOn);
      const unusual = cents > CEILING_CENTS || (previous !== null && cents * 100 > toCents(previous) * 130);
      if (unusual && input.confirmUnusual !== true) {
        throw new AppError('MARK_CONFIRM_REQUIRED', 409, [{ oneRmKg: input.oneRmKg, previousKg: previous === null ? null : Number(previous) }]);
      }
      return toDto(await this.repo.upsert(grant.athleteId, exerciseId, input.oneRmKg, input.measuredOn, input.source), exercise.namePt);
    });
  }

  /** Chave = id do exercício (`ExerciseRef.code` do motor); valor = kg da marca vigente. */
  async currentMarks(grant: AccessGrant): Promise<Record<string, number>> {
    return Object.fromEntries((await this.repo.current(grant.athleteId)).map((r) => [r.exercise_id, Number(r.one_rm_kg)]));
  }

  /** Mesma consulta de `currentMarks`: a data (AAAA-MM-DD) da marca vigente. */
  async currentMarkDates(grant: AccessGrant): Promise<Record<string, string>> {
    return Object.fromEntries((await this.repo.current(grant.athleteId)).map((r) => [r.exercise_id, r.measured_on]));
  }
}

const toDto = (r: MarkRow, namePt: string): MarkDto => ({
  exerciseId: r.exercise_id,
  exerciseNamePt: namePt,
  oneRmKg: Number(r.one_rm_kg),
  measuredOn: r.measured_on,
  source: r.source,
});
