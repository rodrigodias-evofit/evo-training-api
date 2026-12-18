// Critério 16 e "nenhuma conta pesada com transação aberta".
import argon2 from 'argon2';
import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../../platform/errors/index.js';
import { als, OpenTxDuringExternalCall } from '../../platform/tenancy/index.js';
import { PasswordService } from './app/password.service.js';

const svc = new PasswordService();

describe('PasswordService (Argon2)', () => {
  it('usa argon2id com memoryCost=19456, timeCost=2, parallelism=1', async () => {
    const h = await svc.hash('senha-de-teste-10');
    expect(h).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(argon2.argon2id).toBe(2);
    expect(await svc.verify(h, 'senha-de-teste-10')).toBe(true);
    expect(await svc.verify(h, 'outra-senha-qualquer')).toBe(false);
    expect(await svc.verify('lixo-que-nao-e-hash', 'x')).toBe(false);
  });

  it('o semáforo limita a 2 hashes simultâneos (5 chamadas)', async () => {
    let active = 0;
    let peak = 0;
    const real = argon2.hash.bind(argon2);
    const spy = vi.spyOn(argon2, 'hash').mockImplementation(async (...args: Parameters<typeof argon2.hash>) => {
      active++;
      peak = Math.max(peak, active);
      try {
        await new Promise((r) => setTimeout(r, 30));
        return await real(...args);
      } finally {
        active--;
      }
    });
    await Promise.all(Array.from({ length: 5 }, (_, i) => svc.hash(`senha-numero-${i}-xxxxx`)));
    spy.mockRestore();
    expect(peak).toBe(2);
  });

  it('um verify leva no máximo 1,5 s (TP-9) e o tempo fica registrado', async () => {
    const h = await svc.hash('senha-de-teste-10');
    const t0 = performance.now();
    await svc.verify(h, 'senha-de-teste-10');
    const ms = performance.now() - t0;
    console.log(`TP-9: verify Argon2id levou ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(1500);
  });

  it('assertStrong aceita 10 a 128 caracteres e recusa o resto com PASSWORD_WEAK 422', () => {
    expect(() => svc.assertStrong('xy'.repeat(5))).not.toThrow();
    expect(() => svc.assertStrong('xy'.repeat(64))).not.toThrow();
    for (const bad of ['xy'.repeat(4) + 'x', '', 'xy'.repeat(64) + 'x']) {
      try {
        svc.assertStrong(bad);
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(AppError);
        expect((e as AppError).code).toBe('PASSWORD_WEAK');
        expect((e as AppError).status).toBe(422);
      }
    }
  });

  it('hash e verify recusam rodar com transação aberta (também em produção)', async () => {
    const h = await svc.hash('senha-de-teste-10');
    const spy = vi.spyOn(argon2, 'hash');
    const spyV = vi.spyOn(argon2, 'verify');
    const inTx = <T>(fn: () => Promise<T>) => als.run({ requestId: 'r', inTx: true }, fn);
    await expect(inTx(() => svc.hash('outra-senha-qualquer'))).rejects.toBeInstanceOf(OpenTxDuringExternalCall);
    await expect(inTx(() => svc.verify(h, 'x'))).rejects.toBeInstanceOf(OpenTxDuringExternalCall);
    expect(spy).not.toHaveBeenCalled();
    expect(spyV).not.toHaveBeenCalled();
    spy.mockRestore();
    spyV.mockRestore();
  });

  it('senha comum da lista, com qualquer caixa e espaço nas pontas, ou um caractere só repetido: PASSWORD_WEAK 422', () => {
    for (const bad of ['1234567890', 'QWERTYUIOP', ' senha123456 ', 'Password123', 'aaaaaaaaaaaa', '1111111111']) {
      try {
        svc.assertStrong(bad);
        expect.unreachable(bad);
      } catch (e) {
        expect((e as AppError).code, bad).toBe('PASSWORD_WEAK');
        expect((e as AppError).status).toBe(422);
      }
    }
    // Parecida com uma comum, mas fora da lista: vale.
    expect(() => svc.assertStrong('1234567890-cavalo-azul')).not.toThrow();
    expect(svc.isStrong('qwertyuiop')).toBe(false);
  });
});
