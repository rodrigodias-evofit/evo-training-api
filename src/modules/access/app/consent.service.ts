import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../../audit/index.js';
import { Db } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { FLAG_READER, type FlagReader } from '../../../platform/features/index.js';
import { currentContext, type Actor } from '../../../platform/tenancy/index.js';
import { CONSENT_KINDS, type ConsentKind } from '../domain/consent-kind.js';
import { ConsentRepository } from '../infra/consent.repository.js';
import { ConsentRevokedRegistry } from './consent-revoked.registry.js';

export type ConsentDecision = 'granted' | 'declined' | 'revoked';
export type ConsentStateName = 'never' | 'granted' | 'declined' | 'revoked';
export interface ConsentState {
  kind: ConsentKind;
  state: ConsentStateName;
  decidedAt: string | null;
  textVersion: number | null;
  currentTextVersion: number;
  stale: boolean;
}
export interface DecideInput {
  kind: ConsentKind;
  textVersion: number;
  decision: ConsentDecision;
  eraseData?: boolean;
}

/** `eraseData` só vale na revogação destes tipos (decisões L-12 e L-43). */
const ERASABLE: readonly ConsentKind[] = ['album', 'health_diary', 'health'];
const AUDIT_ACTION = { granted: 'consent.grant', declined: 'consent.decline', revoked: 'consent.revoke' } as const;

/**
 * Estado das seis autorizações e decisão do aluno. Todo método exige transação aberta (o chamador abre).
 * Não existem `currentState` nem `decision` (L-41): só `states`, `missing` e `decide`.
 */
@Injectable()
export class ConsentService {
  constructor(
    private readonly db: Db,
    private readonly repo: ConsentRepository,
    private readonly audit: AuditService,
    private readonly revoked: ConsentRevokedRegistry,
    @Inject(FLAG_READER) private readonly flags: FlagReader,
  ) {}

  private requireTx(): void {
    if (!this.db.hasTransaction()) throw new Error('CONSENT_REQUIRES_TX');
  }

  /** Sempre as seis, na ordem fixa. O estado vem da última linha de cada tipo. */
  async states(athleteId: string): Promise<ConsentState[]> {
    this.requireTx();
    const latest = await this.repo.latest(athleteId);
    const versions = await this.repo.currentVersions();
    const byKind = new Map(latest.map((r) => [r.kind, r]));
    return CONSENT_KINDS.map((kind) => {
      const row = byKind.get(kind);
      const current = versions.get(kind) ?? 0;
      const state: ConsentStateName = row?.decision ?? 'never';
      return {
        kind,
        state,
        decidedAt: row ? row.decided_at.toISOString() : null,
        textVersion: row?.text_version ?? null,
        currentTextVersion: current,
        stale: state === 'granted' && row !== undefined && row.text_version < current,
      };
    });
  }

  /**
   * Tipos cujo estado não é `granted` com a versão vigente do texto. Texto vencido não autoriza.
   * Antes de ler, pega a trava compartilhada de cada tipo (em ordem fixa): uma revogação em andamento termina primeiro e a leitura já a enxerga,
   * e uma revogação que chega depois espera esta transação acabar. Por isso nenhuma leitura autorizada termina depois da revogação confirmada.
   */
  async missing(athleteId: string, kinds: ConsentKind[]): Promise<ConsentKind[]> {
    this.requireTx();
    const wanted = [...new Set(kinds)].sort((a, b) => CONSENT_KINDS.indexOf(a) - CONSENT_KINDS.indexOf(b));
    for (const kind of wanted) {
      if (!CONSENT_KINDS.includes(kind)) throw new Error('CONSENT_KIND_UNKNOWN');
      await this.repo.lockShared(athleteId, kind);
    }
    if (wanted.length === 0) return [];
    const states = new Map((await this.states(athleteId)).map((s) => [s.kind, s]));
    return wanted.filter((k) => {
      const s = states.get(k);
      return !(s && s.state === 'granted' && !s.stale && s.currentTextVersion > 0);
    });
  }

  /** Decisão do próprio aluno (a rota 39 só deixa o papel `athlete` chegar aqui). Devolve o estado do tipo depois da decisão. */
  async decide(actor: Actor, input: DecideInput): Promise<ConsentState> {
    this.requireTx();
    if (!actor.roles.athlete) throw new AppError('FORBIDDEN', 403);
    const athleteId = actor.userId;
    const { kind, decision } = input;
    // Serializa as decisões do mesmo aluno e tipo, e espera as leituras que já passaram pelo gate.
    await this.repo.lockExclusive(athleteId, kind);

    const erase = input.eraseData === true;
    if (erase && !(decision === 'revoked' && ERASABLE.includes(kind))) throw new AppError('VALIDATION_FAILED', 422);

    const all = await this.states(athleteId);
    const cur = all.find((s) => s.kind === kind)!;
    if (input.textVersion !== cur.currentTextVersion) throw new AppError('CONSENT_TEXT_STALE', 409, [{ currentVersion: cur.currentTextVersion }]);
    if (kind === 'bodyfat' && decision === 'granted' && !(await this.flags.isEnabled('body_fat_estimate'))) throw new AppError('FEATURE_DISABLED', 403);

    // Quem revogou e manteve o guardado pode pedir o apagamento depois: grava de novo e chama os tratadores. Sem isso, a API diria "ok" sem apagar.
    // Se a última revogação já apagou, repetir não grava linha nem auditoria: com a autorização revogada, nada novo do tipo foi guardado depois.
    const changes = this.transition(cur, decision);
    const write = changes || (erase && !(await this.repo.lastRevokeErased(athleteId, kind)));
    if (!write) return cur;

    await this.repo.insert(athleteId, kind, input.textVersion, decision);
    const meta = decision === 'revoked' ? { kind, textVersion: input.textVersion, eraseData: erase } : { kind, textVersion: input.textVersion };
    await this.audit.record(AUDIT_ACTION[decision], { subjectUserId: athleteId, meta });
    if (decision === 'revoked') {
      // Mesma transação: se um tratador falhar, a revogação inteira é desfeita.
      await this.revoked.dispatch({ tenantId: currentContext()!.tenantId!, athleteId, kind, textVersion: input.textVersion, eraseData: erase });
    }
    return (await this.states(athleteId)).find((s) => s.kind === kind)!;
  }

  /** true = grava linha; false = repete o estado atual (200 sem gravar); lança 422 quando a mudança não é possível. */
  private transition(cur: ConsentState, decision: ConsentDecision): boolean {
    const invalid = () => new AppError('CONSENT_TRANSITION_INVALID', 422);
    switch (decision) {
      case 'granted':
        return !(cur.state === 'granted' && !cur.stale);
      case 'declined':
        if (cur.state === 'never') return true;
        if (cur.state === 'declined') return false;
        throw invalid();
      case 'revoked':
        if (cur.state === 'granted') return true;
        if (cur.state === 'revoked') return false;
        throw invalid();
    }
  }
}
