import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HttpPdfClient, MAX_PDF_RESPONSE_BYTES } from '../../src/modules/pdf/infra/http-pdf.client.js';
import { PdfPermanentError, PdfTransientError, type PdfQa } from '../../src/modules/pdf/infra/pdf.client.js';
import { als, OpenTxDuringExternalCall } from '../../src/platform/tenancy/index.js';
import { declaredTooLarge, endlessBody, type BigBodyStats } from '../support/big-body.js';

// Servidor falso local (127.0.0.1, porta livre) que confere a assinatura como o serviço de PDF: sem rede externa.
const SECRET = Buffer.from('segredo-de-teste-com-32-bytes-ok!');
const NOW_MS = 1_767_225_600_000;
const qa: PdfQa = { ok: true, pages: 2, links: { expected: 1, actual: 1, with_entities: 0 }, slack: [], movement_lines: [], theme: { accent_hex: '#6B7280', fallback: true, text_on_accent: 4.8, accent_on_background: 3.9 }, problems: [] };
const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');

interface Seen { path: string; headers: IncomingMessage['headers']; body: Buffer; signatureOk: boolean }
let server: Server;
let base = '';
const seen: Seen[] = [];
let reply: (res: ServerResponse) => void = (res) => { res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ status: 'ok', pdf_base64: PDF.toString('base64'), qa })); };
let delayMs = 0;

/** Confere como o serviço: HMAC de "<ts>.<sha256 do corpo>" com o segredo, comparado em tempo constante. Escrito aqui, sem usar `sign()`. */
function conferes(h: IncomingMessage['headers'], body: Buffer): boolean {
  const ts = String(h['x-evo-timestamp'] ?? '');
  if (!/^[0-9]{1,12}$/.test(ts) || Math.abs(NOW_MS / 1000 - Number(ts)) > 60) return false;
  const want = Buffer.from('v1=' + createHmac('sha256', SECRET).update(`${ts}.${createHash('sha256').update(body).digest('hex')}`).digest('hex'));
  const got = Buffer.from(String(h['x-evo-signature'] ?? ''));
  return got.length === want.length && timingSafeEqual(got, want);
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      seen.push({ path: req.url ?? '', headers: req.headers, body, signatureOk: conferes(req.headers, body) });
      setTimeout(() => reply(res), delayMs);
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise<void>((ok) => server.close(() => ok())); });

const client = (over: Partial<ConstructorParameters<typeof HttpPdfClient>[0]> = {}) => new HttpPdfClient({ nodeEnv: 'test', baseUrl: base, secret: SECRET, now: () => NOW_MS, ...over });
const ctx = { requestId: 'req-1', timeoutMs: 5000 };
const json = (status: number, body: unknown, headers: Record<string, string> = {}) => (res: ServerResponse) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify(body)); };
const okReply = reply;
const withReply = async (r: typeof reply, fn: () => Promise<void>) => { const prev = reply; reply = r; try { await fn(); } finally { reply = prev; } };

describe('HttpPdfClient: o que sai', () => {
  it('week: caminho /v1/render/week, os três cabeçalhos, o corpo exato assinado e a assinatura confere', async () => {
    seen.length = 0;
    const body = { schema_version: 1, request_id: 'req-1', nome: 'José da Conceição' };
    const r = await client().render('week', body, ctx);
    const s = seen[0]!;
    expect(r.status).toBe('ok');
    expect(s.path).toBe('/v1/render/week');
    expect(s.headers['content-type']).toBe('application/json');
    expect(s.headers['x-evo-timestamp']).toBe('1767225600');
    expect(s.headers['x-evo-request-id']).toBe('req-1');
    expect(s.headers['x-evo-signature']).toMatch(/^v1=[0-9a-f]{64}$/);
    expect(s.body.equals(Buffer.from(JSON.stringify(body)))).toBe(true);
    expect(s.signatureOk).toBe(true);
  });
  it('wod: caminho /v1/render/wod', async () => {
    seen.length = 0;
    await client().render('wod', { a: 1 }, ctx);
    expect(seen[0]!.path).toBe('/v1/render/wod');
    expect(seen[0]!.signatureOk).toBe(true);
  });
  it('o servidor de conferência recusa corpo reserializado depois de assinado (a prova pega o erro)', () => {
    const body = Buffer.from('{"a":1}');
    const ts = '1767225600';
    const sig = 'v1=' + createHmac('sha256', SECRET).update(`${ts}.${createHash('sha256').update(body).digest('hex')}`).digest('hex');
    expect(conferes({ 'x-evo-timestamp': ts, 'x-evo-signature': sig }, body)).toBe(true);
    expect(conferes({ 'x-evo-timestamp': ts, 'x-evo-signature': sig }, Buffer.from('{"a": 1}'))).toBe(false);
  });
  it('outro segredo faz a conferência falhar', async () => {
    seen.length = 0;
    await client({ secret: Buffer.from('um-segredo-diferente-com-32-bytes-ok') }).render('week', {}, ctx);
    expect(seen[0]!.signatureOk).toBe(false);
  });
});

describe('HttpPdfClient: o que volta', () => {
  it('200 ok: decodifica o PDF e devolve o relatório', async () => {
    const r = await client().render('week', {}, ctx);
    expect(r.status === 'ok' && r.pdf.equals(PDF)).toBe(true);
    expect(r.qa.pages).toBe(2);
  });
  it('200 qa_failed: sem PDF', async () => {
    await withReply(json(200, { status: 'qa_failed', qa: { ...qa, ok: false, problems: [{ code: 'PAGE_OVERFLOW', page: 2, detail: 'texto cortado' }] } }), async () => {
      const r = await client().render('week', {}, ctx);
      expect(r.status).toBe('qa_failed');
      expect(r.qa.problems[0]!.code).toBe('PAGE_OVERFLOW');
    });
  });
  it.each([[422, 'INVALID_PAYLOAD'], [422, 'PAYLOAD_TOO_LARGE'], [501, 'NOT_IMPLEMENTED'], [400, 'X'], [404, 'X']])('%i %s: PdfPermanentError, sem nova tentativa', async (status, code) => {
    await withReply(json(status, { code }), async () => {
      await expect(client().render('week', {}, ctx)).rejects.toBeInstanceOf(PdfPermanentError);
    });
  });
  it.each([[401, 'SIGNATURE_INVALID'], [500, 'RENDER_FAILED'], [503, 'BUSY'], [502, 'X'], [408, 'X'], [429, 'X']])('%i %s: PdfTransientError, a fila tenta de novo', async (status, code) => {
    await withReply(json(status, { code }, status === 503 ? { 'Retry-After': '5' } : {}), async () => {
      await expect(client().render('week', {}, ctx)).rejects.toBeInstanceOf(PdfTransientError);
    });
  });
  it('a mensagem de erro leva só o status e o código do serviço, nunca o corpo enviado', async () => {
    await withReply(json(422, { code: 'INVALID_PAYLOAD', echo: 'Aluno Exemplo', detail: 'texto do corpo' }), async () => {
      const e = await client().render('week', { athlete_name: 'Aluno Exemplo' }, ctx).catch((x: Error) => x);
      expect((e as Error).message).toBe('serviço de PDF: 422 INVALID_PAYLOAD');
      expect((e as Error).message).not.toContain('Aluno');
    });
  });
  it('200 com texto que não é JSON, com forma errada ou com arquivo que não é PDF: PdfTransientError', async () => {
    const bad: Array<(res: ServerResponse) => void> = [
      (res) => { res.writeHead(200).end('não é json'); },
      json(200, { status: 'ok' }),
      json(200, { status: 'talvez', qa }),
      json(200, { status: 'ok', pdf_base64: Buffer.from('<html>nao pdf</html>').toString('base64'), qa }),
    ];
    for (const r of bad) await withReply(r, async () => { await expect(client().render('week', {}, ctx)).rejects.toBeInstanceOf(PdfTransientError); });
  });
  it('rede: servidor que não existe vira PdfTransientError', async () => {
    await expect(client({ baseUrl: 'http://127.0.0.1:1' }).render('week', {}, ctx)).rejects.toBeInstanceOf(PdfTransientError);
  });
  it('tempo esgotado: PdfTransientError e a mensagem diz tempo esgotado', async () => {
    delayMs = 300;
    try {
      const e = await client().render('week', {}, { requestId: 'r', timeoutMs: 50 }).catch((x: Error) => x);
      expect(e).toBeInstanceOf(PdfTransientError);
      expect((e as Error).message).toContain('tempo esgotado');
    } finally { delayMs = 0; }
  });
  it('redirecionamento não é seguido: o corpo assinado não vai para outro endereço', async () => {
    await withReply((res) => { res.writeHead(307, { Location: 'http://127.0.0.1:1/' }).end(); }, async () => {
      await expect(client().render('week', {}, ctx)).rejects.toBeInstanceOf(PdfTransientError);
    });
  });
});

describe('HttpPdfClient: limite do corpo da resposta', () => {
  const slow = { requestId: 'req-1', timeoutMs: 10_000 };
  it('200 em fluxo sem fim: PdfPermanentError logo depois do limite, sem esperar o tempo limite', async () => {
    let stats: BigBodyStats | null = null;
    await withReply((res) => { stats = endlessBody(res); }, async () => {
      const t0 = Date.now();
      const e = await client().render('week', {}, slow).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(PdfPermanentError);
      expect(String((e as Error).message)).toContain('grande demais');
      expect(Date.now() - t0).toBeLessThan(5000);
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(stats!.closedEarly).toBe(true);
    expect(stats!.written).toBeLessThan(MAX_PDF_RESPONSE_BYTES * 2);
  });
  it('200 com content-length acima do limite: recusa antes de ler o corpo', async () => {
    await withReply((res) => declaredTooLarge(res, MAX_PDF_RESPONSE_BYTES + 1), async () => {
      const t0 = Date.now();
      await expect(client().render('week', {}, slow)).rejects.toBeInstanceOf(PdfPermanentError);
      expect(Date.now() - t0).toBeLessThan(5000);
    });
  });
  it('500 com corpo sem fim: segue a regra do status (PdfTransientError, código UNKNOWN), sem ler tudo', async () => {
    await withReply((res) => { endlessBody(res, 500); }, async () => {
      const t0 = Date.now();
      const e = await client().render('week', {}, slow).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(PdfTransientError);
      expect(String((e as Error).message)).toBe('serviço de PDF: 500 UNKNOWN');
      expect(Date.now() - t0).toBeLessThan(5000);
    });
  });
});

describe('HttpPdfClient: nunca com transação aberta', () => {
  it('lança OpenTxDuringExternalCall antes de qualquer envio', async () => {
    seen.length = 0;
    reply = okReply;
    await als.run({ requestId: 'r', inTx: true }, async () => {
      await expect(client().render('week', {}, ctx)).rejects.toBeInstanceOf(OpenTxDuringExternalCall);
    });
    expect(seen).toHaveLength(0);
  });
  it('em produção só avisa e envia', async () => {
    const warns: string[] = [];
    seen.length = 0;
    await als.run({ requestId: 'r', inTx: true }, async () => {
      await client({ nodeEnv: 'production', warn: (c) => warns.push(c) }).render('week', {}, ctx);
    });
    expect(warns).toEqual(['TX_OPEN_DURING_EXTERNAL_CALL']);
    expect(seen).toHaveLength(1);
  });
});
