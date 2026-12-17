import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import type { SyncEntityHandler, SyncOp, SyncOpResult } from '../../../platform/sync/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { WeeksRepository } from '../../weeks/index.js';
import { sessionOpDataSchema } from '../api/sync.dto.js';
import { TrainingRepository } from '../infra/training.repository.js';
import { clampFuture, decideRev, rejected, writeOp } from './sync-rules.js';

/** Tratador da entidade `session` (HIST-ET-018). `athlete_id` e `tenant_id` vêm do contexto, nunca do corpo. */
@Injectable()
export class SessionHandler implements SyncEntityHandler {
  readonly entity = 'session' as const;
  constructor(
    private readonly db: Db,
    private readonly repo: TrainingRepository,
    private readonly weeks: WeeksRepository,
  ) {}

  async apply(op: SyncOp, actor: Actor): Promise<SyncOpResult> {
    const parsed = sessionOpDataSchema.safeParse(op.data);
    if (!parsed.success) return rejected('VALIDATION');
    const d = parsed.data;

    const existing = await this.repo.lockSession(op.id);
    const decision = decideRev(existing, actor.userId, op.rev);
    if (decision.kind === 'conflict') return rejected('ID_CONFLICT');
    if (decision.kind === 'duplicate' || decision.kind === 'stale') return this.known(decision, existing!.weekVersionId);
    if (existing && existing.weekVersionId !== d.weekVersionId) return rejected('VALIDATION'); // a versão da sessão não muda depois de gravada

    // A semana precisa ser do aluno e estar publicada, ou arquivada (o aluno treinou numa versão republicada depois).
    const version = await this.weeks.find(d.weekVersionId);
    if (!version || version.athleteId !== actor.userId || (version.state !== 'published' && version.state !== 'archived')) return rejected('PARENT_MISSING');

    const now = await this.repo.dbNow();
    const started = clampFuture(d.startedAt, now);
    const finished = d.finishedAt === null ? null : clampFuture(d.finishedAt, now);
    if (finished && new Date(finished.iso).getTime() < new Date(started.iso).getTime()) return rejected('VALIDATION');

    const w = { id: op.id, athleteId: actor.userId, weekVersionId: d.weekVersionId, dayIndex: d.dayIndex, deviceId: d.deviceId, startedAt: started.iso,
      finishedAt: finished?.iso ?? null, effortRpe: d.effortRpe, note: d.note, rev: op.rev, deleted: op.deleted };
    const out = await writeOp(this.db.client(), () => this.repo.upsertSession(w), () => this.repo.lockSession(op.id), actor.userId, op.rev);
    if (out.kind === 'conflict') return rejected('ID_CONFLICT');
    if (out.kind !== 'applied') return this.known(out, d.weekVersionId); // outra transação gravou a mesma operação no meio

    const clamped = started.clamped || (finished?.clamped ?? false);
    const superseded = await this.repo.supersededVersion(d.weekVersionId);
    return { result: 'applied', serverRev: op.rev, ...(clamped ? { clamped: true } : {}), ...(superseded ? { supersededVersion: true } : {}) };
  }

  private async known(decision: { kind: 'duplicate' | 'stale'; serverRev: number }, versionId: string): Promise<SyncOpResult> {
    if (decision.kind === 'stale') return { result: 'stale', serverRev: decision.serverRev };
    const superseded = await this.repo.supersededVersion(versionId);
    return { result: 'duplicate', serverRev: decision.serverRev, ...(superseded ? { supersededVersion: true } : {}) };
  }
}
