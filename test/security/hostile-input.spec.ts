/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Entrada hostil nunca vira erro 500, e o cursor da lista de alunos não leva dado pessoal.
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;

beforeAll(async () => {
  td = await createTestDatabase('hostile');
  admin = await connect(td.adminUrl);
  ({ teamA: A } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl });
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

const get = (path: string) => api<any>(app, 'GET', path, { token: A.tokens.admin });
const cursor = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
const newAthlete = async (name: string): Promise<string> => {
  const id = randomUUID();
  await admin.query(
    `INSERT INTO users (id, tenant_id, email, name, password_hash, is_athlete, birth_date) VALUES ($1, $2, $3, $4, 'x', true, '1990-01-01')`,
    [id, A.tenantId, `${id}@exemplo.test`, name],
  );
  return id;
};

describe('cursor da lista de alunos', () => {
  it('percorre nomes longos, com acento e com maiúscula especial, sem repetir nem pular, e não leva o nome', async () => {
    const long = `Ágata ${'Sobrenomeção '.repeat(8)}`.slice(0, 115);
    const names = [`${long} 1`, `${long} 2`, 'İpek Exemplo', 'ipek exemplo', 'ẞanta Exemplo', 'ÓSCAR Exemplo', 'Óscar Exemplo'];
    const ids = new Set(await Promise.all(names.map(newAthlete)));
    const seen: string[] = [];
    let next: string | null = null;
    for (let i = 0; i < 40; i += 1) {
      const r: any = await get(`/v1/athletes?limit=1${next ? `&cursor=${next}` : ''}`);
      expect(r.status).toBe(200);
      seen.push(...r.body.items.map((x: any) => x.id));
      next = r.body.nextCursor;
      if (!next) break;
      const open = Buffer.from(next, 'base64url').toString('utf8');
      for (const part of [...names, r.body.items[0].name]) expect(open.toLowerCase()).not.toContain(part.toLowerCase());
    }
    expect(next).toBeNull();
    expect(new Set(seen).size).toBe(seen.length);
    for (const id of ids) expect(seen).toContain(id);
  });
});

describe('entrada hostil responde 400, nunca 500', () => {
  const bad = [
    cursor({ id: '-'.repeat(36) }),
    cursor({ name: 'a', id: '-'.repeat(36) }),
    cursor({ createdAt: '2026-01-01T00:00:00.000Z', id: '-'.repeat(36) }),
    cursor({ createdAt: 'Thu, 01 Jan 1970 00:00:00 GMT (x)', id: randomUUID() }),
    cursor({ at: '+275760-09-13T00:00:00.000Z', id: randomUUID() }),
    cursor({ at: '0000-01-01T00:00:00.000Z', id: randomUUID() }),
    cursor({ at: '2026-01-01T00:00:00.000Z', id: '-'.repeat(36) }),
    cursor({ at: '2026-01-01', id: randomUUID() }),
    cursor({ at: '2026-01-01T00:00:00Z', id: randomUUID() }),
    cursor(null),
    cursor([]),
    'nao-e-cursor',
  ];
  it.each(['/v1/athletes', '/v1/team/users', '/v1/team/invites', '/v1/team/audit'])('cursor adulterado em %s', async (path) => {
    for (const c of bad) expect({ c, status: (await get(`${path}?cursor=${c}`)).status }).toEqual({ c, status: 400 });
  });
  it('cursor de um aluno que não existe nesta equipe', async () => {
    expect((await get(`/v1/athletes?cursor=${cursor({ id: randomUUID() })}`)).status).toBe(400);
  });
  it('caractere nulo na busca', async () => expect((await get('/v1/athletes?q=a%00b')).status).toBe(400));
  it('caractere nulo no corpo, em qualquer profundidade, com e sem sessão', async () => {
    const nul = 'a\u0000b';
    expect((await api<any>(app, 'PATCH', '/v1/team', { token: A.tokens.admin, body: { name: nul } })).status).toBe(400);
    expect((await api<any>(app, 'POST', '/v1/auth/login', { body: { email: 'a@exemplo.test', password: 'senha-de-teste-10', client: 'web', deviceLabel: nul } })).status).toBe(400);
    expect((await api<any>(app, 'POST', '/v1/auth/login', { body: { email: `a\u0000@exemplo.test`, password: 'senha-de-teste-10', client: 'web' } })).status).toBe(400);
  });
});
