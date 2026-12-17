import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';

export interface TeamUserRow {
  id: string;
  name: string;
  email: string;
  is_admin: boolean;
  is_coach: boolean;
  is_athlete: boolean;
  status: string;
  last_login_at: Date | null;
  created_at: Date;
}

/** Consultas de administração de usuários e criação no aceite do convite. Rodam na transação atual (RLS da equipe). */
@Injectable()
export class TeamUserRepository {
  constructor(private readonly db: Db) {}

  async list(
    role: 'admin' | 'coach' | 'athlete' | undefined,
    status: 'active' | 'disabled' | undefined,
    cursor: { createdAt: string; id: string } | null,
    limit: number,
  ): Promise<TeamUserRow[]> {
    return this.db.client().$queryRaw<TeamUserRow[]>`
      SELECT id, name, email, is_admin, is_coach, is_athlete, status, last_login_at, created_at FROM users
      WHERE status IN ('active', 'disabled')
        AND (${status ?? null}::text IS NULL OR status = ${status ?? null}::text)
        AND (${role ?? null}::text IS NULL OR (${role ?? null}::text = 'admin' AND is_admin)
             OR (${role ?? null}::text = 'coach' AND is_coach) OR (${role ?? null}::text = 'athlete' AND is_athlete))
        AND (${cursor?.createdAt ?? null}::timestamptz IS NULL
             OR (created_at, id) < (${cursor?.createdAt ?? null}::timestamptz, ${cursor?.id ?? null}::uuid))
      ORDER BY created_at DESC, id DESC LIMIT ${limit + 1}::int`;
  }

  /**
   * Trava as linhas dos administradores ativos, sempre em ordem de id (sem deadlock entre duas mudanças).
   * Depois de esperar a trava, o banco reavalia a condição: quem deixou de ser administrador ativo sai da lista.
   */
  async lockActiveAdmins(): Promise<string[]> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`
      SELECT id FROM users WHERE is_admin AND status = 'active' ORDER BY id FOR UPDATE`;
    return r.map((x) => x.id);
  }

  /** Só usuário ativo ou desativado: apagado ou em apagamento conta como inexistente. */
  async byIdForUpdate(id: string): Promise<TeamUserRow | null> {
    const r = await this.db.client().$queryRaw<TeamUserRow[]>`
      SELECT id, name, email, is_admin, is_coach, is_athlete, status, last_login_at, created_at
      FROM users WHERE id = ${id}::uuid AND status IN ('active', 'disabled') FOR UPDATE`;
    return r[0] ?? null;
  }

  async update(id: string, isAdmin: boolean, isCoach: boolean, status: string): Promise<TeamUserRow> {
    const r = await this.db.client().$queryRaw<TeamUserRow[]>`
      UPDATE users SET is_admin = ${isAdmin}, is_coach = ${isCoach}, status = ${status}
      WHERE id = ${id}::uuid
      RETURNING id, name, email, is_admin, is_coach, is_athlete, status, last_login_at, created_at`;
    return r[0]!;
  }

  /** Cria o usuário do aceite. O gatilho users_adult_check é a segunda barreira da idade. */
  async insert(u: {
    email: string;
    name: string;
    passwordHash: string;
    isAdmin: boolean;
    isCoach: boolean;
    isAthlete: boolean;
    birthDate: string | null;
  }): Promise<string> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`
      INSERT INTO users (tenant_id, email, name, password_hash, is_admin, is_coach, is_athlete, birth_date)
      VALUES (app_tenant_id(), ${u.email}, ${u.name}, ${u.passwordHash}, ${u.isAdmin}, ${u.isCoach}, ${u.isAthlete}, ${u.birthDate}::date)
      RETURNING id`;
    return r[0]!.id;
  }

  /** Aluno só entra com 18 anos completos hoje em Brasília: o dia em que completa 18 já vale (mesma conta do gatilho). */
  async isAdultOnBrasiliaToday(birthDate: string): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ ok: boolean }[]>`
      SELECT ((${birthDate}::date + interval '18 years')::date <= (now() AT TIME ZONE 'America/Sao_Paulo')::date) AS ok`;
    return r[0]!.ok;
  }
}
