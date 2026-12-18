import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';

export interface LinkRow {
  id: string;
  athlete_id: string;
  coach_id: string;
  created_at: Date;
}

/** Todas as consultas rodam na transação atual, com a equipe do contexto (RLS). */
@Injectable()
export class AthleteLinkRepository {
  constructor(private readonly db: Db) {}

  /** Usuário da equipe que é aluno (ativo ou desativado; apagado conta como inexistente). */
  async athleteExists(athleteId: string): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ one: number }[]>`
      SELECT 1 AS one FROM users WHERE id = ${athleteId}::uuid AND is_athlete AND status IN ('active', 'disabled')`;
    return r.length > 0;
  }

  /**
   * Igual a `athleteExists`, com a linha travada (`FOR SHARE`) até o fim da transação: o pedido de apagamento da conta
   * (`UPDATE users SET status = 'erasing'`) espera a escrita em curso. Depois dele, o aluno não aparece mais.
   */
  async holdAthleteForWrite(athleteId: string): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ one: number }[]>`
      SELECT 1 AS one FROM users WHERE id = ${athleteId}::uuid AND is_athlete AND status IN ('active', 'disabled') FOR SHARE`;
    return r.length > 0;
  }

  async hasActiveLink(athleteId: string, coachId: string): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ one: number }[]>`
      SELECT 1 AS one FROM athlete_links WHERE athlete_id = ${athleteId}::uuid AND coach_id = ${coachId}::uuid AND ended_at IS NULL`;
    return r.length > 0;
  }

  /** 1ª trava da ordem fixa. Mesma instrução de TeamUserRepository.lockActiveAdmins: por id, sem impasse entre fluxos. */
  async lockActiveAdmins(): Promise<void> {
    await this.db.client().$queryRaw`SELECT id FROM users WHERE is_admin AND status = 'active' ORDER BY id FOR UPDATE`;
  }

  /** 2ª trava: a linha do aluno. Sem a linha: false. */
  async lockAthlete(athleteId: string): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`
      SELECT id FROM users WHERE id = ${athleteId}::uuid AND is_athlete AND status IN ('active', 'disabled') FOR UPDATE`;
    return r.length > 0;
  }

  /** 3ª trava: a linha do treinador. Devolve se ele é treinador ativo DEPOIS da trava (uma desativação simultânea já foi confirmada). */
  async lockCoach(coachId: string): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ is_coach: boolean; status: string }[]>`
      SELECT is_coach, status FROM users WHERE id = ${coachId}::uuid FOR UPDATE`;
    return r[0] !== undefined && r[0].is_coach && r[0].status === 'active';
  }

  async activeLink(athleteId: string): Promise<LinkRow | null> {
    const r = await this.db.client().$queryRaw<LinkRow[]>`
      SELECT id, athlete_id, coach_id, created_at FROM athlete_links WHERE athlete_id = ${athleteId}::uuid AND ended_at IS NULL`;
    return r[0] ?? null;
  }

  async endActive(athleteId: string): Promise<void> {
    await this.db.client().$executeRaw`UPDATE athlete_links SET ended_at = now() WHERE athlete_id = ${athleteId}::uuid AND ended_at IS NULL`;
  }

  async insert(athleteId: string, coachId: string, createdBy: string): Promise<LinkRow> {
    const r = await this.db.client().$queryRaw<LinkRow[]>`
      INSERT INTO athlete_links (tenant_id, athlete_id, coach_id, created_by)
      VALUES (app_tenant_id(), ${athleteId}::uuid, ${coachId}::uuid, ${createdBy}::uuid)
      RETURNING id, athlete_id, coach_id, created_at`;
    return r[0]!;
  }
}
