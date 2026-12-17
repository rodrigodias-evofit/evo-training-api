import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { CONSENT_KINDS, type ConsentKind } from '../domain/consent-kind.js';
import { ConsentRepository } from '../infra/consent.repository.js';
import { ConsentService, type ConsentState, type ConsentStateName, type DecideInput } from './consent.service.js';

@Injectable()
export class AccessService {
  constructor(
    private readonly db: Db,
    private readonly consents: ConsentService,
    private readonly repo: ConsentRepository,
  ) {}

  private run<T>(fn: () => Promise<T>): Promise<T> {
    return this.db.hasTransaction() ? fn() : this.db.transaction(fn);
  }

  /** Rota 28: estado das seis autorizações do aluno (só o estado, nunca dado de saúde). Quem chama já passou pelo AccessGate. */
  consentStates(athleteId: string): Promise<{ kind: ConsentKind; state: ConsentStateName; stale: boolean }[]> {
    return this.run(async () => (await this.consents.states(athleteId)).map(({ kind, state, stale }) => ({ kind, state, stale })));
  }

  /** Rota 37: só a versão vigente de cada tipo, na ordem fixa. */
  texts(): Promise<{ texts: { kind: ConsentKind; version: number; bodyPt: string; publishedAt: string }[] }> {
    return this.run(async () => {
      const rows = new Map((await this.repo.currentTexts()).map((r) => [r.kind, r]));
      return {
        texts: CONSENT_KINDS.flatMap((kind) => {
          const r = rows.get(kind);
          return r ? [{ kind, version: r.version, bodyPt: r.body_pt, publishedAt: r.published_at.toISOString() }] : [];
        }),
      };
    });
  }

  /** Rota 38: o aluno logado vê só as próprias seis autorizações. */
  ownStates(actor: Actor): Promise<{ consents: ConsentState[] }> {
    return this.run(async () => ({ consents: await this.consents.states(actor.userId) }));
  }

  /** Rota 39: uma transação por decisão (a trava e a revogação precisam estar nela). */
  decide(actor: Actor, input: DecideInput): Promise<ConsentState> {
    return this.run(() => this.consents.decide(actor, input));
  }
}
