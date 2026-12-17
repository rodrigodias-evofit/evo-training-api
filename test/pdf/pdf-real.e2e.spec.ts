// HIST-ET-017, critério 17: com o contêiner real do serviço de PDF (PDF_DRIVER=http), aprovar e ter `ready` em até 30 s com 10 páginas.
// Só roda quando PDF_REAL_URL e PDF_REAL_SECRET existem (o `scripts/verificar --full` sobe o contêiner da HIST-ET-016 na porta 4312 e os define). Sem eles, o teste é pulado.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PDF_CLIENT } from '../../src/modules/pdf/infra/pdf.client.js';
import { HttpPdfClient } from '../../src/modules/pdf/infra/http-pdf.client.js';
import { stateOf } from '../weeks/approve/support.js';
import { approvedWeek, artifactRow, buildPdfWorld, type PdfWorld } from './support.js';

const url = process.env.PDF_REAL_URL;
const secret = process.env.PDF_REAL_SECRET;
const enabled = Boolean(url && secret);

let w: PdfWorld | undefined;
beforeAll(async () => {
  if (!enabled) return;
  w = await buildPdfWorld('pdfreal', { PDF_DRIVER: 'http', PDF_BASE_URL: url!, PDF_SHARED_SECRET: secret! });
});
afterAll(async () => { await w?.close(); });

describe.skipIf(!enabled)('serviço de PDF real', () => {
  it('aprovar uma semana de 6 dias deixa o artefato ready em até 30 s, com 10 páginas e o arquivo guardado', async () => {
    const world = w!;
    expect(world.ai.app.get(PDF_CLIENT)).toBeInstanceOf(HttpPdfClient);
    const items = [0, 1, 2, 3, 4, 5].map((i) => ({ exerciseId: world.ex[i]! }));
    const { versionId, artifactId } = await approvedWeek(world, '2038-01-04', items);
    const t0 = Date.now();
    const r = await world.boss.drain('pdf.render');
    expect(r.failed).toBe(0);
    expect(Date.now() - t0).toBeLessThan(30_000);
    const a = await artifactRow(world, artifactId);
    expect(a).toMatchObject({ status: 'ready', pages: 10 });
    expect((await world.store.get(a.storage_key)).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect((await stateOf(world, versionId)).delivered_at).not.toBeNull();
  });
});
