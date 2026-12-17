/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Critério 5: rota 40.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api } from '../support/app.js';
import { setup, type Env } from './support.js';

let env: Env;
beforeAll(async () => { env = await setup('catmeta'); });
afterAll(async () => { await env?.close(); });

describe('GET /v1/catalog/meta', () => {
  it('devolve 17 equipamentos, 16 padrões, 10 formatos, 7 intenções e a versão do método', async () => {
    const r = await env.get('/v1/catalog/meta', env.as('athlete'));
    expect(r.status).toBe(200);
    expect(r.body.methodVersion).toBe('method-v1');
    expect(r.body.equipment).toHaveLength(17);
    expect(r.body.equipment[0]).toEqual({ code: 'barbell', namePt: 'Barra' });
    expect(r.body.patterns).toHaveLength(16);
    expect(r.body.formats).toHaveLength(10);
    expect(r.body.formats.find((f: any) => f.code === 'intervals')).toEqual({
      code: 'intervals', labelPt: 'Intervalos', params: [{ name: 'everyMin', min: 1, max: 15 }, { name: 'times', min: 2, max: 20 }],
    });
    expect(r.body.formats.find((f: any) => f.code === 'tabata').params).toEqual([]);
    expect(r.body.formats.find((f: any) => f.code === 'engine').labelPt).toBe('Recuperação (Z2)');
    expect(r.body.intents).toHaveLength(7);
    expect(r.body.intents.map((i: any) => i.code)).toEqual(['progredir', 'segurar', 'renovar', 'progredir_carga_volume', 'pico', 'deload', 'readaptacao']);
    expect(r.body.conversions.lbToKg).toContainEqual({ lb: 225, kg: 100 });
    expect(r.body.conversions.duToSu).toBe(2);
    expect(r.body.conversions.rpePct.length).toBeGreaterThan(0);
    expect(r.body.conversions.runEquivalents).toEqual([
      { runM: 400, bikeCal: [20, 15], rowM: 500, doubleUnders: 50 },
      { runM: 800, bikeCal: [40, 30], rowM: null, doubleUnders: 100 },
      { runM: 1000, bikeCal: [50, 40], rowM: null, doubleUnders: null },
    ]);
  });
  it('a resposta é igual para administrador, treinador e aluno', async () => {
    const [a, c, l] = await Promise.all((['admin', 'coach', 'athlete'] as const).map((p) => env.get('/v1/catalog/meta', env.as(p))));
    expect(a!.body).toEqual(c!.body);
    expect(a!.body).toEqual(l!.body);
  });
  it('sem token, 401', async () => {
    expect((await api(env.app, 'GET', '/v1/catalog/meta')).status).toBe(401);
  });
});
