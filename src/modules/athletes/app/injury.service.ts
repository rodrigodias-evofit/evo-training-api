import { Injectable } from '@nestjs/common';
import { REGIONS, type Region } from '../../../method/index.js';
import { AccessGate, ConsentService, type AccessGrant } from '../../access/index.js';
import { Db, dbEnum } from '../../../platform/db/index.js';
import { AppError, NotFoundError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { todayInZone } from '../domain/dates.js';
import type { InjuryDto, InjuryRestriction } from '../domain/types.js';
import { InjuryRepository, type InjuryRow } from '../infra/injury.repository.js';
import { ProfileRepository } from '../infra/profile.repository.js';

export interface CreateInjuryInput {
  region: Region;
  patternCode?: string | null;
  note?: string;
  startedOn: string;
}
export interface UpdateInjuryInput {
  status?: 'closed';
  note?: string | null;
  closedOn?: string;
}

const toDto = (r: InjuryRow): InjuryDto => ({
  id: r.id,
  region: dbEnum(REGIONS, r.region, 'injuries.region'),
  patternCode: r.pattern_code,
  note: r.note,
  status: r.status,
  startedOn: r.started_on,
  closedOn: r.closed_on,
  recordedBy: r.recorded_by,
});

/**
 * Lesão é dado de saúde (decisões L-2, L-4, L-34, L-41). Sem a autorização `health` na versão vigente: o aluno não grava, o treinador não lê
 * nem grava, e nenhuma resposta diz se existe lesão guardada. A nota é texto livre de saúde: nunca vai a log, auditoria, mensagem de erro nem à IA.
 */
@Injectable()
export class InjuryService {
  constructor(
    private readonly db: Db,
    private readonly repo: InjuryRepository,
    private readonly profile: ProfileRepository,
    private readonly gate: AccessGate,
    private readonly consents: ConsentService,
  ) {}

  /** Rota 33. O gate com `consent` abre a linha `access.health_read` do treinador na mesma transação. */
  list(actor: Actor, athleteIdParam: string): Promise<{ injuries: InjuryDto[]; hiddenByConsent: boolean }> {
    return this.db.transaction(async () => {
      const grant = await this.gate.forAthlete(actor, athleteIdParam, { link: true, consent: ['health'] }, 'injury.read');
      // O próprio aluno nunca recebe CONSENT_REQUIRED na leitura: sem a autorização vigente, a lista vem vazia e marcada como oculta.
      if (grant.kind === 'self' && (await this.consents.missing(grant.athleteId, ['health'])).length > 0) return { injuries: [], hiddenByConsent: true };
      return { injuries: (await this.repo.list(grant)).map(toDto), hiddenByConsent: false };
    });
  }

  /** Rota 34. */
  create(actor: Actor, athleteIdParam: string, input: CreateInjuryInput, now: Date = new Date()): Promise<InjuryDto> {
    return this.db.transaction(async () => {
      const grant = await this.writeGrant(actor, athleteIdParam);
      if (input.startedOn > todayInZone(now, await this.profile.teamTimezone())) throw new AppError('VALIDATION_FAILED', 422);
      const pattern = input.patternCode ?? null;
      if (pattern !== null && !(await this.repo.patternExists(pattern))) throw new AppError('VALIDATION_FAILED', 422);
      const row = await this.repo.insert(grant, { region: input.region, patternCode: pattern, note: input.note ?? null, startedOn: input.startedOn });
      if (!row) throw new AppError('CONFLICT', 409);
      return toDto(row);
    });
  }

  /** Rota 35. Lesão encerrada não reabre e não muda a nota. */
  update(actor: Actor, athleteIdParam: string, injuryId: string, input: UpdateInjuryInput, now: Date = new Date()): Promise<InjuryDto> {
    return this.db.transaction(async () => {
      const grant = await this.writeGrant(actor, athleteIdParam);
      const row = await this.repo.findById(grant, injuryId);
      if (!row) throw new NotFoundError();
      if (input.status === undefined && input.note === undefined && input.closedOn === undefined) throw new AppError('VALIDATION_FAILED', 400);
      if (row.status === 'closed') throw new AppError('VALIDATION_FAILED', 422);
      if (input.closedOn !== undefined && input.status !== 'closed') throw new AppError('VALIDATION_FAILED', 422);
      let close: string | null = null;
      if (input.status === 'closed') {
        const today = todayInZone(now, await this.profile.teamTimezone());
        close = input.closedOn ?? today;
        if (close > today || close < row.started_on) throw new AppError('VALIDATION_FAILED', 422);
      }
      return toDto(await this.repo.update(grant, injuryId, { note: input.note, close }));
    });
  }

  /**
   * Decisão L-2: sem a autorização (a) na concessão, devolve listas vazias e `healthConsent: false`.
   * Quem chama obtém o grant por `gate.forSystem(athleteId, ['health'], 'generation.context')` (nulo sem a autorização) ou por `forAthlete`.
   */
  async activeRestrictionsForGeneration(
    grant: AccessGrant,
  ): Promise<{ healthConsent: boolean; injuries: InjuryRestriction[]; regions: Region[]; patterns: string[] }> {
    if (!grant.consents.includes('health')) return { healthConsent: false, injuries: [], regions: [], patterns: [] };
    const rows = await this.repo.activeRestrictions(grant);
    const injuries = rows.map((r): InjuryRestriction => ({ region: dbEnum(REGIONS, r.region, 'injuries.region'), pattern: r.pattern_code, active: true }));
    return {
      healthConsent: true,
      injuries,
      regions: [...new Set(injuries.map((i) => i.region))],
      patterns: [...new Set(injuries.flatMap((i) => (i.pattern === null ? [] : [i.pattern])))],
    };
  }

  /** Escrita exige a autorização `health` vigente: o treinador pelo gate, o aluno por `assertOwnConsent`. O administrador nunca chega aqui. */
  private async writeGrant(actor: Actor, athleteIdParam: string): Promise<AccessGrant> {
    const grant = await this.gate.forAthlete(actor, athleteIdParam, { link: true, consent: ['health'], write: true }, 'injury.write');
    if (grant.kind === 'self') await this.gate.assertOwnConsent(actor, 'health');
    return grant;
  }
}
