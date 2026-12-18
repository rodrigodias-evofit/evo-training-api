import { Injectable } from '@nestjs/common';
import { AuditService } from '../../audit/index.js';
import { Db } from '../../../platform/db/index.js';
import { ConsentRequiredError, ForbiddenError, NotFoundError } from '../../../platform/errors/index.js';
import { currentContext, type Actor } from '../../../platform/tenancy/index.js';
import { CONSENT_KINDS, type ConsentKind } from '../domain/consent-kind.js';
import { mintGrant, type AccessGrant } from '../domain/grant.js';
import { UUID_RE, type AccessReason, type Need } from '../domain/need.js';
import { AthleteLinkRepository } from '../infra/athlete-link.repository.js';
import { ConsentService } from './consent.service.js';

class GateDenied extends Error {}
class ConsentDenied extends Error {
  constructor(
    readonly why: AccessReason,
    readonly missing: ConsentKind[],
  ) {
    super('consent denied');
  }
}

const KNOWN_NEED_KEYS = new Set(['link', 'consent', 'board', 'adminOk', 'write']);
/** O treinador só vê o que o aluno guarda se a autorização-base também está ativa (os textos (f) e (d) dizem isso ao aluno). */
const REQUIRES_BASE: Partial<Record<ConsentKind, ConsentKind>> = { health_diary: 'health', album_coach: 'album' };
const HEALTH_READ_KINDS: readonly ConsentKind[] = ['health', 'health_diary', 'meal_ai'];

/** Único código que decide se alguém acessa dado de um aluno. Só ele cria um AccessGrant. Nega tudo o que não conhece. */
@Injectable()
export class AccessGate {
  constructor(
    private readonly db: Db,
    private readonly repo: AthleteLinkRepository,
    private readonly consents: ConsentService,
    private readonly audit: AuditService,
  ) {}

  async forAthlete(actor: Actor, athleteIdParam: string, need: Need, why: AccessReason): Promise<AccessGrant> {
    // Necessidade desconhecida (chave ou tipo que o gate não conhece): erro de programa, nunca concessão.
    if (Object.keys(need).some((k) => !KNOWN_NEED_KEYS.has(k))) throw new Error('GATE_NEED_UNKNOWN');
    if (need.board) throw new Error('GATE_NEED_NOT_AVAILABLE_YET'); // C4: HIST-ET-021
    const kinds = need.consent ?? [];
    if (!Array.isArray(kinds) || kinds.some((k) => !CONSENT_KINDS.includes(k))) throw new Error('GATE_NEED_UNKNOWN');
    if (kinds.length > 0 && !this.db.hasTransaction()) throw new Error('GATE_REQUIRES_TX'); // o registro de acesso vai na transação da leitura
    if (need.write && !this.db.hasTransaction()) throw new Error('GATE_REQUIRES_TX'); // a trava da linha do aluno vale até o fim da escrita
    // Texto que não é UUID vira 404, nunca erro 500 do banco. Vale antes de qualquer consulta.
    if (athleteIdParam !== 'me' && !UUID_RE.test(athleteIdParam)) throw new NotFoundError();
    const athleteId = athleteIdParam === 'me' ? actor.userId : athleteIdParam.toLowerCase();
    if (athleteIdParam === 'me' && !actor.roles.athlete) throw new NotFoundError();
    const run = async (): Promise<AccessGrant> => {
      // A RLS limita à equipe do token: id de outra equipe, ou que não é aluno, não aparece.
      // Na escrita, a mesma consulta trava a linha do aluno: aluno em apagamento conta como inexistente.
      if (!(await (need.write ? this.repo.holdAthleteForWrite(athleteId) : this.repo.athleteExists(athleteId)))) throw new NotFoundError();
      const base = { athleteId, tenantId: currentContext()!.tenantId!, actorUserId: actor.userId };
      if (actor.roles.athlete && actor.userId === athleteId) return mintGrant({ ...base, kind: 'self', consents: [] });
      if (actor.roles.coach && (await this.repo.hasActiveLink(athleteId, actor.userId))) {
        const required = this.withBase(kinds);
        const missing = await this.consents.missing(athleteId, required);
        if (missing.length > 0) throw new ConsentDenied(why, missing);
        await this.recordAccess(required, why, athleteId);
        return mintGrant({ ...base, kind: 'link', consents: required });
      }
      // Administrador nunca recebe concessão de saúde: só o que não exige autorização.
      if (actor.roles.admin && need.adminOk && kinds.length === 0) return mintGrant({ ...base, kind: 'team_admin', consents: [] });
      throw new GateDenied();
    };
    try {
      return this.db.hasTransaction() ? await run() : await this.db.transaction(run);
    } catch (e) {
      if (e instanceof GateDenied || e instanceof ConsentDenied) {
        // Fora da transação principal: a linha de authz.denied sobrevive à resposta de erro.
        const http = currentContext()?.http ?? { method: '-', route: '-' };
        await this.audit.recordDenied({
          rule: e instanceof ConsentDenied ? `consent:${e.missing[0]}` : `access:${why}`,
          method: http.method,
          route: http.route,
          subjectUserId: athleteId,
        });
        throw e instanceof ConsentDenied ? new ConsentRequiredError(e.missing) : new ForbiddenError();
      }
      throw e;
    }
  }

  /**
   * Para tarefas do sistema (IA, exportação). Devolve null se algum tipo não está concedido na versão vigente; nunca lança por falta de autorização.
   * Exige transação e equipe abertas (`db.asTenant`).
   */
  async forSystem(athleteId: string, kinds: ConsentKind[], why: AccessReason): Promise<AccessGrant | null> {
    if (!this.db.hasTransaction()) throw new Error('GATE_REQUIRES_TX');
    const tenantId = currentContext()?.tenantId;
    if (!tenantId) throw new Error('GATE_REQUIRES_TENANT');
    if (!UUID_RE.test(athleteId) || kinds.some((k) => !CONSENT_KINDS.includes(k))) throw new Error('GATE_NEED_UNKNOWN');
    const id = athleteId.toLowerCase();
    if (!(await this.repo.athleteExists(id))) return null;
    if ((await this.consents.missing(id, kinds)).length > 0) return null;
    if (kinds.some((k) => HEALTH_READ_KINDS.includes(k))) {
      await this.audit.record('access.health_read', { subjectUserId: id, actor: { kind: 'system' }, meta: { consents: kinds, reason: why } });
    }
    return mintGrant({ kind: 'system', athleteId: id, tenantId, actorUserId: '', consents: kinds });
  }

  /** Escrita do próprio aluno. Lança ConsentRequiredError se o tipo não está concedido na versão vigente (texto vencido não vale). */
  async assertOwnConsent(actor: Actor, kind: ConsentKind): Promise<void> {
    if (!this.db.hasTransaction()) throw new Error('GATE_REQUIRES_TX');
    if (!actor.roles.athlete) throw new ForbiddenError();
    const missing = await this.consents.missing(actor.userId, [kind]);
    if (missing.length === 0) return;
    const http = currentContext()?.http ?? { method: '-', route: '-' };
    await this.audit.recordDenied({ rule: `consent:${missing[0]}`, method: http.method, route: http.route, subjectUserId: actor.userId });
    throw new ConsentRequiredError(missing);
  }

  private withBase(kinds: ConsentKind[]): ConsentKind[] {
    const out = new Set<ConsentKind>(kinds);
    for (const k of kinds) {
      const base = REQUIRES_BASE[k];
      if (base) out.add(base);
    }
    return CONSENT_KINDS.filter((k) => out.has(k));
  }

  private async recordAccess(kinds: ConsentKind[], why: AccessReason, athleteId: string): Promise<void> {
    if (why === 'photo.link' || why === 'photo.content') {
      // HIST-ET-023 (L-44, critério 5): abrir foto grava só `access.photo_view` com a finalidade (uma linha no link e outra no conteúdo),
      // sem `access.health_read` a mais. Assim a foto de refeição aparece no histórico do aluno como foto.
      if (kinds.includes('health_diary')) await this.audit.record('access.photo_view', { subjectUserId: athleteId, meta: { purpose: 'meal' } });
      if (kinds.some((k) => k === 'album' || k === 'album_coach')) await this.audit.record('access.photo_view', { subjectUserId: athleteId, meta: { purpose: 'album' } });
      return;
    }
    if (kinds.some((k) => HEALTH_READ_KINDS.includes(k))) {
      await this.audit.record('access.health_read', { subjectUserId: athleteId, meta: { consents: kinds, reason: why } });
    }
    if (kinds.some((k) => k === 'album' || k === 'album_coach')) {
      await this.audit.record('access.photo_view', { subjectUserId: athleteId, meta: { purpose: 'album' } });
    }
    if (kinds.includes('meal_ai') && why === 'meal.photo') {
      // Decisão L-44: foto de refeição.
      await this.audit.record('access.photo_view', { subjectUserId: athleteId, meta: { purpose: 'meal' } });
    }
  }
}
