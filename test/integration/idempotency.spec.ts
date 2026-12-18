/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Critério 10 (TP-14): Idempotency-Key em POST /v1/team/invites e no reenvio.
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Db } from '../../src/platform/db/index.js';
import { IdempotencyInterceptor } from '../../src/platform/idempotency/index.js';
import { sha256 } from '../../src/platform/crypto/hash.js';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';
import { createAdminWithSession } from '../support/users.js';
import { COACH_ROLES, mails, mailsTo, newMailDir } from '../support/team-flows.js';

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
let B: TeamSeed;
const mailDir = newMailDir();
type Err = { error: { code: string } };

beforeAll(async () => {
  td = await createTestDatabase('idem');
  admin = await connect(td.adminUrl);
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl, mailDir, poolMax: 20 });
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

const post = (token: string, body: unknown, key?: string) =>
  api<any>(app, 'POST', '/v1/team/invites', { token, body, headers: key === undefined ? {} : { 'idempotency-key': key } });
const body = (email: string) => ({ email, roles: COACH_ROLES });
const invitesOf = async (email: string) => (await admin.query('SELECT count(*)::int AS n FROM invites WHERE email = $1', [email])).rows[0].n as number;

describe('critério 10: idempotência', () => {
  it('20 chamadas simultâneas com a mesma chave e o mesmo corpo criam 1 convite e 1 .eml', async () => {
    const key = randomUUID();
    const email = 'idem1@exemplo.test';
    const rs = await Promise.all(Array.from({ length: 20 }, () => post(A.tokens.admin, body(email), key)));
    const created = rs.filter((r) => r.status === 201);
    expect(created.length).toBeGreaterThanOrEqual(1);
    for (const r of rs) {
      if (r.status === 201) expect(r.body).toEqual(created[0]!.body);
      else expect([r.status, r.body.error.code]).toEqual([409, 'IDEMPOTENCY_IN_PROGRESS']);
    }
    expect(await invitesOf(email)).toBe(1);
    expect(mailsTo(mailDir, email)).toHaveLength(1);
    // chamada posterior: o 201 guardado, sem novo convite nem novo e-mail
    const later = await post(A.tokens.admin, body(email), key);
    expect(later.status).toBe(201);
    expect(later.body).toEqual(created[0]!.body);
    expect(await invitesOf(email)).toBe(1);
    expect(mailsTo(mailDir, email)).toHaveLength(1);
    const row = (await admin.query(`SELECT state, response_status, response_body FROM idempotency_keys WHERE key = $1`, [key])).rows;
    expect(row).toHaveLength(1);
    expect(row[0]).toMatchObject({ state: 'done', response_status: 201 });
    expect(row[0].response_body).toEqual(created[0]!.body);
  });

  it('a mesma chave com corpo diferente devolve 422 IDEMPOTENCY_KEY_REUSED e não cria nada', async () => {
    const key = randomUUID();
    expect((await post(A.tokens.admin, body('idem2@exemplo.test'), key)).status).toBe(201);
    const r = await post(A.tokens.admin, body('idem3@exemplo.test'), key);
    expect([r.status, r.body.error.code]).toEqual([422, 'IDEMPOTENCY_KEY_REUSED']);
    expect(await invitesOf('idem3@exemplo.test')).toBe(0);
    // a ordem das chaves do JSON não muda o corpo
    const k2 = randomUUID();
    const first = await api<any>(app, 'POST', '/v1/team/invites', { token: A.tokens.admin, body: { roles: COACH_ROLES, email: 'idem4@exemplo.test' }, headers: { 'idempotency-key': k2 } });
    const second = await api<any>(app, 'POST', '/v1/team/invites', { token: A.tokens.admin, body: { email: 'idem4@exemplo.test', roles: { athlete: false, coach: true, admin: false } }, headers: { 'idempotency-key': k2 } });
    expect([first.status, second.status]).toEqual([201, 201]);
    expect(second.body).toEqual(first.body);
  });

  it('sem a chave, ou com chave que não é UUID, devolve 422 VALIDATION_FAILED', async () => {
    for (const key of [undefined, 'abc', '']) {
      const r = await post(A.tokens.admin, body('idem5@exemplo.test'), key);
      expect([r.status, r.body.error.code]).toEqual([422, 'VALIDATION_FAILED']);
    }
    expect(await invitesOf('idem5@exemplo.test')).toBe(0);
  });

  it('erro libera a chave: depois de corrigir o corpo, a mesma chave funciona', async () => {
    const key = randomUUID();
    const bad = await post(A.tokens.admin, { email: 'idem6@exemplo.test', roles: { admin: false, coach: false, athlete: false } }, key);
    expect([bad.status, bad.body.error.code]).toEqual([422, 'ROLE_INVALID']);
    expect((await admin.query('SELECT 1 FROM idempotency_keys WHERE key = $1', [key])).rowCount).toBe(0);
    expect((await post(A.tokens.admin, body('idem6@exemplo.test'), key)).status).toBe(201);
    const invalidBody = await post(A.tokens.admin, { email: 'x' }, randomUUID());
    expect(invalidBody.status).toBe(400);
  });

  it('a chave vale por usuário e por equipe', async () => {
    const key = randomUUID();
    const second = await createAdminWithSession(admin, A, 'adm-idem@exemplo.test');
    expect((await post(A.tokens.admin, body('idem7@exemplo.test'), key)).status).toBe(201);
    expect((await post(second.token, body('idem8@exemplo.test'), key)).status).toBe(201);
    expect((await post(B.tokens.admin, body('idem9@exemplo.test'), key)).status).toBe(201);
    expect(await invitesOf('idem8@exemplo.test')).toBe(1);
  });

  it('reenviar com a mesma chave devolve o mesmo convite e manda um e-mail só', async () => {
    const created = await post(A.tokens.admin, body('idem10@exemplo.test'), randomUUID());
    const key = randomUUID();
    const n = mails(mailDir).length;
    const rs = await Promise.all(
      Array.from({ length: 5 }, () => api<any>(app, 'POST', `/v1/team/invites/${created.body.id}/resend`, { token: A.tokens.admin, headers: { 'idempotency-key': key } })),
    );
    const ok = rs.filter((r) => r.status === 200);
    expect(ok.length).toBeGreaterThanOrEqual(1);
    for (const r of rs) if (r.status !== 200) expect(r.status).toBe(409);
    const again = await api<any>(app, 'POST', `/v1/team/invites/${created.body.id}/resend`, { token: A.tokens.admin, headers: { 'idempotency-key': key } });
    expect(again.status).toBe(200);
    expect(again.body).toEqual(ok[0]!.body);
    expect(mails(mailDir)).toHaveLength(n + 1);
    // outra rota com a mesma chave é outro pedido
    const other = await api<Err>(app, 'POST', `/v1/team/invites/${randomUUID()}/resend`, { token: A.tokens.admin, headers: { 'idempotency-key': key } });
    expect(other.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('chave retomada depois de 60 s: só a primeira execução que termina grava done; a outra devolve a mesma resposta', async () => {
    const db = app.get(Db);
    const interceptor = new IdempotencyInterceptor(db) as unknown as {
      run(key: string, userId: string, hash: Buffer, status: number, exec: () => Promise<unknown>): Promise<unknown>;
    };
    const key = randomUUID();
    const hash = sha256('POST /teste {}');
    let started!: () => void;
    const startedP = new Promise<void>((r) => { started = r; });
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    const asA = <T>(fn: () => Promise<T>) => db.asTenant(A.tenantId, fn);
    // Execução 1: lenta (o processo parece ter caído).
    const first = asA(() => interceptor.run(key, A.adminId, hash, 201, async () => { started(); await held; return { quem: 'primeira' }; }));
    await startedP;
    await admin.query(`UPDATE idempotency_keys SET created_at = now() - interval '61 seconds' WHERE key = $1`, [key]);
    // Execução 2: retoma a chave e termina antes.
    const second = await asA(() => interceptor.run(key, A.adminId, hash, 201, async () => ({ quem: 'segunda' })));
    expect(second).toEqual({ quem: 'segunda' });
    release();
    expect(await first).toEqual({ quem: 'segunda' }); // a primeira não sobrescreve: devolve a resposta guardada
    const row = (await admin.query('SELECT state, response_body FROM idempotency_keys WHERE key = $1', [key])).rows[0];
    expect(row).toEqual({ state: 'done', response_body: { quem: 'segunda' } });
  });

  it('o registro de idempotência não guarda token', async () => {
    const rows = JSON.stringify((await admin.query('SELECT * FROM idempotency_keys')).rows);
    for (const m of mails(mailDir)) {
      const token = /invite\/([^ ]+?)\. No aplicativo/.exec(m.body)?.[1];
      if (token) expect(rows).not.toContain(token.split('.')[1]);
    }
  });
});
