import { Injectable } from '@nestjs/common';
import { AccessGate } from '../../access/index.js';
import { Clock } from '../../../platform/clock/index.js';
import { Db, dbErrorText } from '../../../platform/db/index.js';
import { ConsentRequiredError } from '../../../platform/errors/index.js';
import { tryWrite, type SyncEntityHandler, type SyncOp, type SyncOpResult } from '../../../platform/sync/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { measurementOpDataSchema } from '../api/measurement.dto.js';
import { MeasurementRepository, type MeasurementOwner } from '../infra/measurement.repository.js';

const FIRST_DAY = '2000-01-01';
const DAY_MS = 86_400_000;
const rejected = (code: 'VALIDATION' | 'CONSENT_REQUIRED' | 'ID_CONFLICT'): SyncOpResult => ({ result: 'rejected', code });
/** Erro de dado do aluno que passou pelo DTO (CHECK, número ou data fora do formato do banco): vira VALIDATION, nunca 500. */
const isDataError = (e: unknown): boolean => /\b(23514|22\d{3}|22P\d{2})\b|check constraint|out of range|invalid input/i.test(dbErrorText(e));

/**
 * Tratador da entidade `measurement` (HIST-ET-025). `athlete_id` é sempre o do ator. Gravar exige (f) `health_diary` em vigor (texto vigente, L-41);
 * apagar não, porque apagar protege o aluno. Apagar remove a linha. Nenhum registro de log leva valor de medida.
 */
@Injectable()
export class MeasurementHandler implements SyncEntityHandler {
  readonly entity = 'measurement' as const;
  constructor(
    private readonly db: Db,
    private readonly gate: AccessGate,
    private readonly repo: MeasurementRepository,
    private readonly clock: Clock,
  ) {}

  async apply(op: SyncOp, actor: Actor): Promise<SyncOpResult> {
    if (!actor.roles.athlete) return { result: 'rejected', code: 'PERMISSION' };
    if (op.deleted) return this.remove(op, actor);

    try {
      await this.gate.assertOwnConsent(actor, 'health_diary');
    } catch (e) {
      if (e instanceof ConsentRequiredError) return rejected('CONSENT_REQUIRED');
      throw e;
    }
    const parsed = measurementOpDataSchema.safeParse(op.data);
    if (!parsed.success) return rejected('VALIDATION');
    const d = parsed.data;
    const tomorrow = new Date(this.clock.now().getTime() + DAY_MS).toISOString().slice(0, 10); // dia UTC
    if (d.measuredOn < FIRST_DAY || d.measuredOn > tomorrow) return rejected('VALIDATION');

    const w = { id: op.id, athleteId: actor.userId, rev: op.rev, measuredOn: d.measuredOn, weightKg: d.weightKg,
      waistCm: d.waistCm, hipCm: d.hipCm, chestCm: d.chestCm, armCm: d.armCm, thighCm: d.thighCm };
    for (let attempt = 0; attempt < 3; attempt++) {
      let out: Awaited<ReturnType<typeof tryWrite<number | null>>>;
      try {
        out = await tryWrite(this.db.client(), () => this.repo.upsert(w));
      } catch (e) {
        if (isDataError(e)) return rejected('VALIDATION');
        throw e;
      }
      if (out.ok && out.value !== null) return { result: 'applied', serverRev: out.value };
      if (!out.ok && out.pgCode === '42501') return rejected('ID_CONFLICT'); // linha de outra equipe, escondida pela RLS
      // Nada gravado, ou corrida com outro lote (23505): relê a linha e decide.
      const known = this.decide(await this.repo.owner(op.id), actor.userId, op.rev);
      if (known) return known;
    }
    return rejected('ID_CONFLICT');
  }

  /** Apagar: uma linha = `applied`; nenhuma = `duplicate` (inexistente, de outro aluno ou com revisão igual ou maior). */
  private async remove(op: SyncOp, actor: Actor): Promise<SyncOpResult> {
    if (await this.repo.remove(actor.userId, op.id, op.rev)) return { result: 'applied', serverRev: op.rev };
    return { result: 'duplicate', serverRev: op.rev };
  }

  /** Ausente ou de outro aluno: `ID_CONFLICT`; mesma revisão: `duplicate`; maior no servidor: `stale`; senão `null` (tente de novo). */
  private decide(row: MeasurementOwner | null, athleteId: string, rev: number): SyncOpResult | null {
    if (!row || row.athleteId !== athleteId) return rejected('ID_CONFLICT');
    if (row.clientRev === rev) return { result: 'duplicate', serverRev: row.clientRev };
    if (row.clientRev > rev) return { result: 'stale', serverRev: row.clientRev };
    return null;
  }
}
