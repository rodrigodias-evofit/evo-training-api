/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Critério 11: GET e PATCH /v1/team (nome, cor e contraste).
import type { INestApplication } from '@nestjs/common';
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
type Err = { error: { code: string } };

beforeAll(async () => {
  td = await createTestDatabase('teamint');
  admin = await connect(td.adminUrl);
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl });
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

const patch = (body: unknown, token = A.tokens.admin) => api<any>(app, 'PATCH', '/v1/team', { token, body });
const row = async () => (await admin.query('SELECT name, name_key, accent_hex FROM teams WHERE id = $1', [A.tenantId])).rows[0];

describe('GET /v1/team', () => {
  it('devolve id, nome, cor e fuso', async () => {
    const r = await api<any>(app, 'GET', '/v1/team', { token: A.tokens.athlete });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ id: A.tenantId, name: A.name, accentHex: '#1A73E8', timezone: 'America/Sao_Paulo' });
  });
  it('accentHex é null quando a equipe não escolheu cor', async () => {
    await admin.query('UPDATE teams SET accent_hex = NULL WHERE id = $1', [B.tenantId]);
    expect((await api<any>(app, 'GET', '/v1/team', { token: B.tokens.coach })).body.accentHex).toBeNull();
  });
});

describe('PATCH /v1/team', () => {
  it('#000000 devolve 422 THEME_LOW_CONTRAST e não altera nada', async () => {
    const before = await row();
    const r = await patch({ accentHex: '#000000', name: 'Outro Nome' });
    expect([r.status, r.body.error.code]).toEqual([422, 'THEME_LOW_CONTRAST']);
    expect(await row()).toEqual(before);
    expect((await patch({ accentHex: '#1B5E20' })).status).toBe(422); // texto ok, fundo escuro não
  });

  it('#1f6feb grava #1F6FEB', async () => {
    const r = await patch({ accentHex: '#1f6feb' });
    expect(r.status).toBe(200);
    expect(r.body.accentHex).toBe('#1F6FEB');
    expect((await row()).accent_hex).toBe('#1F6FEB');
    const aud = await admin.query(`SELECT meta FROM audit_log WHERE action = 'team.update' AND tenant_id = $1 ORDER BY occurred_at, id`, [A.tenantId]);
    expect(aud.rows.at(-1).meta).toEqual({ fields: ['accentHex'] });
  });

  it('null volta ao neutro (cor limpa)', async () => {
    const r = await patch({ accentHex: null });
    expect(r.status).toBe(200);
    expect(r.body.accentHex).toBeNull();
    expect((await row()).accent_hex).toBeNull();
  });

  it('nome repetido (outra caixa, com acento) devolve 409 CONFLICT; o próprio nome em outra caixa vale', async () => {
    await admin.query(`UPDATE teams SET name = 'Equipé Exemplo B', name_key = 'equipe exemplo b' WHERE id = $1`, [B.tenantId]);
    const r = await patch({ name: 'EQUIPE EXEMPLO B' });
    expect([r.status, r.body.error.code]).toEqual([409, 'CONFLICT']);
    expect((await row()).name).toBe(A.name);
    const own = await patch({ name: 'EQUIPE EXEMPLO A' });
    expect(own.status).toBe(200);
    const after = await row();
    expect(after).toMatchObject({ name: 'EQUIPE EXEMPLO A', name_key: 'equipe exemplo a' });
    const aud = await admin.query(`SELECT meta FROM audit_log WHERE action = 'team.update' AND tenant_id = $1 ORDER BY occurred_at, id`, [A.tenantId]);
    expect(aud.rows.at(-1).meta).toEqual({ fields: ['name'] });
  });

  it('corpo vazio, cor mal escrita e nome fora de 1 a 80 caracteres dão 400', async () => {
    for (const b of [{}, { accentHex: '#12345' }, { accentHex: 'azul' }, { name: '' }, { name: 'x'.repeat(81) }, { name: '   ' }]) {
      expect([JSON.stringify(b), (await patch(b)).status]).toEqual([JSON.stringify(b), 400]);
    }
  });

  it('treinador e aluno recebem 403', async () => {
    for (const t of [A.tokens.coach, A.tokens.athlete]) expect((await patch({ name: 'Nome Novo' }, t)).status).toBe(403);
  });

  it('a alteração fica só na equipe do administrador', async () => {
    const b = (await admin.query('SELECT name, accent_hex FROM teams WHERE id = $1', [B.tenantId])).rows[0];
    expect(b.name).toBe('Equipé Exemplo B');
    const r = await api<Err>(app, 'PATCH', '/v1/team', { token: B.tokens.admin, body: { accentHex: '#FFC107' } });
    expect(r.status).toBe(200);
    expect((await row()).accent_hex).toBeNull();
  });
});
