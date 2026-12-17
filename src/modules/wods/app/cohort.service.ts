import { Injectable } from '@nestjs/common';
import { Db, isUniqueViolation } from '../../../platform/db/index.js';
import { AppError, NotFoundError } from '../../../platform/errors/index.js';
import { decodeIdCursor, encodeIdCursor } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { nameKey } from '../../../platform/text/index.js';
import { CohortRepository, type CohortRow, type MemberRow } from '../infra/cohort.repository.js';

const toDto = (c: CohortRow, members: MemberRow[]) => ({
  id: c.id,
  name: c.name,
  memberCount: c.member_count,
  members: members.filter((m) => m.cohort_id === c.id).map((m) => ({ athleteId: m.athlete_id, name: m.name })),
  archivedAt: c.archived_at ? c.archived_at.toISOString() : null,
  createdAt: c.created_at.toISOString(),
});
export type CohortDto = ReturnType<typeof toDto>;

/** O administrador enxerga todos os membros; o treinador, só os alunos com vínculo ativo com ele. */
const scopeOf = (actor: Actor): string | null => (actor.roles.admin ? null : actor.userId);
const nameConflict = (e: unknown): unknown => (isUniqueViolation(e, 'cohorts_name_key_active') ? new AppError('CONFLICT', 409) : e);

@Injectable()
export class CohortService {
  constructor(
    private readonly db: Db,
    private readonly repo: CohortRepository,
  ) {}

  list(actor: Actor, q: { archived: 'true' | 'false'; cursor?: string; limit: number }) {
    const afterId = decodeIdCursor(q.cursor);
    return this.db.transaction(async () => {
      if (afterId !== null && !(await this.repo.byId(afterId))) throw new AppError('VALIDATION_FAILED', 400); // a turma do cursor não existe nesta equipe
      const rows = await this.repo.list({ archived: q.archived === 'true', afterId, limit: q.limit });
      const page = rows.slice(0, q.limit);
      const members = await this.repo.members(page.map((c) => c.id), scopeOf(actor));
      const last = page.at(-1);
      return { items: page.map((c) => toDto(c, members)), nextCursor: rows.length > q.limit && last ? encodeIdCursor(last.id) : null };
    });
  }

  create(actor: Actor, body: { name: string; athleteIds: string[] }): Promise<CohortDto> {
    const name = body.name.trim();
    const key = nameKey(name);
    if (key === '') throw new AppError('VALIDATION_FAILED', 400);
    return this.db.transaction(async () => {
      // Qualquer id fora da regra (inexistente, de outra equipe, inativo ou sem vínculo com este treinador) dá o mesmo 404; nada é gravado.
      const linked = await this.repo.linkedActiveAthletes(body.athleteIds, actor.userId);
      if (linked.size !== body.athleteIds.length) throw new NotFoundError();
      let id: string;
      try {
        id = await this.repo.insert(name, key, actor.userId);
      } catch (e) {
        throw nameConflict(e);
      }
      await this.repo.addMembers(id, body.athleteIds);
      return this.read(actor, id);
    });
  }

  rename(actor: Actor, id: string, body: { name?: string }): Promise<CohortDto> {
    const name = body.name?.trim() ?? '';
    const key = nameKey(name);
    if (key === '') throw new AppError('VALIDATION_FAILED', 400);
    return this.db.transaction(async () => {
      if (!(await this.repo.lockActive(id))) throw new NotFoundError();
      try {
        await this.repo.rename(id, name, key);
      } catch (e) {
        throw nameConflict(e);
      }
      return this.read(actor, id);
    });
  }

  /**
   * Troca a lista de membros. Cada id precisa ser aluno ativo vinculado a quem chama, ou já um membro que ele enxerga.
   * Só os membros que ele enxerga saem quando faltam na lista: quem ele não vê (aluno de outro treinador) continua na turma.
   */
  setMembers(actor: Actor, id: string, body: { athleteIds: string[] }): Promise<CohortDto> {
    return this.db.transaction(async () => {
      if (!(await this.repo.lockActive(id))) throw new NotFoundError();
      const visible = new Set((await this.repo.members([id], scopeOf(actor))).map((m) => m.athlete_id));
      const fresh = body.athleteIds.filter((a) => !visible.has(a));
      const linked = await this.repo.linkedActiveAthletes(fresh, actor.userId);
      if (fresh.some((a) => !linked.has(a))) throw new NotFoundError();
      const wanted = new Set(body.athleteIds);
      await this.repo.removeMembers(id, [...visible].filter((a) => !wanted.has(a)));
      await this.repo.addMembers(id, fresh);
      return this.read(actor, id);
    });
  }

  archive(id: string): Promise<void> {
    return this.db.transaction(async () => {
      if (!(await this.repo.lockActive(id))) throw new NotFoundError();
      await this.repo.archive(id);
    });
  }

  private async read(actor: Actor, id: string): Promise<CohortDto> {
    const row = await this.repo.byId(id);
    if (!row) throw new NotFoundError();
    return toDto(row, await this.repo.members([id], scopeOf(actor)));
  }
}
