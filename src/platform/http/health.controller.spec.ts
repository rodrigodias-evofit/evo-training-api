import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../db/prisma.service.js';
import { HealthController } from './health.controller.js';
import { ReadyCache } from './ready-cache.js';

const fakeRes = () => {
  const r = { code: 200, status: (c: number) => { r.code = c; return r; } };
  return r;
};
const controllerWith = (query: () => Promise<unknown>) => {
  const $queryRaw = vi.fn(query);
  return { c: new HealthController({ raw: { $queryRaw } } as unknown as PrismaService), $queryRaw };
};

describe('/readyz guarda o resultado por poucos segundos', () => {
  it('200 pedidos seguidos e 50 ao mesmo tempo fazem uma consulta só ao banco', async () => {
    const { c, $queryRaw } = controllerWith(async () => [{ '?column?': 1 }]);
    await Promise.all(Array.from({ length: 50 }, () => c.readyz(fakeRes() as never)));
    for (let i = 0; i < 200; i++) expect(await c.readyz(fakeRes() as never)).toEqual({ db: true, queue: null });
    expect($queryRaw).toHaveBeenCalledTimes(1);
  });
  it('banco fora do ar: 503 com corpo fixo, e a falha também fica guardada (uma consulta)', async () => {
    const { c, $queryRaw } = controllerWith(async () => { throw new Error('detalhe do banco'); });
    for (let i = 0; i < 20; i++) {
      const res = fakeRes();
      expect(await c.readyz(res as never)).toEqual({ db: false, queue: null });
      expect(res.code).toBe(503);
    }
    expect($queryRaw).toHaveBeenCalledTimes(1);
  });
  it('/healthz não consulta o banco', () => {
    const { c, $queryRaw } = controllerWith(async () => []);
    expect(c.healthz()).toEqual({ ok: true });
    expect($queryRaw).not.toHaveBeenCalled();
  });
  it('ReadyCache: nova checagem só depois da janela; erro vira false', async () => {
    let t = 1000;
    let ok = true;
    const check = vi.fn(async () => { if (!ok) throw new Error('x'); return true; });
    const cache = new ReadyCache(check, 2000, () => t);
    expect(await cache.get()).toBe(true);
    t += 1999;
    expect(await cache.get()).toBe(true);
    expect(check).toHaveBeenCalledTimes(1);
    ok = false;
    t += 1;
    expect(await cache.get()).toBe(false);
    expect(check).toHaveBeenCalledTimes(2);
  });
});
