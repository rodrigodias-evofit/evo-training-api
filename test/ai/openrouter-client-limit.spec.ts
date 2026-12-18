// Limite do corpo da resposta do fornecedor: o cliente confere content-length e lê em fluxo, parando no limite. Servidor local, sem rede.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HttpTimeoutError, HttpTooLargeError, MAX_RESPONSE_BYTES, postJson } from '../../src/modules/ai/infra/openrouter.client.js';
import { declaredTooLarge, endlessBody, type BigBodyStats } from '../support/big-body.js';
import { json, startProvider, type LocalProvider } from './provider-server.js';

let srv: LocalProvider;
let stats: BigBodyStats | null = null;
const TIMEOUT_MS = 8000;
const post = () => postJson(`${srv.baseUrl}/chat/completions`, { headers: { 'content-type': 'application/json' }, body: '{}', timeoutMs: TIMEOUT_MS });

beforeAll(async () => {
  srv = await startProvider((_req, res) => json(res, 200, { ok: true }));
});
afterAll(async () => srv?.close());

describe('postJson: limite do corpo', () => {
  it('corpo em fluxo sem fim: para logo depois do limite, sem esperar o tempo limite', async () => {
    srv.setResponder((_req, res) => { stats = endlessBody(res); });
    const t0 = Date.now();
    await expect(post()).rejects.toBeInstanceOf(HttpTooLargeError);
    expect(Date.now() - t0).toBeLessThan(TIMEOUT_MS / 2);
    await new Promise((r) => setTimeout(r, 50));
    expect(stats!.closedEarly).toBe(true);
    expect(stats!.written).toBeLessThan(MAX_RESPONSE_BYTES * 4); // o servidor parou cedo: o cliente fechou a conexão
  });
  it('content-length acima do limite: recusa antes de ler o corpo', async () => {
    srv.setResponder((_req, res) => declaredTooLarge(res, MAX_RESPONSE_BYTES + 1));
    const t0 = Date.now();
    await expect(post()).rejects.toBeInstanceOf(HttpTooLargeError);
    expect(Date.now() - t0).toBeLessThan(TIMEOUT_MS / 2);
  });
  it('corpo no limite passa inteiro; o tempo limite continua valendo durante a leitura', async () => {
    const text = JSON.stringify({ a: 'é'.repeat(1000) });
    srv.setResponder((_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(text); });
    expect((await post()).text).toBe(text);
    srv.setResponder((_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.write('{"a":'); }); // nunca termina
    await expect(postJson(`${srv.baseUrl}/chat/completions`, { headers: {}, body: '{}', timeoutMs: 300 })).rejects.toBeInstanceOf(HttpTimeoutError);
  });
});
