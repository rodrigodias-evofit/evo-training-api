import { Injectable } from '@nestjs/common';
import type { AccessReason } from '../../access/index.js';
import { AppError, NotFoundError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { isGenerating, isOpenState } from '../domain/states.js';
import type { VersionRow } from '../domain/week.types.js';
import { WeeksRepository } from '../infra/weeks.repository.js';
import { WeekAccess } from './week-access.js';
import { WeekViews } from './week-views.js';

/**
 * Porta única das rotas que mudam uma versão aberta (a 55 agora; a 014 e a 015 usam a mesma). Numa transação:
 * trava a linha da versão, confere o vínculo do treinador, o estado (`WEEK_NOT_EDITABLE`) e se a IA ainda gera (`WEEK_GENERATING`, L-104).
 */
@Injectable()
export class VersionGuard {
  constructor(
    private readonly repo: WeeksRepository,
    private readonly access: WeekAccess,
    private readonly views: WeekViews,
  ) {}

  /** `states` aceitos (padrão: `draft` e `in_review`). */
  async lockForChange(actor: Actor, versionId: string, opts: { states?: readonly string[]; blockWhileGenerating?: boolean; why?: AccessReason } = {}): Promise<VersionRow> {
    const v = await this.repo.lock(versionId);
    if (!v) throw new NotFoundError();
    await this.access.forVersionOf(actor, v.athleteId, opts.why ?? 'week.write');
    const ok = opts.states ? opts.states.includes(v.state) : isOpenState(v.state);
    if (!ok) throw new AppError('WEEK_NOT_EDITABLE', 409, [{ state: v.state }]);
    if (opts.blockWhileGenerating !== false && isGenerating((await this.views.generationOf(v))?.status)) throw new AppError('WEEK_GENERATING', 409);
    return v;
  }
}
