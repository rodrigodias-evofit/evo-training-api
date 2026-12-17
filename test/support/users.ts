// Cria usuários extras (como evo_migrator) para os testes que mudam estado (bloqueio, status).
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { testPasswordHash, type TeamSeed } from './seed-full.js';

export async function createUser(admin: pg.Client, team: TeamSeed, email: string, status = 'active'): Promise<string> {
  const id = randomUUID();
  await admin.query(
    `INSERT INTO users (id, tenant_id, email, name, password_hash, is_coach, status) VALUES ($1, $2, $3, 'Treinador Exemplo', $4, true, $5)`,
    [id, team.tenantId, email, await testPasswordHash(), status],
  );
  return id;
}
