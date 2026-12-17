// Cria usuários extras (como evo_migrator) para os testes que mudam estado (bloqueio, status).
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { newToken } from '../../src/platform/crypto/token.js';
import { testPasswordHash, type TeamSeed } from './seed-full.js';

export async function createUser(admin: pg.Client, team: TeamSeed, email: string, status = 'active'): Promise<string> {
  const id = randomUUID();
  await admin.query(
    `INSERT INTO users (id, tenant_id, email, name, password_hash, is_coach, status) VALUES ($1, $2, $3, 'Treinador Exemplo', $4, true, $5)`,
    [id, team.tenantId, email, await testPasswordHash(), status],
  );
  return id;
}

/** Administrador extra (também treinador, para poder perder só o papel de administrador) com sessão aberta. Devolve o id e o token. */
export async function createAdminWithSession(admin: pg.Client, team: TeamSeed, email: string): Promise<{ id: string; token: string }> {
  const id = randomUUID();
  await admin.query(
    `INSERT INTO users (id, tenant_id, email, name, password_hash, is_admin, is_coach) VALUES ($1, $2, $3, 'Administrador Extra', $4, true, true)`,
    [id, team.tenantId, email, await testPasswordHash()],
  );
  const { token, hash } = newToken(team.tenantId);
  await admin.query(`INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at) VALUES ($1, $2, $3, 'web', now() + interval '180 days')`, [team.tenantId, id, hash]);
  return { id, token };
}
