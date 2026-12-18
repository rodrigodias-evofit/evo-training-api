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
let B: TeamSeed;

beforeAll(async () => {
  td = await createTestDatabase('hostile');
  admin = await connect(td.adminUrl);
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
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

describe('cursor do catálogo', () => {
  it('percorre exercícios com nome longo e acento, sem repetir nem pular, e o cursor leva só o id', async () => {
    const names = ['Ágata Exemplo', 'Óscar Exemplo', 'Oscar Exemplo Dois', `Ação ${'Muito Longa '.repeat(5)}`.slice(0, 80), 'İpek Exemplo', 'ipek exemplo dois', 'ẞanta Exemplo'];
    const made = new Set<string>();
    for (const namePt of names) {
      const r = await api<any>(app, 'POST', '/v1/catalog/exercises', { token: A.tokens.admin, body: { namePt, patternCode: 'core', kind: 'accessory', stressRegions: ['hip'], equipment: [] } });
      expect(r.status, namePt).toBe(201);
      made.add(r.body.id);
    }
    const seen: string[] = [];
    let next: string | null = null;
    for (let i = 0; i < 40; i += 1) {
      const r: any = await get(`/v1/catalog/exercises?limit=1${next ? `&cursor=${next}` : ''}`);
      expect(r.status).toBe(200);
      seen.push(...r.body.items.map((x: any) => x.id));
      next = r.body.nextCursor;
      if (!next) break;
      const open = Buffer.from(next, 'base64url').toString('utf8');
      expect(Object.keys(JSON.parse(open))).toEqual(['id']);
      for (const part of [...names, r.body.items[0].namePt]) expect(open.toLowerCase()).not.toContain(part.toLowerCase());
    }
    expect(next).toBeNull();
    expect(new Set(seen).size).toBe(seen.length);
    for (const id of made) expect(seen).toContain(id);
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
  it.each(['/v1/athletes', '/v1/team/users', '/v1/team/invites', '/v1/team/audit', '/v1/catalog/exercises', '/v1/cohorts'])('cursor adulterado em %s', async (path) => {
    for (const c of bad) expect({ c, status: (await get(`${path}?cursor=${c}`)).status }).toEqual({ c, status: 400 });
  });
  it('cursor adulterado em /v1/wods (só treinador) e caractere nulo nos corpos de turma e WOD', async () => {
    const asCoach = (path: string) => api<any>(app, 'GET', path, { token: A.tokens.coach });
    for (const c of bad) expect({ c, status: (await asCoach(`/v1/wods?cursor=${c}`)).status }).toEqual({ c, status: 400 });
    const nul = 'a\u0000b';
    expect((await api<any>(app, 'POST', '/v1/cohorts', { token: A.tokens.coach, body: { name: nul, athleteIds: [] } })).status).toBe(400);
    expect((await api<any>(app, 'POST', '/v1/wods', { token: A.tokens.coach, body: { title: nul } })).status).toBe(400);
  });
  it('cursor de um aluno que não existe nesta equipe', async () => {
    expect((await get(`/v1/athletes?cursor=${cursor({ id: randomUUID() })}`)).status).toBe(400);
  });
  it('caractere nulo na busca do catálogo, no corpo e nos parâmetros', async () => {
    expect((await get('/v1/catalog/exercises?q=a%00b')).status).toBe(400);
    expect((await get('/v1/catalog/exercises?equipment=band%00')).status).toBe(400);
    const body = { namePt: 'a\u0000b', patternCode: 'squat', kind: 'strength', stressRegions: ['knee'], equipment: [] };
    expect((await api<any>(app, 'POST', '/v1/catalog/exercises', { token: A.tokens.admin, body })).status).toBe(400);
    expect((await api<any>(app, 'PUT', `/v1/catalog/exercises/${randomUUID()}/substitutes`, { token: A.tokens.admin, body: { substitutes: [{ missingEquipmentCode: 'a\u0000', substituteId: randomUUID() }] } })).status).toBe(400);
  });
  it('caractere nulo na busca', async () => expect((await get('/v1/athletes?q=a%00b')).status).toBe(400));
  it('caractere nulo no corpo, em qualquer profundidade, com e sem sessão', async () => {
    const nul = 'a\u0000b';
    expect((await api<any>(app, 'PATCH', '/v1/team', { token: A.tokens.admin, body: { name: nul } })).status).toBe(400);
    expect((await api<any>(app, 'POST', '/v1/auth/login', { body: { email: 'a@exemplo.test', password: 'senha-de-teste-10', client: 'web', deviceLabel: nul } })).status).toBe(400);
    expect((await api<any>(app, 'POST', '/v1/auth/login', { body: { email: `a\u0000@exemplo.test`, password: 'senha-de-teste-10', client: 'web' } })).status).toBe(400);
  });
});

describe('lista de semanas (rota 49)', () => {
  const asCoach = (qs: string) => api<any>(app, 'GET', `/v1/athletes/${A.athleteId}/weeks${qs}`, { token: A.tokens.coach });
  it('cursor adulterado, de semana que não existe ou de outra equipe: 400, nunca 500', async () => {
    for (const c of [cursor({ id: 'x' }), cursor(null), cursor([]), 'nao-e-cursor', cursor({ id: randomUUID() }), cursor({ id: B.ids.weekId })]) {
      expect({ c, status: (await asCoach(`?cursor=${c}`)).status }).toEqual({ c, status: 400 });
    }
  });
  it('caractere nulo, data inválida e limite fora da faixa: 400', async () => {
    for (const qs of ['?from=2026-01-01%00', '?to=2026-13-45', '?from=abc', '?limit=0', '?limit=1000', '?limit=a']) {
      expect({ qs, status: (await asCoach(qs)).status }).toEqual({ qs, status: 400 });
    }
  });
  it('id de aluno hostil no caminho: 400 ou 404, nunca 500', async () => {
    for (const id of ['x', '%00', "1'%20OR%20'1'='1", randomUUID()]) {
      const r = await api<any>(app, 'GET', `/v1/athletes/${id}/weeks`, { token: A.tokens.coach });
      expect([400, 404]).toContain(r.status);
    }
  });
});

describe('lista do álbum (rota 93, HIST-ET-026)', () => {
  it('cursor adulterado, de foto que não existe, de refeição ou de outra equipe: 400, nunca 500; caractere nulo e limite fora da faixa: 400', async () => {
    await admin.query(
      `INSERT INTO consents (tenant_id, athlete_id, kind, text_version, decision) VALUES ($1, $2, 'album', (SELECT max(version) FROM consent_texts WHERE kind = 'album'), 'granted')`,
      [A.tenantId, A.athleteId],
    );
    const asAthlete = (qs: string) => api<any>(app, 'GET', `/v1/athletes/me/album${qs}`, { token: A.tokens.athlete });
    expect((await asAthlete('')).status).toBe(200);
    for (const c of [cursor({ id: 'x' }), cursor(null), cursor([]), 'nao-e-cursor', cursor({ id: randomUUID() }), cursor({ id: A.ids.photoId }), cursor({ id: B.ids.photoId })]) {
      expect({ c, status: (await asAthlete(`?cursor=${c}`)).status }).toEqual({ c, status: 400 });
    }
    for (const qs of ['?limit=0', '?limit=101', '?limit=a%00b', `?cursor=${cursor({ id: randomUUID() })}%00`]) expect({ qs, status: (await asAthlete(qs)).status }).toEqual({ qs, status: 400 });
    expect((await api<any>(app, 'GET', `/v1/athletes/a%00b/album`, { token: A.tokens.coach })).status).toBe(400);
  });
});
