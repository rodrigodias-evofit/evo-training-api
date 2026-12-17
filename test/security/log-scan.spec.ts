/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// O log da aplicação não vaza dado pessoal: nem e-mail, senha, nome, texto livre, token (de sessão, convite ou redefinição) nem mensagem de erro.
import { Controller, Get, type INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOG_STREAM } from '../../src/platform/logging/index.js';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, TEST_PASSWORD, type TeamSeed } from '../support/seed-full.js';
import { acceptBody, ATHLETE_ROLES, brasiliaDate, createInvite, inviteTokenOf, mailsTo, newMailDir, resetTokenOf } from '../support/team-flows.js';

const S_EMAIL = 'SENTINELA-EMAIL-7421@exemplo.test';
const S_PASS = 'SENTINELA-SENHA-9ZqX!42';
const S_NAME = 'SENTINELA-NOME-Aluno Exemplo Sentinela';
const S_OBS = 'SENTINELA-OBS-texto livre de treino';

@Controller('_teste')
class ExplodeController {
  @Get('explode')
  explode(): never {
    throw new Error(`falha com ${S_EMAIL} e ${S_PASS}`);
  }
}

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
const lines: string[] = [];
const mailDir = newMailDir();
const secrets: string[] = []; // todo token emitido e seu segredo
const capture = { write: (chunk: string) => void lines.push(...String(chunk).split('\n').filter((l) => l.trim() !== '')) };

beforeAll(async () => {
  td = await createTestDatabase('logscan');
  admin = await connect(td.adminUrl);
  ({ teamA: A } = await seedFull(td.adminUrl));
  app = await createTestApp({
    appUrl: td.appUrl, opsUrl: td.opsUrl, mailDir, controllers: [ExplodeController], logLevel: 'info', overrides: [[LOG_STREAM, capture]],
  });
  lines.length = 0; // fora a subida da aplicação: aqui só entram as chamadas
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

const remember = (token: string) => secrets.push(token, token.split('.')[1]!);

describe('varredura do registro depois de uma bateria de chamadas', () => {
  let fiveHundred: any;

  beforeAll(async () => {
    const post = (path: string, body: unknown, token?: string) => api<any>(app, 'POST', path, { body, token });
    // login errado (e-mail e senha sentinela) e certo
    await post('/v1/auth/login', { email: S_EMAIL, password: S_PASS, client: 'web', deviceLabel: S_OBS });
    await post('/v1/auth/login', { email: A.emails.coach, password: 'SENTINELA-SENHA-errada!1', client: 'web' });
    const ok = await post('/v1/auth/login', { email: A.emails.coach, password: TEST_PASSWORD, client: 'web', deviceLabel: S_OBS });
    remember(ok.body.token);
    // pedido com o token real no cabeçalho
    remember(A.tokens.admin);
    await api(app, 'GET', '/v1/me', { token: A.tokens.admin });
    await api(app, 'PATCH', '/v1/team', { token: A.tokens.admin, body: { name: S_NAME } });
    await api(app, 'GET', `/v1/athletes?q=${encodeURIComponent(S_NAME)}`, { token: A.tokens.admin });
    // convite com e-mail sentinela: inspeção e aceite com nome e senha sentinela
    const inv = await createInvite(app, A.tokens.admin, { email: S_EMAIL, roles: ATHLETE_ROLES, coachId: A.coachId });
    expect(inv.status, inv.text).toBe(201);
    const inviteToken = inviteTokenOf(mailsTo(mailDir, S_EMAIL.toLowerCase()).at(-1)!);
    remember(inviteToken);
    await post('/v1/auth/invites/inspect', { token: inviteToken });
    const acc = await post('/v1/auth/invites/accept', acceptBody(inviteToken, { name: S_NAME, password: S_PASS, deviceLabel: S_OBS, birthDate: await brasiliaDate(admin, '-30 years') }));
    expect(acc.status, acc.text).toBe(201);
    if (acc.body.token) remember(acc.body.token);
    // redefinição de senha
    await post('/v1/auth/password-reset/request', { email: A.emails.athlete });
    const resetToken = resetTokenOf(mailsTo(mailDir, A.emails.athlete).at(-1)!);
    remember(resetToken);
    const conf = await post('/v1/auth/password-reset/confirm', { token: resetToken, newPassword: S_PASS });
    expect(conf.status, conf.text).toBe(204);
    // erro 500 provocado: o corpo e o registro não podem trazer a mensagem
    fiveHundred = await api<any>(app, 'GET', '/_teste/explode', { token: A.tokens.admin });
  });

  it('a bateria gerou registro de verdade, inclusive do erro 500', () => {
    expect(lines.length).toBeGreaterThan(10);
    expect(fiveHundred.status).toBe(500);
    expect(lines.some((l) => l.includes('"status":500'))).toBe(true);
  });

  it('nenhuma linha contém sentinela, a senha de teste nem texto do pedido', () => {
    for (const l of lines) {
      expect(l.toLowerCase()).not.toContain('sentinela');
      expect(l).not.toContain(TEST_PASSWORD);
      expect(l).not.toContain('falha com');
    }
  });

  it('nenhuma linha contém token inteiro nem seu segredo (sessão, convite, redefinição)', () => {
    expect(secrets.length).toBeGreaterThanOrEqual(8);
    for (const l of lines) for (const s of secrets) expect(l.includes(s), `token em ${l.slice(0, 80)}`).toBe(false);
  });

  it('nenhuma linha contém e-mail (só o domínio fixo do remetente é permitido)', () => {
    const email = /[^\s"@]+@[^\s"@]+\.[a-z]{2,}/gi;
    for (const l of lines) {
      const hits = (l.match(email) ?? []).filter((h) => !h.endsWith('@evo-training.invalid'));
      expect(hits, l).toEqual([]);
    }
  });

  it('toda linha é JSON com requestId, e só traz campos da lista fechada', () => {
    const allowed = new Set(['time', 'level', 'msg', 'requestId', 'method', 'route', 'status', 'durationMs', 'tenantId', 'userId', 'errorCode']);
    for (const l of lines) {
      const o = JSON.parse(l);
      expect(typeof o.requestId, l).toBe('string');
      expect(o.requestId.length, l).toBeGreaterThan(0);
      expect(Object.keys(o).filter((k) => !allowed.has(k)), l).toEqual([]);
    }
  });

  it('o erro 500 responde só INTERNAL, o requestId e a mensagem fixa', () => {
    expect(Object.keys(fiveHundred.body.error).sort()).toEqual(['code', 'details', 'message', 'requestId', 'retryAfterSec']);
    expect(fiveHundred.body.error.code).toBe('INTERNAL');
    expect(fiveHundred.text).not.toContain('SENTINELA');
    expect(fiveHundred.text).not.toContain('falha com');
  });
});
