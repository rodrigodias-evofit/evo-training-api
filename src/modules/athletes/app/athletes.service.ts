import { Injectable } from '@nestjs/common';
import { AccessGate, AccessService } from '../../access/index.js';
import { Db } from '../../../platform/db/index.js';
import { AppError, NotFoundError } from '../../../platform/errors/index.js';
import { decodeIdCursor, encodeIdCursor } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { AthletesListRepository, type AthleteRow } from '../infra/athletes-list.repository.js';

const toItem = (r: AthleteRow) => ({
  id: r.id,
  name: r.name,
  email: r.email,
  status: r.status,
  coach: r.coach_id && r.coach_name !== null ? { id: r.coach_id, name: r.coach_name } : null,
});

@Injectable()
export class AthletesService {
  constructor(
    private readonly db: Db,
    private readonly repo: AthletesListRepository,
    private readonly gate: AccessGate,
    private readonly access: AccessService,
  ) {}

  /** Administrador (mesmo acumulando treinador) vê todos; treinador sem o papel de administrador vê só os vinculados a ele. */
  list(actor: Actor, query: { q?: string; status: 'active' | 'disabled'; cursor?: string; limit: number }) {
    const afterId = decodeIdCursor(query.cursor);
    const onlyCoach = actor.roles.admin ? null : actor.userId;
    return this.db.transaction(async () => {
      const after = afterId === null ? null : await this.repo.position(afterId);
      if (afterId !== null && !after) throw new AppError('VALIDATION_FAILED', 400); // o aluno do cursor não existe mais nesta equipe
      const rows = await this.repo.list({ status: query.status, onlyCoach, q: query.q ?? null, after, limit: query.limit });
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);
      return { items: page.map(toItem), nextCursor: rows.length > query.limit && last ? encodeIdCursor(last.id) : null };
    });
  }

  async summary(actor: Actor, athleteIdParam: string) {
    const grant = await this.gate.forAthlete(actor, athleteIdParam, { link: true, adminOk: true }, 'athlete.summary');
    const row = await this.db.transaction(() => this.repo.byId(grant.athleteId));
    if (!row) throw new NotFoundError();
    return { ...toItem(row), consents: await this.access.consentStates(grant.athleteId) };
  }
}
