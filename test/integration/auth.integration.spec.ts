// Critérios 1 a 4, 4b e 15 da HIST-ET-004, mais: a contagem de falhas sobrevive ao erro, nenhuma conta de senha
// roda com transação aberta, e nenhum segredo vai para o log nem para a auditoria.
import argon2 from 'argon2';
import { Controller, Get, type INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { LoginService } from '../../src/modules/identity/app/login.service.js';
import { PasswordService } from '../../src/modules/identity/app/password.service.js';
import { AppError } from '../../src/platform/errors/index.js';
import { hmacEmail, sha256 } from '../../src/platform/crypto/index.js';
import { Roles } from '../../src/platform/http/index.js';
import { currentContext } from '../../src/platform/tenancy/index.js';
import { api, createTestApp, uniqueIp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { TEST_AUTH_HMAC_KEY } from '../support/env.js';
import { seedFull, TEST_PASSWORD, type TeamSeed } from '../support/seed-full.js';
import { createUser } from '../support/users.js';

@Controller('_teste')
class RolesProbeController {
  @Get('so-admin')
  @Roles('admin')
  soAdmin() {
    return { ok: true };
  }
}

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
const logged: string[] = [];
const realWriteSync = fs.writeSync;
const realWrite = fs.write;
const realStdoutWrite = process.stdout.write.bind(process.stdout);

beforeAll(async () => {
  td = await createTestDatabase('auth');
  admin = await connect(td.adminUrl);
  ({ teamA: A } = await seedFull(td.adminUrl));
  // captura o que o registro (pino) escreve na saída padrão
  vi.spyOn(fs, 'writeSync').mockImplementation(((fd: number, data: unknown, ...rest: unknown[]) => {
    if (fd === 1) logged.push(String(data));
    return (realWriteSync as (...a: unknown[]) => number)(fd, data, ...rest);
  }) as typeof fs.writeSync);
  vi.spyOn(fs, 'write').mockImplementation(((fd: number, data: unknown, ...rest: unknown[]) => {
    if (fd === 1) logged.push(String(data));
    return (realWrite as (...a: unknown[]) => void)(fd, data, ...rest);
  }) as typeof fs.write);
  vi.spyOn(process.stdout, 'write').mockImplementation(((data: unknown, ...rest: unknown[]) => {
    logged.push(String(data));
    return (realStdoutWrite as (...a: unknown[]) => boolean)(data, ...rest);
  }) as typeof process.stdout.write);
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl, controllers: [RolesProbeController], logLevel: 'info' });
});
afterAll(async () => {
  vi.restoreAllMocks();
  await app?.close();
  await admin?.end();
  await td?.drop();
});

const login = (email: string, password: string, ip = uniqueIp()) =>
  api<{ token?: string; error?: { code: string; message: string; details: unknown[]; retryAfterSec: number | null } }>(
    app, 'POST', '/v1/auth/login', { body: { email, password, client: 'web', deviceLabel: 'Aparelho Exemplo' }, ip });
const throttleRow = async (email: string) =>
  (await admin.query('SELECT failures, locked_until FROM login_throttle WHERE email_hmac = $1', [hmacEmail(email, TEST_AUTH_HMAC_KEY)])).rows[0];

describe('rotas existem e exigem token (contrato)', () => {
  it.each([
    ['POST', '/v1/auth/logout'], ['GET', '/v1/me'], ['POST', '/v1/me/password'], ['GET', '/v1/me/sessions'],
    ['DELETE', `/v1/me/sessions/${randomUUID()}`], ['DELETE', '/v1/me/sessions'], ['GET', '/v1/me/terms'],
    ['POST', '/v1/me/terms-acceptances'],
  ])('%s %s sem token devolve 401 AUTH_REQUIRED', async (method, path) => {
    const r = await api<{ error: { code: string } }>(app, method, path, { body: method === 'POST' ? {} : undefined });
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('AUTH_REQUIRED');
  });
});

describe('critério 1: login e token', () => {
  it('devolve 200, token <uuid>.<segredo> e grava só o hash do segredo', async () => {
    const r = await login(A.emails.coach, TEST_PASSWORD);
    expect(r.status).toBe(200);
    const token = r.body.token!;
    expect(token).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[A-Za-z0-9_-]{43}$/);
    expect(token.slice(0, 36)).toBe(A.tenantId);
    const secret = token.slice(37);
    const byHash = await admin.query('SELECT id, client, device_label FROM sessions WHERE token_hash = $1', [sha256(secret)]);
    expect(byHash.rowCount).toBe(1);
    expect(byHash.rows[0]).toMatchObject({ client: 'web', device_label: 'Aparelho Exemplo' });
    // o token nunca fica em claro em nenhuma tabela
    for (const t of ['sessions', 'audit_log', 'users', 'login_throttle']) {
      const all = await admin.query(`SELECT count(*)::int AS n FROM ${t} x WHERE x::text LIKE $1`, [`%${secret}%`]);
      expect(all.rows[0].n, t).toBe(0);
    }
    const noHash = await admin.query('SELECT 1 FROM sessions WHERE token_hash = $1 OR token_hash = $2', [sha256(token), Buffer.from(secret)]);
    expect(noHash.rowCount).toBe(0);
    const audit = await admin.query(`SELECT meta, actor_kind, actor_roles FROM audit_log WHERE action = 'auth.login' AND actor_user_id = $1`, [A.coachId]);
    expect(Object.keys(audit.rows[0].meta).sort()).toEqual(['client', 'sessionId']);
    expect(audit.rows[0]).toMatchObject({ actor_kind: 'user', actor_roles: 'coach' });
    // o token abre o GET /v1/me
    const me = await api<{ user: { email: string }; team: { name: string } }>(app, 'GET', '/v1/me', { token });
    expect(me.status).toBe(200);
    expect(me.body.team.name).toBe(A.name);
  });
});

describe('critério 2: mesma resposta e mesmo custo de Argon2', () => {
  const strip = (h: Headers) => [...h.entries()].filter(([k]) => !['x-request-id', 'date', 'etag', 'content-length'].includes(k)).sort();
  it('senha errada e e-mail inexistente: status, corpo e cabeçalhos iguais', async () => {
    const wrong = await login(A.emails.athlete, 'senha-errada-qualquer');
    const ghost = await login('fantasma@exemplo.test', 'senha-errada-qualquer');
    expect(wrong.status).toBe(401);
    expect(ghost.status).toBe(wrong.status);
    const e = (x: typeof wrong) => ({ ...x.body.error!, requestId: undefined });
    expect(e(ghost)).toEqual(e(wrong));
    expect(wrong.body.error!.code).toBe('AUTH_INVALID_CREDENTIALS');
    expect(wrong.body.error!.message).toBe('E-mail ou senha incorretos.');
    expect(strip(ghost.headers)).toEqual(strip(wrong.headers));
  });

  it('cada pedido paga exatamente uma conta Argon2, exista o e-mail ou não', async () => {
    const spy = vi.spyOn(argon2, 'verify');
    await login(A.emails.athlete, 'senha-errada-qualquer');
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockClear();
    await login('outro-fantasma@exemplo.test', 'senha-errada-qualquer');
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockClear();
    const dis = await createUser(admin, A, 'inativo-custo@exemplo.test', 'disabled');
    expect(dis).toBeTruthy();
    await login('inativo-custo@exemplo.test', TEST_PASSWORD);
    expect(spy).toHaveBeenCalledTimes(1); // usuário desativado também paga a conta
    spy.mockRestore();
  });

  it('o tempo do e-mail inexistente fica a no máximo 3 vezes o do existente', async () => {
    const time = async (email: string) => {
      const t0 = performance.now();
      await login(email, 'senha-errada-qualquer');
      return performance.now() - t0;
    };
    const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
    const real: number[] = [];
    const ghost: number[] = [];
    for (let i = 0; i < 5; i++) {
      real.push(await time(A.emails.admin));
      ghost.push(await time(`fantasma-${i}@exemplo.test`));
    }
    expect(med(ghost)).toBeLessThanOrEqual(3 * med(real));
  });
});

describe('critério 3: bloqueio por e-mail', () => {
  it('5 falhas travam por 15 minutos, mesmo com senha certa, com Retry-After', async () => {
    const email = 'trava-existente@exemplo.test';
    await createUser(admin, A, email);
    for (let i = 1; i <= 4; i++) {
      const r = await login(email, 'errada-errada-errada');
      expect(r.status).toBe(401);
      expect(r.headers.get('retry-after')).toBeNull();
      expect(r.body.error!.retryAfterSec).toBeNull();
    }
    const fifth = await login(email, 'errada-errada-errada');
    expect(Number(fifth.headers.get('retry-after'))).toBeGreaterThanOrEqual(890);
    const sixth = await login(email, TEST_PASSWORD); // senha certa durante o bloqueio
    expect(sixth.status).toBe(401);
    const ra = Number(sixth.headers.get('retry-after'));
    expect(ra).toBeGreaterThanOrEqual(890);
    expect(ra).toBeLessThanOrEqual(900);
    expect(sixth.body.error!.retryAfterSec).toBe(ra);
    expect(sixth.body.error!.code).toBe('AUTH_INVALID_CREDENTIALS');
    expect(sixth.body.token).toBeUndefined();
  });

  it('e-mail inexistente trava do mesmo jeito', async () => {
    const email = 'trava-fantasma@exemplo.test';
    for (let i = 0; i < 5; i++) await login(email, 'errada-errada-errada');
    const sixth = await login(email, 'errada-errada-errada');
    const ra = Number(sixth.headers.get('retry-after'));
    expect(ra).toBeGreaterThanOrEqual(890);
    expect(ra).toBeLessThanOrEqual(900);
    expect(sixth.body.error!.retryAfterSec).toBe(ra);
  });

  it('login certo antes da 5ª falha zera o contador', async () => {
    const email = 'zera@exemplo.test';
    await createUser(admin, A, email);
    for (let i = 0; i < 4; i++) await login(email, 'errada-errada-errada');
    expect((await throttleRow(email)).failures).toBe(4);
    expect((await login(email, TEST_PASSWORD)).status).toBe(200);
    expect((await throttleRow(email)).failures).toBe(0);
    for (let i = 0; i < 4; i++) await login(email, 'errada-errada-errada');
    expect((await login(email, TEST_PASSWORD)).status).toBe(200); // 4 falhas de novo, sem travar
  });

  it('a contagem de falhas sobrevive ao erro, com tentativas concorrentes no mesmo e-mail', async () => {
    const email = 'concorrente@exemplo.test';
    await createUser(admin, A, email);
    const results = await Promise.all(Array.from({ length: 5 }, () => login(email, 'errada-errada-errada')));
    expect(results.every((r) => r.status === 401)).toBe(true);
    const row = await throttleRow(email);
    expect(row.failures).toBe(5); // nenhuma contagem se perdeu
    expect(row.locked_until).not.toBeNull();
    expect((await login(email, TEST_PASSWORD)).status).toBe(401);
  });
});

describe('critério 4: usuário desativado ou em apagamento', () => {
  it.each(['disabled', 'erasing'])('status %s não entra e responde como credencial inválida', async (status) => {
    const email = `status-${status}@exemplo.test`;
    await createUser(admin, A, email, status);
    const r = await login(email, TEST_PASSWORD);
    expect(r.status).toBe(401);
    expect(r.body.error!.code).toBe('AUTH_INVALID_CREDENTIALS');
  });

  it('sessão aberta de usuário que passa a erasing devolve AUTH_REQUIRED na requisição seguinte', async () => {
    const email = 'vira-erasing@exemplo.test';
    await createUser(admin, A, email);
    const token = (await login(email, TEST_PASSWORD)).body.token!;
    expect((await api(app, 'GET', '/v1/me', { token })).status).toBe(200);
    await admin.query(`UPDATE users SET status = 'erasing' WHERE email = $1`, [email]);
    const r = await api<{ error: { code: string } }>(app, 'GET', '/v1/me', { token });
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('AUTH_REQUIRED');
  });
});

describe('critério 4b: limite por IP', () => {
  const svc = () => app.get(LoginService);
  const fail = (ip: string, i: number) =>
    svc().login({ email: `ip-${randomUUID()}-${i}@exemplo.test`, password: 'errada-errada-errada', client: 'web' }, ip, 'teste').catch((e: unknown) => e);

  it('49 falhas do mesmo IP não travam; 50 travam (a 51ª, mesmo certa, é recusada com Retry-After); outro IP não é afetado', async () => {
    const ip49 = '172.20.1.9';
    for (let i = 0; i < 49; i++) await fail(ip49, i);
    await expect(svc().login({ email: A.emails.athlete, password: TEST_PASSWORD, client: 'web' }, ip49, 'teste')).resolves.toMatchObject({ token: expect.any(String) });

    const ip50 = '172.21.1.9';
    for (let i = 0; i < 50; i++) await fail(ip50, i);
    const blocked = await svc().login({ email: A.emails.athlete, password: TEST_PASSWORD, client: 'web' }, ip50, 'teste').catch((e: unknown) => e);
    expect(blocked).toBeInstanceOf(AppError);
    expect((blocked as AppError).status).toBe(401);
    expect((blocked as AppError).retryAfterSec).toBeGreaterThanOrEqual(890);

    await expect(svc().login({ email: A.emails.athlete, password: TEST_PASSWORD, client: 'web' }, '172.22.1.9', 'teste')).resolves.toMatchObject({ token: expect.any(String) });
  }, 120_000);
});

describe('critério 15: papéis', () => {
  it('@Roles("admin") chamada por aluno devolve 403 e grava authz.denied', async () => {
    const r = await api<{ error: { code: string } }>(app, 'GET', '/_teste/so-admin', { token: A.tokens.athlete });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('FORBIDDEN');
    const a = await admin.query(`SELECT meta, actor_user_id, tenant_id FROM audit_log WHERE action = 'authz.denied' AND actor_user_id = $1`, [A.athleteId]);
    expect(a.rowCount).toBe(1);
    expect(a.rows[0].meta).toMatchObject({ rule: 'roles', method: 'GET', route: '/_teste/so-admin' });
    expect(a.rows[0].tenant_id).toBe(A.tenantId);
    expect((await api(app, 'GET', '/_teste/so-admin', { token: A.tokens.admin })).status).toBe(200);
  });
});

describe('conta de senha nunca roda com transação aberta', () => {
  it('login e troca de senha chamam verify e hash com inTx falso', async () => {
    const seen: Array<boolean | undefined> = [];
    const v = vi.spyOn(PasswordService.prototype, 'verify').mockImplementation(async function (this: PasswordService, ...args) {
      seen.push(currentContext()?.inTx);
      return argon2.verify(args[0], args[1]).catch(() => false);
    });
    const h = vi.spyOn(PasswordService.prototype, 'hash').mockImplementation(async (plain) => {
      seen.push(currentContext()?.inTx);
      return argon2.hash(plain);
    });
    const email = 'sem-tx@exemplo.test';
    await createUser(admin, A, email);
    const token = (await login(email, TEST_PASSWORD)).body.token!;
    await login(email, 'errada-errada-errada');
    await login('nao-existe-sem-tx@exemplo.test', 'errada-errada-errada');
    const pw = await api(app, 'POST', '/v1/me/password', { token, body: { currentPassword: TEST_PASSWORD, newPassword: 'outra-senha-de-teste' } });
    expect(pw.status).toBe(204);
    v.mockRestore();
    h.mockRestore();
    expect(seen.length).toBeGreaterThanOrEqual(5);
    expect(seen.every((x) => x === false)).toBe(true);
  });
});

describe('nenhum segredo, token, senha, e-mail ou IP vai para o log ou a auditoria', () => {
  it('registro de saída e audit_log limpos depois de login, falha, bloqueio e logout', async () => {
    const email = 'sigilo.exemplo@exemplo.test';
    const password = 'senha-secreta-sigilo-xyz';
    const ip = '203.0.113.77';
    await createUser(admin, A, email);
    await admin.query('UPDATE users SET password_hash = $1 WHERE email = $2', [await argon2.hash(password, { type: argon2.argon2id }), email]);
    logged.length = 0;
    await login(email, 'errada-sigilo-xyz', ip);
    const ok = await login(email, password, ip);
    const token = ok.body.token!;
    await api(app, 'POST', '/v1/auth/logout', { token, ip });
    await api(app, 'GET', '/v1/me', { token, ip }); // 401 revogada
    for (let i = 0; i < 5; i++) await login('sigilo.fantasma@exemplo.test', 'errada-sigilo-xyz', ip);
    await new Promise((r) => setTimeout(r, 200));
    const out = logged.join('\n');
    expect(out.length).toBeGreaterThan(0); // o registro estava ligado e capturado
    for (const secret of [email, 'sigilo.fantasma', password, 'errada-sigilo-xyz', token, token.slice(37), '203.0.113', '203.0.113.77']) {
      expect(out, `log contém ${secret.slice(0, 6)}...`).not.toContain(secret);
    }
    const audit = (await admin.query(`SELECT a::text AS t FROM audit_log a`)).rows.map((r) => r.t as string).join('\n');
    expect(audit.length).toBeGreaterThan(0);
    for (const secret of [email, 'sigilo.fantasma', password, 'errada-sigilo-xyz', token.slice(37), '203.0.113']) {
      expect(audit, `auditoria contém ${secret.slice(0, 6)}...`).not.toContain(secret);
    }
    // chaves de bloqueio guardam só HMAC: nem o e-mail nem o IP aparecem em login_throttle
    const thr = (await admin.query(`SELECT encode(email_hmac, 'escape') AS k FROM login_throttle`)).rows.map((r) => r.k as string).join('\n');
    expect(thr).not.toContain('203.0.113');
    expect(thr).not.toContain(email);
  });
});
