/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Correção da auditoria final: a chave de idempotência da rota 97 retomada depois de uma queda não cria outra exportação.
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { IdempotencyInterceptor } from '../../src/platform/idempotency/index.js';
import { api } from '../support/app.js';
import { buildPrivacyWorld, person, type PrivacyWorld } from './support.js';

let w: PrivacyWorld;
beforeAll(async () => { w = await buildPrivacyWorld('prividem'); }, 120_000);
afterAll(async () => { await w?.close(); });
afterEach(() => { vi.restoreAllMocks(); });

const post = (token: string, key: string) => api<any>(w.app, 'POST', '/v1/me/exports', { token, headers: { 'idempotency-key': key } });
const exportsOf = async (userId: string) => (await w.admin.query('SELECT id FROM export_requests WHERE user_id = $1 ORDER BY created_at', [userId])).rows.map((r) => r.id as string);

describe('rota 97 com a chave retomada', () => {
  it('o processo cai depois do efeito e antes do done: a repetição 61 s depois devolve o mesmo exportId, sem novo pedido', async () => {
    const p = await person(w, { consents: ['health_diary'] });
    const key = randomUUID();
    // Queda simulada: o pedido foi gravado, mas o interceptor não chega a gravar `done`.
    vi.spyOn(IdempotencyInterceptor.prototype as unknown as { complete: () => Promise<unknown> }, 'complete').mockRejectedValueOnce(new Error('queda simulada'));
    expect((await post(p.token, key)).status).toBe(500);
    const [first] = await exportsOf(p.id);
    expect(first).toBeDefined();
    await w.boss.drain('privacy.export'); // a exportação termina: não há mais pedido aberto que segure um segundo
    await w.admin.query(`UPDATE idempotency_keys SET created_at = now() - interval '61 seconds' WHERE key = $1`, [key]);

    const again = await post(p.token, key);
    expect(again.status).toBe(202);
    expect(again.body).toEqual({ exportId: first });
    expect(await exportsOf(p.id)).toEqual([first]);
    expect((await w.admin.query('SELECT state FROM idempotency_keys WHERE key = $1', [key])).rows[0].state).toBe('done');
  }, 60_000);
});
