// HIST-ET-017, critério 8 (TP-18): nenhuma chamada externa dentro de transação.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PdfPayloadRegistry } from '../../src/modules/pdf/app/payload-registry.js';
import { HttpPdfClient } from '../../src/modules/pdf/infra/http-pdf.client.js';
import { pdfKey } from '../../src/platform/storage/index.js';
import { OpenTxDuringExternalCall } from '../../src/platform/tenancy/index.js';
import { approvedWeek, buildPdfWorld, runJob, type PdfWorld } from './support.js';

let w: PdfWorld;
beforeAll(async () => { w = await buildPdfWorld('pdfnotx'); });
afterAll(async () => { await w?.close(); });
afterEach(() => { vi.restoreAllMocks(); });

const inTx = <T>(fn: () => Promise<T>): Promise<T> => w.ai.db.asTenant(w.A.tenantId, () => w.ai.db.transaction(fn));

describe('chamadas externas dentro de Db.transaction', () => {
  it('HttpPdfClient.render, FakePdfClient.render e ObjectStore.put/get/delete/exists lançam OpenTxDuringExternalCall em NODE_ENV=test', async () => {
    const http = new HttpPdfClient({ nodeEnv: 'test', baseUrl: 'http://127.0.0.1:1', secret: Buffer.from('x'.repeat(32)), fetchImpl: vi.fn() as never });
    const key = pdfKey(w.A.tenantId, '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b');
    const calls: Array<[string, () => Promise<unknown>]> = [
      ['http.render', () => http.render('week', {}, { requestId: 'r', timeoutMs: 1000 })],
      ['fake.render', () => w.fake.render('week', {}, { requestId: 'r', timeoutMs: 1000 })],
      ['store.put', () => w.store.put(key, Buffer.from('x'), { contentType: 'application/pdf' })],
      ['store.get', () => w.store.get(key)],
      ['store.delete', () => w.store.delete(key)],
      ['store.exists', () => w.store.exists(key)],
    ];
    for (const [name, call] of calls) await expect(inTx(call), name).rejects.toBeInstanceOf(OpenTxDuringExternalCall);
  });
});

describe('trabalho pdf.render: onde cada passo roda', () => {
  it('provider.build roda DENTRO da transação da fase 1 e sem rede; render, put e onReady-fora-de-rede: render e put rodam FORA de qualquer transação', async () => {
    const { artifactId } = await approvedWeek(w, '2033-01-03');
    const provider = w.ai.app.get(PdfPayloadRegistry).get('week');
    const seen: Array<[string, boolean]> = [];
    const mark = (name: string) => seen.push([name, w.ai.db.hasTransaction()]);
    const build = provider.build.bind(provider);
    vi.spyOn(provider, 'build').mockImplementation(async (i) => { mark('build'); return build(i); });
    const onReady = provider.onReady.bind(provider);
    vi.spyOn(provider, 'onReady').mockImplementation(async (i) => { mark('onReady'); return onReady(i); });
    const render = w.fake.render.bind(w.fake);
    vi.spyOn(w.fake, 'render').mockImplementation(async (k, b, c) => { mark('render'); return render(k, b, c); });
    const put = w.store.put.bind(w.store);
    vi.spyOn(w.store, 'put').mockImplementation(async (k, b, o) => { mark('put'); return put(k, b, o); });

    await runJob(w, artifactId);
    expect(seen).toEqual([['build', true], ['render', false], ['put', false], ['onReady', true]]);
  });
});
