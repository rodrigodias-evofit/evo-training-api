import { randomUUID } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { newToken } from '../crypto/token.js';
import { AuthGuard, type AuthzDeniedRecorder } from './auth.guard.js';
import { ROLES_KEY } from './decorators.js';
import { DeniedWindow } from './denied-window.js';
import type { SessionLookup, SessionRow } from './session-lookup.js';

const tenantId = randomUUID();
const athlete = (userId: string): SessionRow => ({ session_id: randomUUID(), tenant_id: tenantId, user_id: userId, client: 'web', revoked_at: null, is_admin: false, is_coach: false, is_athlete: true });

function setup(record: AuthzDeniedRecorder['recordDenied'] = async () => undefined) {
  const users = new Map<string, SessionRow>();
  const reflector = { getAllAndOverride: (key: string) => (key === ROLES_KEY ? ['admin'] : undefined) } as unknown as Reflector;
  const sessions = { find: async (req: { headers: { authorization: string } }) => users.get(req.headers.authorization) } as unknown as SessionLookup;
  const recordDenied = vi.fn(record);
  const guard = new AuthGuard(reflector, sessions, { recordDenied });
  const tokenFor = (userId: string) => {
    const h = `Bearer ${newToken(tenantId).token}`;
    users.set(h, athlete(userId));
    return h;
  };
  const call = (auth: string, path = '/so-admin', method = 'GET') => {
    const req = { method, baseUrl: '/v1', route: { path }, headers: { authorization: auth } };
    const ctx = { getHandler: () => undefined, getClass: () => undefined, switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
    return guard.canActivate(ctx);
  };
  return { call, tokenFor, recordDenied };
}

describe('AuthGuard: authz.denied agrupado por janela', () => {
  it('200 recusas seguidas do mesmo ator, rota e regra gravam uma linha só; todas respondem 403', async () => {
    const { call, tokenFor, recordDenied } = setup();
    const t = tokenFor(randomUUID());
    for (let i = 0; i < 200; i++) await expect(call(t)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    expect(recordDenied).toHaveBeenCalledTimes(1);
    expect(recordDenied).toHaveBeenCalledWith({ rule: 'roles', method: 'GET', route: '/v1/so-admin' });
  });
  it('outro ator, outra rota ou outro método gravam a sua própria linha', async () => {
    const { call, tokenFor, recordDenied } = setup();
    const a = tokenFor(randomUUID());
    const b = tokenFor(randomUUID());
    await call(a).catch(() => undefined);
    await call(b).catch(() => undefined);
    await call(a, '/outra').catch(() => undefined);
    await call(a, '/so-admin', 'POST').catch(() => undefined);
    await call(a).catch(() => undefined);
    expect(recordDenied).toHaveBeenCalledTimes(4);
  });
  it('se a gravação falhar, a próxima recusa tenta de novo', async () => {
    let fail = true;
    const { call, tokenFor, recordDenied } = setup(async () => { if (fail) throw new Error('banco'); });
    const t = tokenFor(randomUUID());
    await expect(call(t)).rejects.toThrow('banco');
    fail = false;
    await expect(call(t)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call(t)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(recordDenied).toHaveBeenCalledTimes(2);
  });
});

describe('DeniedWindow', () => {
  it('a mesma chave volta a gravar depois da janela', () => {
    let now = 0;
    const w = new DeniedWindow(60_000, 100, () => now);
    expect(w.take('k')).toBe(true);
    now = 59_999;
    expect(w.take('k')).toBe(false);
    now = 60_000;
    expect(w.take('k')).toBe(true);
  });
  it('a memória tem teto: passou dele, saem as vencidas e depois as mais antigas', () => {
    let now = 0;
    const w = new DeniedWindow(1000, 100, () => now);
    for (let i = 0; i < 100; i++) w.take(`a${i}`);
    now = 2000;
    w.take('novo');
    expect(w.size).toBe(1);
    for (let i = 0; i < 500; i++) w.take(`b${i}`);
    expect(w.size).toBeLessThanOrEqual(100);
    expect(w.take('b499')).toBe(false); // a mais nova continua marcada
  });
});
