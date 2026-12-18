// L-81 e L-82: IP real do cliente atrás da web, limites por rota/token/IP e recomeço da contagem de falhas.
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PasswordService } from '../../src/modules/identity/app/password.service.js';
import { hmacEmail } from '../../src/platform/crypto/index.js';
import { GateService } from '../../src/platform/db/index.js';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { TEST_AUTH_HMAC_KEY, TEST_WEB_SHARED_SECRET } from '../support/env.js';
import { seedFull, TEST_PASSWORD, type TeamSeed } from '../support/seed-full.js';
import { createUser } from '../support/users.js';

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;

beforeAll(async () => {
  td = await createTestDatabase('rate');
  admin = await connect(td.adminUrl);
  ({ teamA: A } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl });
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

const bad = (n: number) => ({ email: `rate-${n}-${Math.random().toString(36).slice(2)}@exemplo.test`, password: 'errada-errada-errada', client: 'web' });
const ipFailures = async (ipTrunc: string) =>
  (await admin.query('SELECT failures FROM login_throttle WHERE email_hmac = $1', [hmacEmail(`ip:${ipTrunc}`, TEST_AUTH_HMAC_KEY)])).rows[0]?.failures as number | undefined;

describe('limitador (L-82)', () => {
  it('31 logins no mesmo minuto do mesmo IP: o 31º recebe 429', async () => {
    const ip = '192.0.2.10';
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) statuses.push((await api(app, 'POST', '/v1/auth/login', { ip, body: bad(i) })).status);
    expect(statuses.slice(0, 30).every((s) => s === 401)).toBe(true);
    expect(statuses[30]).toBe(429);
  });

  it('dois tokens no mesmo IP não dividem o limite de 120: o 121º do primeiro dá 429 e o segundo segue', async () => {
    const ip = '192.0.2.20';
    const [t1, t2] = [A.tokens.coach, A.tokens.admin];
    let last = 0;
    for (let i = 0; i < 120; i++) last = (await api(app, 'GET', '/v1/me', { token: t1, ip })).status;
    expect(last).toBe(200);
    const r121 = await api<{ error: { code: string } }>(app, 'GET', '/v1/me', { token: t1, ip });
    expect(r121.status).toBe(429);
    expect(r121.body.error.code).toBe('RATE_LIMITED');
    expect((await api(app, 'GET', '/v1/me', { token: t2, ip })).status).toBe(200);
  }, 60_000);

  it('pedidos com token não gastam o limite sem token do mesmo IP (L-127)', async () => {
    const ip = '192.0.2.30';
    // O teste anterior gastou os 120 do token do treinador neste minuto; aqui entram o do aluno e o do admin.
    const [t1, t2] = [A.tokens.athlete, A.tokens.admin];
    for (let i = 0; i < 100; i++) expect((await api(app, 'GET', '/v1/me', { token: t1, ip })).status).toBe(200);
    for (let i = 0; i < 30; i++) expect((await api(app, 'GET', '/v1/me', { token: t2, ip })).status).toBe(200);
    // 130 pedidos com token no minuto. O link de foto (sem token) ainda passa pelo limitador e cai na guarda da assinatura.
    const link = '/v1/photos/00000000-0000-4000-8000-000000000000/content?exp=4102444800&u=x.y&sig=' + '0'.repeat(64);
    expect((await api(app, 'GET', link, { ip })).status).not.toBe(429);
    // O limite sem token continua valendo: 120 por minuto por IP.
    const anon: number[] = [];
    for (let i = 0; i < 121; i++) anon.push((await api(app, 'GET', link, { ip: '192.0.2.31' })).status);
    expect(anon.slice(0, 120).includes(429)).toBe(false);
    expect(anon[120]).toBe(429);
  }, 60_000);

  it('token inventado não sobe o limite por IP: conta no limite sem token (120) e gasta a mesma contagem', async () => {
    const ip = '192.0.2.40';
    // `Bearer x` e um token no formato certo que não existe: os dois respondem 401 e contam como pedido sem token.
    const fake = `${A.tenantId}.${'x'.repeat(43)}`;
    const statuses: number[] = [];
    for (let i = 0; i < 121; i++) {
      const headers = { authorization: i % 2 ? 'Bearer x' : `Bearer ${fake}` };
      statuses.push((await api(app, 'GET', '/v1/me', { ip, headers })).status);
    }
    expect(statuses.slice(0, 120).every((s) => s === 401)).toBe(true);
    expect(statuses[120]).toBe(429);
    // O link de foto (sem token) do mesmo IP também está esgotado: a contagem é a mesma.
    const link = '/v1/photos/00000000-0000-4000-8000-000000000000/content?exp=4102444800&u=x.y&sig=' + '0'.repeat(64);
    expect((await api(app, 'GET', link, { ip })).status).toBe(429);
    // Token válido no mesmo IP segue no limite com token (L-127).
    expect((await api(app, 'GET', '/v1/me', { token: A.tokens.admin, ip })).status).toBe(200);
  }, 60_000);

  it('a chave do limite por token é o hash, nunca o token', async () => {
    // O armazenamento do limitador é em memória: o token não pode aparecer como chave. Confere pela função de rastreio.
    const { buildThrottlers } = await import('../../src/platform/http/http.module.js');
    const { SessionLookup } = await import('../../src/platform/http/session-lookup.js');
    const t = buildThrottlers(app.get(SessionLookup)).find((x) => x.name === 'token')!;
    const ctx = { switchToHttp: () => ({ getRequest: () => ({ headers: { authorization: `Bearer ${A.tokens.coach}` } }) }) };
    const tracker = await t.getTracker!({}, ctx as never);
    expect(tracker).toMatch(/^[0-9a-f]{64}$/);
    expect(tracker).not.toContain(A.tokens.coach.slice(37));
  });
});

describe('IP real atrás do servidor da web (L-81)', () => {
  const web = (clientIpHeader: string, key?: string) => ({
    'x-evo-client-ip': clientIpHeader,
    ...(key ? { 'x-evo-web-key': key } : {}),
  });

  it('com a chave certa, dois clientes da web têm contagens separadas', async () => {
    const server = '192.0.6.30'; // o IP do servidor da web, igual nos dois
    for (let i = 0; i < 2; i++) {
      await api(app, 'POST', '/v1/auth/login', { ip: server, body: bad(i), headers: web('198.18.1.5', TEST_WEB_SHARED_SECRET) });
      await api(app, 'POST', '/v1/auth/login', { ip: server, body: bad(i), headers: web('198.18.2.5', TEST_WEB_SHARED_SECRET) });
    }
    expect(await ipFailures('198.18.1.0')).toBe(2);
    expect(await ipFailures('198.18.2.0')).toBe(2);
    expect(await ipFailures('192.0.6.0')).toBeUndefined(); // nada caiu no IP do servidor
  });

  it('sem a chave, ou com chave errada, o cabeçalho é ignorado: tudo cai no IP do servidor', async () => {
    const server = '192.0.3.40';
    await api(app, 'POST', '/v1/auth/login', { ip: server, body: bad(1), headers: web('198.18.3.5') });
    await api(app, 'POST', '/v1/auth/login', { ip: server, body: bad(2), headers: web('198.18.4.5', 'chave-errada-chave-errada-chave-errada') });
    expect(await ipFailures('198.18.3.0')).toBeUndefined();
    expect(await ipFailures('198.18.4.0')).toBeUndefined();
    expect(await ipFailures('192.0.3.0')).toBe(2);
  });

  it('valor que não é IP é ignorado mesmo com a chave certa', async () => {
    const server = '192.0.4.50';
    await api(app, 'POST', '/v1/auth/login', { ip: server, body: bad(1), headers: web('não-é-ip', TEST_WEB_SHARED_SECRET) });
    expect(await ipFailures('192.0.4.0')).toBe(1);
  });

  it('o limitador também usa o IP real: com a chave certa, um cliente esgota o dele e o outro segue', async () => {
    const server = '192.0.5.60';
    for (let i = 0; i < 30; i++) await api(app, 'POST', '/v1/auth/login', { ip: server, body: bad(i), headers: web('198.19.1.5', TEST_WEB_SHARED_SECRET) });
    const x = await api(app, 'POST', '/v1/auth/login', { ip: server, body: bad(99), headers: web('198.19.1.5', TEST_WEB_SHARED_SECRET) });
    const y = await api(app, 'POST', '/v1/auth/login', { ip: server, body: bad(98), headers: web('198.19.2.5', TEST_WEB_SHARED_SECRET) });
    expect(x.status).toBe(429);
    expect(y.status).toBe(401);
  });
});

describe('contagem de falhas recomeça (L-82)', () => {
  it('49 falhas com mais de 15 minutos mais 1 nova não travam o IP', async () => {
    const key = hmacEmail('ip:198.51.100.0', TEST_AUTH_HMAC_KEY);
    await admin.query(`INSERT INTO login_throttle (email_hmac, failures, locked_until, updated_at) VALUES ($1, 49, NULL, now() - interval '20 minutes')`, [key]);
    const r = await app.get(GateService).throttleFail(key, 50);
    expect(r).toEqual({ failures: 1, lockedSec: 0 });
  });
  it('49 falhas recentes mais 1 nova travam (a regra continua valendo)', async () => {
    const key = hmacEmail('ip:198.51.101.0', TEST_AUTH_HMAC_KEY);
    await admin.query(`INSERT INTO login_throttle (email_hmac, failures, locked_until, updated_at) VALUES ($1, 49, NULL, now() - interval '5 minutes')`, [key]);
    const r = await app.get(GateService).throttleFail(key, 50);
    expect(r.failures).toBe(50);
    expect(r.lockedSec).toBeGreaterThan(890);
  });
});

describe('brechas achadas na revisão da HIST-ET-004 (L-84)', () => {
  it('maiúsculas no caminho não escapam do limite de login', async () => {
    const ip = '192.0.7.10';
    const paths = ['/v1/auth/login', '/V1/AUTH/login', '/v1/Auth/Login/'];
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) statuses.push((await api(app, 'POST', paths[i % 3]!, { ip, body: bad(i) })).status);
    expect(statuses.slice(0, 30).every((s) => s === 401)).toBe(true);
    expect(statuses[30]).toBe(429);
  });

  it('trocar de endereço dentro da mesma rede IPv6 (/64) não escapa; outra rede segue', async () => {
    const from = (ip: string) => api(app, 'POST', '/v1/auth/login', { ip: '192.0.7.20', body: bad(1), headers: { 'x-evo-client-ip': ip, 'x-evo-web-key': TEST_WEB_SHARED_SECRET } });
    for (let i = 0; i < 30; i++) await from(`2001:db8:1:2::${i + 1}`);
    expect((await from('2001:0DB8:1:2:ffff::99')).status).toBe(429);
    expect((await from('2001:db8:1:3::1')).status).toBe(401);
  });

  it('senha certa numa rajada é recusada se o e-mail travou enquanto a conta de senha rodava', async () => {
    const email = 'rajada@exemplo.test';
    await createUser(admin, A, email);
    const real = PasswordService.prototype.verify;
    const spy = vi.spyOn(PasswordService.prototype, 'verify').mockImplementation(async function (this: PasswordService, h, p) {
      for (let i = 0; i < 5; i++) await app.get(GateService).throttleFail(hmacEmail(email, TEST_AUTH_HMAC_KEY), 5);
      return real.call(this, h, p);
    });
    try {
      const r = await api<{ error: { code: string; retryAfterSec: number } }>(app, 'POST', '/v1/auth/login', { ip: '192.0.7.30', body: { email, password: TEST_PASSWORD, client: 'web' } });
      expect(r.status).toBe(401);
      expect(r.body.error.retryAfterSec).toBeGreaterThan(890);
    } finally {
      spy.mockRestore();
    }
    expect((await admin.query('SELECT count(*)::int AS n FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.email = $1', [email])).rows[0].n).toBe(0);
  });

  it('troca de senha: 5 erros da senha atual travam a troca por 15 minutos, sem travar outro usuário nem o login', async () => {
    const [e1, e2] = ['troca-trava@exemplo.test', 'troca-livre@exemplo.test'];
    await createUser(admin, A, e1);
    await createUser(admin, A, e2);
    const login = (email: string) => api<{ token: string }>(app, 'POST', '/v1/auth/login', { ip: '192.0.7.40', body: { email, password: TEST_PASSWORD, client: 'web' } });
    const change = (token: string, currentPassword: string) =>
      api<{ error: { code: string; retryAfterSec: number | null } }>(app, 'POST', '/v1/me/password', { token, body: { currentPassword, newPassword: 'nova-senha-valida' } });
    const t1 = (await login(e1)).body.token;
    const t2 = (await login(e2)).body.token;
    for (let i = 0; i < 5; i++) expect((await change(t1, 'errada-errada')).status).toBe(422);
    const locked = await change(t1, TEST_PASSWORD); // a certa também é recusada
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('RATE_LIMITED');
    expect(locked.body.error.retryAfterSec).toBeGreaterThan(890);
    expect((await login(e1)).status).toBe(200);
    expect((await change(t2, TEST_PASSWORD)).status).toBe(204);
  });
});
