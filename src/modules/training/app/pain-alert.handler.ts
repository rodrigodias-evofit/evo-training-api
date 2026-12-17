import { Injectable } from '@nestjs/common';
import { AccessGate } from '../../access/index.js';
import { Db } from '../../../platform/db/index.js';
import { ConsentRequiredError } from '../../../platform/errors/index.js';
import type { SyncEntityHandler, SyncOp, SyncOpResult } from '../../../platform/sync/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { painAlertOpDataSchema } from '../api/sync.dto.js';
import { TrainingRepository } from '../infra/training.repository.js';
import { decideRev, rejected, writeOp } from './sync-rules.js';

/**
 * Tratador da entidade `pain_alert` (L-4, L-41). O PRIMEIRO passo é a autorização `health` do próprio aluno, no texto vigente:
 * sem ela, nada é lido nem gravado, nem a linha sem a nota. A nota de dor não vai para log, auditoria nem resposta.
 */
@Injectable()
export class PainAlertHandler implements SyncEntityHandler {
  readonly entity = 'pain_alert' as const;
  constructor(
    private readonly db: Db,
    private readonly repo: TrainingRepository,
    private readonly gate: AccessGate,
  ) {}

  async apply(op: SyncOp, actor: Actor): Promise<SyncOpResult> {
    try {
      await this.gate.assertOwnConsent(actor, 'health');
    } catch (e) {
      if (e instanceof ConsentRequiredError) return rejected('CONSENT_REQUIRED');
      throw e;
    }
    const parsed = painAlertOpDataSchema.safeParse(op.data);
    if (!parsed.success) return rejected('VALIDATION');
    const d = parsed.data;

    const existing = await this.repo.lockAlert(op.id);
    const decision = decideRev(existing, actor.userId, op.rev);
    if (decision.kind === 'conflict') return rejected('ID_CONFLICT');
    if (decision.kind === 'duplicate') return { result: 'duplicate', serverRev: decision.serverRev };
    if (decision.kind === 'stale') return { result: 'stale', serverRev: decision.serverRev };
    if (existing && existing.sessionId !== d.sessionId) return rejected('VALIDATION');

    if (!(await this.repo.activeSession(d.sessionId, actor.userId))) return rejected('PARENT_MISSING');
    if (!(await this.repo.exerciseVisible(d.exerciseId))) return rejected('VALIDATION');

    const w = { id: op.id, athleteId: actor.userId, sessionId: d.sessionId, exerciseId: d.exerciseId, note: d.note, rev: op.rev, deleted: op.deleted };
    const out = await writeOp(this.db.client(), () => this.repo.upsertAlert(w), () => this.repo.lockAlert(op.id), actor.userId, op.rev);
    if (out.kind === 'duplicate' || out.kind === 'stale') return { result: out.kind, serverRev: out.serverRev };
    if (out.kind === 'conflict') return rejected('ID_CONFLICT');
    return { result: 'applied', serverRev: op.rev };
  }
}
