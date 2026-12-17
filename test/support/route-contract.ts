// Inventário de rotas do contrato para os testes: método, caminho, papel, código de sucesso, erros exatos por código HTTP e onde há `details`.
import { describe, expect, it } from 'vitest';
import { messages } from '../../src/platform/errors/index.js';
import { openapi, type Json } from '../../src/testing/contract-compare.js';

export interface ExpectedRoute {
  n: number;
  key: string;
  roles: string[];
  success: number;
  /** Códigos de erro citados na descrição de cada resposta de erro (HTTP -> códigos). 429 e 500 comuns podem faltar. */
  errors: Record<number, string[]>;
  /** Códigos HTTP cujo erro leva `x-details-item`. */
  details: number[];
  idempotency: 'required' | 'optional' | 'none';
  /** `x-health` da rota (L-25): as autorizações exigidas; ausente = a rota não leva a marca. */
  health?: string[];
}

export const AUTH = ['AUTH_REQUIRED', 'AUTH_SESSION_REVOKED'];
export const opOf = (key: string): Json => {
  const [method, path] = key.split(' ') as [string, string];
  return openapi.paths[path]![method] as Json;
};
export const codesIn = (description: string): string[] => [...description.matchAll(/\b[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+\b|\b[A-Z]{4,}\b/g)].map((m) => m[0]);

export function describeRoutes(expected: ExpectedRoute[]): void {
  describe.each(expected)('rota $n $key', (e) => {
    const op = (): Json => opOf(e.key);
    const responses = (): Record<string, Json> => op().responses as Record<string, Json>;
    it('papel, autenticação e código de sucesso', () => {
      expect(op()['x-roles']).toEqual(e.roles);
      expect(op().security).toEqual([{ bearerAuth: [] }]);
      expect(Object.keys(responses()).filter((c) => c.startsWith('2')).map(Number)).toEqual([e.success]);
    });
    it('marca de saúde (x-health)', () => {
      expect(op()['x-health']).toEqual(e.health);
    });
    it('erros: os códigos HTTP e os códigos de erro exatos', () => {
      const statuses = Object.keys(responses()).map(Number).filter((c) => c >= 400 && c !== 500).sort((a, b) => a - b);
      const want = Object.keys(e.errors).map(Number).sort((a, b) => a - b);
      const withCommon429 = statuses.includes(429) && !want.includes(429) ? want.concat(429).sort((a, b) => a - b) : want;
      expect(statuses).toEqual(withCommon429);
      for (const [status, codes] of Object.entries(e.errors)) {
        expect(codesIn(String(responses()[status]!.description)).sort(), `${e.key} ${status}`).toEqual([...codes].sort());
      }
      expect(responses()['500']).toBeDefined();
      expect(responses()['429']).toBeDefined();
    });
    it('x-details-item só onde o erro leva details', () => {
      const withItem = Object.entries(responses()).filter(([, r]) => r['x-details-item']).map(([c]) => Number(c)).sort();
      expect(withItem).toEqual([...e.details].sort());
    });
    it('Idempotency-Key', () => {
      const p = ((op().parameters as Json[] | undefined) ?? []).find((x) => x.name === 'Idempotency-Key');
      if (e.idempotency === 'none') expect(p).toBeUndefined();
      else expect(p).toMatchObject({ in: 'header', required: e.idempotency === 'required' });
    });
    it('nenhum 501 provisório entra no contrato', () => {
      expect(Object.keys(responses())).not.toContain('501');
    });
  });

  describe('todo código de erro citado existe em ErrorCode e tem mensagem', () => {
    it('cada código tem mensagem em português', () => {
      const used = new Set(expected.flatMap((e) => Object.values(e.errors).flat()));
      for (const code of used) expect((messages as Record<string, string>)[code], code).toBeTruthy();
    });
  });
}
