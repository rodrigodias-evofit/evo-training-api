import { Injectable } from '@nestjs/common';
import { Db, dbErrorText } from '../../../platform/db/index.js';
import { tryWrite, type SyncEntityHandler, type TryWriteResult, type SyncOp, type SyncOpResult, type SyncRejectionCode } from '../../../platform/sync/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { wodResultOpDataSchema } from '../api/athlete-wod.dto.js';
import { acceptsResult } from '../domain/result-kinds.js';
import { ResultRepository, type StoredResult } from '../infra/result.repository.js';
import { WodQueryService } from './wod-query.service.js';

const rejected = (code: SyncRejectionCode): SyncOpResult => ({ result: 'rejected', code });

/** Hora do aparelho mais de 24 h à frente do servidor vira a hora do servidor (`clamped`). */
const FUTURE_LIMIT_MS = 24 * 3_600_000;

/** Erro de dado do PostgreSQL (classe 22, ou 23 que não seja unicidade): é o valor do aluno, não a infraestrutura. */
const isDataError = (e: unknown): boolean => /\b(22[0-9A-Z]{3}|23(?!505)[0-9A-Z]{3})\b/.test(dbErrorText(e));

/** Mesma revisão: `duplicate`. Revisão maior no servidor: `stale`. Linha de outro aluno ou de outro WOD: `ID_CONFLICT`. */
function decide(row: StoredResult, athleteId: string, wodId: string | null, rev: number): SyncOpResult | null {
  if (row.athleteId !== athleteId || (wodId !== null && row.wodId !== wodId)) return rejected('ID_CONFLICT');
  if (row.clientRev === rev) return { result: 'duplicate', serverRev: row.clientRev };
  if (row.clientRev > rev) return { result: 'stale', serverRev: row.clientRev };
  if (row.deleted) return { result: 'stale', serverRev: row.clientRev }; // apagado vale: a edição depois de apagar não ressuscita a linha
  return null;
}

/**
 * Tratador da entidade `wod_result` (HIST-ET-022). Resultado de WOD é dado de treino (L-10): não exige autorização.
 * O `athlete_id` vem sempre da sessão, nunca do corpo. O despachante abre a transação curta e a desfaz em `rejected`.
 * Nenhum registro de log leva valores do resultado.
 */
@Injectable()
export class WodResultHandler implements SyncEntityHandler {
  readonly entity = 'wod_result' as const;
  constructor(
    private readonly db: Db,
    private readonly results: ResultRepository,
    private readonly query: WodQueryService,
  ) {}

  apply(op: SyncOp, actor: Actor): Promise<SyncOpResult> {
    return op.deleted ? this.remove(op, actor) : this.upsert(op, actor);
  }

  private async upsert(op: SyncOp, actor: Actor): Promise<SyncOpResult> {
    const parsed = wodResultOpDataSchema.safeParse(op.data);
    if (!parsed.success) return rejected('VALIDATION');
    const d = parsed.data;
    const wod = await this.query.getPublishedVisibleTo(actor.userId, d.wodId); // rascunho, outra turma, outra equipe ou inexistente: null
    if (!wod) return rejected('PERMISSION');
    if (!acceptsResult(wod.format, d.resultKind)) return rejected('VALIDATION');

    const now = await this.results.dbNow();
    const clamped = new Date(d.performedAt).getTime() - now.getTime() > FUTURE_LIMIT_MS;
    const performedAt = clamped ? now.toISOString() : d.performedAt;
    const write = {
      id: op.id, athleteId: actor.userId, wodId: d.wodId, rev: op.rev, scale: d.scale, resultKind: d.resultKind,
      timeMs: d.timeMs, rounds: d.rounds, extraReps: d.extraReps, loadKg: d.loadKg, performedAt,
    };

    // Outro resultado ativo do aluno neste WOD, com outro id: o aparelho precisa editar o existente (L-45).
    if (await this.results.otherActive(d.wodId, actor.userId, op.id)) return rejected('DUPLICATE_RESULT');

    // Lotes paralelos: a linha que outra transação deixou decide. Revisão menor no servidor tenta de novo (no máximo 3 vezes).
    for (let attempt = 0; attempt < 3; attempt++) {
      let w: TryWriteResult<number | null>;
      try {
        w = await tryWrite(this.db.client(), () => this.results.upsert(write)); // ponto de salvamento: erro aqui não aborta o lote
      } catch (e) {
        if (isDataError(e)) return rejected('VALIDATION');
        throw e; // infraestrutura: sobe
      }
      if (w.ok && w.value !== null) return { result: 'applied', serverRev: w.value, ...(clamped ? { clamped: true } : {}) };
      if (!w.ok && w.pgCode === '42501') return rejected('ID_CONFLICT'); // o id é de uma linha de outra equipe, que a RLS esconde

      const row = await this.results.find(op.id);
      if (!row) {
        // 23505 sem linha com este id: outro resultado ativo chegou no meio (índice wod_results_one_per_athlete).
        if (!w.ok && (await this.results.otherActive(d.wodId, actor.userId, op.id))) return rejected('DUPLICATE_RESULT');
        return rejected('ID_CONFLICT');
      }
      const decision = decide(row, actor.userId, d.wodId, op.rev);
      if (decision) return decision;
    }
    return rejected('ID_CONFLICT');
  }

  /** Apagar o que nunca chegou não faz nada (`duplicate`), e apagar de novo também não. */
  private async remove(op: SyncOp, actor: Actor): Promise<SyncOpResult> {
    const done = await this.results.softDelete(op.id, actor.userId, op.rev);
    if (done !== null) return { result: 'applied', serverRev: done };
    const row = await this.results.find(op.id);
    if (!row) return { result: 'duplicate', serverRev: op.rev };
    if (row.athleteId !== actor.userId) return rejected('ID_CONFLICT');
    if (row.clientRev > op.rev) return { result: 'stale', serverRev: row.clientRev };
    return { result: 'duplicate', serverRev: row.clientRev }; // mesma revisão, ou a linha já estava apagada
  }
}
