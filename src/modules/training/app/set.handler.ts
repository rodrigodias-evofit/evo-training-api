import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import type { SyncEntityHandler, SyncOp, SyncOpResult } from '../../../platform/sync/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { setOpDataSchema } from '../api/sync.dto.js';
import { TrainingRepository } from '../infra/training.repository.js';
import { clampFuture, decideRev, rejected, writeOp } from './sync-rules.js';

/** Tratador da entidade `set` (série). Dono: o aluno do contexto. A sessão da série precisa ser dele e estar ativa. */
@Injectable()
export class SetHandler implements SyncEntityHandler {
  readonly entity = 'set' as const;
  constructor(
    private readonly db: Db,
    private readonly repo: TrainingRepository,
  ) {}

  async apply(op: SyncOp, actor: Actor): Promise<SyncOpResult> {
    const parsed = setOpDataSchema.safeParse(op.data);
    if (!parsed.success) return rejected('VALIDATION');
    const d = parsed.data;

    const existing = await this.repo.lockSet(op.id);
    const decision = decideRev(existing, actor.userId, op.rev);
    if (decision.kind === 'conflict') return rejected('ID_CONFLICT');
    if (decision.kind === 'duplicate') return { result: 'duplicate', serverRev: decision.serverRev };
    if (decision.kind === 'stale') return { result: 'stale', serverRev: decision.serverRev };
    if (existing && existing.sessionId !== d.sessionId) return rejected('VALIDATION'); // a sessão da série não muda depois de gravada

    const session = await this.repo.activeSession(d.sessionId, actor.userId);
    if (!session) return rejected('PARENT_MISSING');
    if (!(await this.repo.exerciseVisible(d.exerciseId))) return rejected('VALIDATION');
    if (d.weekItemId !== null && !(await this.repo.itemInVersion(d.weekItemId, session.weekVersionId))) return rejected('VALIDATION');
    if (!op.deleted && d.weekItemId !== null && (await this.repo.duplicateSet(d.sessionId, d.weekItemId, d.setNo, op.id))) return rejected('DUPLICATE_RESULT');

    const performed = clampFuture(d.performedAt, await this.repo.dbNow());
    const w = { id: op.id, athleteId: actor.userId, sessionId: d.sessionId, weekItemId: d.weekItemId, exerciseId: d.exerciseId, setNo: d.setNo, loadKg: d.loadKg, reps: d.reps,
      rpe: d.rpe, done: d.done, performedAt: performed.iso, rev: op.rev, deleted: op.deleted };
    const out = await writeOp(this.db.client(), () => this.repo.upsertSet(w), () => this.repo.lockSet(op.id), actor.userId, op.rev);
    if (out.kind === 'duplicate' || out.kind === 'stale') return { result: out.kind, serverRev: out.serverRev };
    if (out.kind === 'conflict') {
      // 23505 no índice parcial: outra série ativa com a mesma (sessão, item, número) chegou no meio. 42501: id de outra equipe.
      if (out.pgCode === '23505' && d.weekItemId !== null && (await this.repo.duplicateSet(d.sessionId, d.weekItemId, d.setNo, op.id))) return rejected('DUPLICATE_RESULT');
      return rejected('ID_CONFLICT');
    }
    return { result: 'applied', serverRev: op.rev, ...(performed.clamped ? { clamped: true } : {}) };
  }
}
