import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';

export interface CohortRow {
  id: string;
  name: string;
  archived_at: Date | null;
  created_at: Date;
  member_count: number;
}
export interface MemberRow {
  cohort_id: string;
  athlete_id: string;
  name: string;
}

/** Todas as consultas rodam na transação atual, na equipe do contexto (RLS). */
@Injectable()
export class CohortRepository {
  constructor(private readonly db: Db) {}

  list(p: { archived: boolean; afterId: string | null; limit: number }): Promise<CohortRow[]> {
    return this.db.client().$queryRaw<CohortRow[]>`
      SELECT c.id, c.name, c.archived_at, c.created_at,
             (SELECT count(*)::int FROM cohort_members m WHERE m.cohort_id = c.id) AS member_count
      FROM cohorts c
      WHERE (c.archived_at IS NOT NULL) = ${p.archived}
        AND (${p.afterId}::uuid IS NULL OR c.id < ${p.afterId}::uuid)
      ORDER BY c.id DESC LIMIT ${p.limit + 1}::int`;
  }

  async byId(id: string): Promise<CohortRow | null> {
    const r = await this.db.client().$queryRaw<CohortRow[]>`
      SELECT c.id, c.name, c.archived_at, c.created_at,
             (SELECT count(*)::int FROM cohort_members m WHERE m.cohort_id = c.id) AS member_count
      FROM cohorts c WHERE c.id = ${id}::uuid`;
    return r[0] ?? null;
  }

  /** Trava a linha da turma ativa até o fim da transação (a troca de membros e o arquivamento não se cruzam). */
  async lockActive(id: string): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`SELECT id FROM cohorts WHERE id = ${id}::uuid AND archived_at IS NULL FOR UPDATE`;
    return r.length > 0;
  }

  async isActive(id: string): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ one: number }[]>`SELECT 1 AS one FROM cohorts WHERE id = ${id}::uuid AND archived_at IS NULL`;
    return r.length > 0;
  }

  async insert(name: string, nameKey: string, createdBy: string): Promise<string> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`
      INSERT INTO cohorts (tenant_id, name, name_key, created_by) VALUES (app_tenant_id(), ${name}, ${nameKey}, ${createdBy}::uuid) RETURNING id`;
    return r[0]!.id;
  }

  async rename(id: string, name: string, nameKey: string): Promise<void> {
    await this.db.client().$executeRaw`UPDATE cohorts SET name = ${name}, name_key = ${nameKey} WHERE id = ${id}::uuid`;
  }

  async archive(id: string): Promise<void> {
    await this.db.client().$executeRaw`UPDATE cohorts SET archived_at = now() WHERE id = ${id}::uuid`;
  }

  /** Membros das turmas. Com `onlyCoach`, só os alunos com vínculo ativo com esse treinador. */
  members(cohortIds: string[], onlyCoach: string | null): Promise<MemberRow[]> {
    if (cohortIds.length === 0) return Promise.resolve([]);
    return this.db.client().$queryRaw<MemberRow[]>`
      SELECT m.cohort_id, m.athlete_id, u.name
      FROM cohort_members m
      JOIN users u ON u.id = m.athlete_id
      WHERE m.cohort_id = ANY(${cohortIds}::uuid[])
        AND (${onlyCoach}::uuid IS NULL OR EXISTS (
          SELECT 1 FROM athlete_links l WHERE l.athlete_id = m.athlete_id AND l.coach_id = ${onlyCoach}::uuid AND l.ended_at IS NULL))
      ORDER BY lower(u.name), u.id`;
  }

  /** Dos ids recebidos, os que são aluno ativo da equipe e vinculados a este treinador. */
  async linkedActiveAthletes(athleteIds: string[], coachId: string): Promise<Set<string>> {
    if (athleteIds.length === 0) return new Set();
    const r = await this.db.client().$queryRaw<{ id: string }[]>`
      SELECT u.id FROM users u
      WHERE u.id = ANY(${athleteIds}::uuid[]) AND u.is_athlete AND u.status = 'active'
        AND EXISTS (SELECT 1 FROM athlete_links l WHERE l.athlete_id = u.id AND l.coach_id = ${coachId}::uuid AND l.ended_at IS NULL)`;
    return new Set(r.map((x) => x.id));
  }

  /** Dos ids recebidos, os que têm vínculo ativo com este treinador (qualquer estado do usuário). Regra do quadro em `BoardService`. */
  async linkedTo(athleteIds: readonly string[], coachId: string): Promise<Set<string>> {
    if (athleteIds.length === 0) return new Set();
    const r = await this.db.client().$queryRaw<{ athlete_id: string }[]>`
      SELECT l.athlete_id FROM athlete_links l
      WHERE l.athlete_id = ANY(${[...athleteIds]}::uuid[]) AND l.coach_id = ${coachId}::uuid AND l.ended_at IS NULL`;
    return new Set(r.map((x) => x.athlete_id));
  }

  async addMembers(cohortId: string, athleteIds: string[]): Promise<void> {
    if (athleteIds.length === 0) return;
    await this.db.client().$executeRaw`
      INSERT INTO cohort_members (tenant_id, cohort_id, athlete_id)
      SELECT app_tenant_id(), ${cohortId}::uuid, a FROM unnest(${athleteIds}::uuid[]) AS a
      ON CONFLICT DO NOTHING`;
  }

  async removeMembers(cohortId: string, athleteIds: string[]): Promise<void> {
    if (athleteIds.length === 0) return;
    await this.db.client().$executeRaw`DELETE FROM cohort_members WHERE cohort_id = ${cohortId}::uuid AND athlete_id = ANY(${athleteIds}::uuid[])`;
  }

  /** Alunos-alvo de um WOD: membros da turma, ou todos os alunos ativos da equipe quando a turma é nula. */
  async targetAthleteIds(cohortId: string | null): Promise<string[]> {
    const r = cohortId
      ? await this.db.client().$queryRaw<{ id: string }[]>`
          SELECT m.athlete_id AS id FROM cohort_members m JOIN users u ON u.id = m.athlete_id
          WHERE m.cohort_id = ${cohortId}::uuid AND u.is_athlete AND u.status = 'active'`
      : await this.db.client().$queryRaw<{ id: string }[]>`SELECT id FROM users WHERE is_athlete AND status = 'active'`;
    return r.map((x) => x.id);
  }
}
