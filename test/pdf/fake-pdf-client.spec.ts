import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FAKE_PDF_BYTES, FakePdfClient } from '../../src/modules/pdf/infra/fake-pdf.client.js';
import { PdfPermanentError, PdfTransientError } from '../../src/modules/pdf/infra/pdf.client.js';
import { als, OpenTxDuringExternalCall } from '../../src/platform/tenancy/index.js';

const ctx = { requestId: 'req-1', timeoutMs: 40_000 };
const body = { expected: { pages: 10, links: 14 }, theme: { accent_hex: '#112233' } };

describe('FakePdfClient', () => {
  it('ok: bytes fixos de um PDF e qa coerente com expected', async () => {
    const r = await new FakePdfClient().render('week', body, ctx);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.pdf.subarray(0, 8).toString()).toBe('%PDF-1.4');
    expect(r.pdf.toString().trimEnd().endsWith('%%EOF')).toBe(true);
    expect(createHash('sha256').update(r.pdf).digest('hex')).toBe(createHash('sha256').update(FAKE_PDF_BYTES).digest('hex'));
    expect(r.qa).toMatchObject({ ok: true, pages: 10, links: { expected: 14, actual: 14, with_entities: 0 }, problems: [] });
    expect(r.qa.theme.accent_hex).toBe('#112233');
  });
  it('wod: o relatório sempre tem 1 página', async () => {
    const r = await new FakePdfClient().render('wod', body, ctx);
    expect(r.status === 'ok' && r.qa.pages).toBe(1);
  });
  it('qa_failed: LINES_OVER_LIMIT na página 3, sem PDF', async () => {
    const c = new FakePdfClient();
    c.setScenario('qa_failed');
    const r = await c.render('week', body, ctx);
    expect(r.status).toBe('qa_failed');
    expect(r).not.toHaveProperty('pdf');
    expect(r.qa.problems).toEqual([{ code: 'LINES_OVER_LIMIT', page: 3, detail: '17 linhas; o máximo é 13' }]);
    expect(r.qa.ok).toBe(false);
  });
  it('failed: erro permanente', async () => {
    const c = new FakePdfClient();
    c.setScenario('failed');
    await expect(c.render('week', body, ctx)).rejects.toBeInstanceOf(PdfPermanentError);
  });
  it('transient: falha nas 2 primeiras chamadas e funciona na terceira; setScenario zera a conta', async () => {
    const c = new FakePdfClient();
    c.setScenario('transient');
    await expect(c.render('week', body, ctx)).rejects.toBeInstanceOf(PdfTransientError);
    await expect(c.render('week', body, ctx)).rejects.toBeInstanceOf(PdfTransientError);
    expect((await c.render('week', body, ctx)).status).toBe('ok');
    c.setScenario('transient');
    await expect(c.render('week', body, ctx)).rejects.toBeInstanceOf(PdfTransientError);
  });
  it('guarda só tipo e id de cada chamada, nunca o corpo; e recusa chamada com transação aberta', async () => {
    const c = new FakePdfClient();
    await c.render('week', body, ctx);
    expect(c.calls).toEqual([{ kind: 'week', requestId: 'req-1' }]);
    await als.run({ requestId: 'r', inTx: true }, async () => {
      await expect(c.render('week', body, ctx)).rejects.toBeInstanceOf(OpenTxDuringExternalCall);
    });
  });
});
