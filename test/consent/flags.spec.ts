/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-010, critério 11: chaves gerais e o comando flag:set.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { commands } from '../../src/cli/commands.js';
import { FeaturesService } from '../../src/modules/features/index.js';
import { api } from '../support/app.js';
import { connect } from '../support/db.js';
import { createConsentWorld, type ConsentWorld } from './world.js';

let w: ConsentWorld;
beforeAll(async () => {
  w = await createConsentWorld('flags');
});
afterAll(async () => {
  await w?.close();
});
const flag = commands.find((c) => c.name === 'flag:set')!;
async function run(...args: string[]): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const l = vi.spyOn(console, 'log').mockImplementation((m: string) => void out.push(m));
  const e = vi.spyOn(console, 'error').mockImplementation((m: string) => void err.push(m));
  try {
    return { code: await flag.run(args, w.app), out, err };
  } finally {
    l.mockRestore();
    e.mockRestore();
  }
}
const flags = async () => (await w.admin.query('SELECT key, enabled, updated_by FROM feature_flags ORDER BY key')).rows;

describe('chaves gerais', () => {
  it('o comando roda com o papel evo_ops', () => expect(flag.role).toBe('ops'));
  it('GET /v1/features devolve as duas desligadas para os três papéis', async () => {
    for (const t of [w.A.tokens.admin, w.A.tokens.coach, w.A.tokens.athlete]) {
      const r = await api<any>(w.app, 'GET', '/v1/features', { token: t });
      expect([r.status, r.body]).toEqual([200, { realPhotoAi: false, bodyFatEstimate: false }]);
    }
    expect((await api<any>(w.app, 'GET', '/v1/features')).status).toBe(401);
  });
  it('opções inválidas saem com código 2 e não alteram nada', async () => {
    const before = await flags();
    for (const args of [['--key', 'x', '--on'], ['--key', 'body_fat_estimate'], ['--key', 'body_fat_estimate', '--on', '--off'], ['--on'], ['--key', 'body_fat_estimate', '--on', '--talvez']]) {
      const r = await run(...args);
      expect([r.code, r.out], args.join(' ')).toEqual([2, []]);
    }
    expect(await flags()).toEqual(before);
    expect((await w.admin.query(`SELECT 1 FROM audit_log WHERE action = 'flag.change'`)).rowCount).toBe(0);
  });
  it('--on liga: a rota 104 mostra true, bodyfat granted passa a ser aceito e há uma linha flag.change do operador sem equipe', async () => {
    const off = await w.decide('bodyfat', 'granted');
    expect([off.status, off.body.error.code]).toEqual([403, 'FEATURE_DISABLED']);
    const r = await run('--key', 'body_fat_estimate', '--on');
    expect([r.code, r.out]).toEqual([0, ['Chave body_fat_estimate ligada.']]);
    expect((await api<any>(w.app, 'GET', '/v1/features', { token: w.A.tokens.coach })).body).toEqual({ realPhotoAi: false, bodyFatEstimate: true });
    expect((await w.decide('bodyfat', 'granted')).status).toBe(200);
    const rows = (await w.admin.query(`SELECT tenant_id, actor_kind, meta FROM audit_log WHERE action = 'flag.change'`)).rows;
    expect(rows).toEqual([{ tenant_id: null, actor_kind: 'operator', meta: { key: 'body_fat_estimate', enabled: true } }]);
    expect((await flags()).find((f) => f.key === 'body_fat_estimate')).toMatchObject({ enabled: true, updated_by: 'cli:flag:set' });
  });
  it('--off desliga', async () => {
    const r = await run('--key', 'body_fat_estimate', '--off');
    expect([r.code, r.out]).toEqual([0, ['Chave body_fat_estimate desligada.']]);
    expect((await api<any>(w.app, 'GET', '/v1/features', { token: w.A.tokens.athlete })).body.bodyFatEstimate).toBe(false);
    expect((await w.admin.query(`SELECT 1 FROM audit_log WHERE action = 'flag.change'`)).rowCount).toBe(2);
  });
  it('como app, UPDATE em feature_flags falha; setFlag fora da transação global ou com equipe no contexto é recusado', async () => {
    const c = await connect(w.td.appUrl);
    try {
      await expect(c.query('UPDATE feature_flags SET enabled = true')).rejects.toThrow(/permission denied/);
    } finally {
      await c.end();
    }
    const svc = w.app.get(FeaturesService);
    await expect(svc.setFlag('real_photo_ai', true, 'x')).rejects.toThrow('FLAG_SET_REQUIRES_GLOBAL_TX');
    expect((await flags()).find((f) => f.key === 'real_photo_ai')?.enabled).toBe(false);
  });
});
