import { z } from 'zod';
import { BodyTooLargeError, readTextLimited } from '../../../platform/http/read-limited.js';
import { assertNoOpenTx } from '../../../platform/tenancy/index.js';
import { PdfPermanentError, PdfTransientError, pdfQaSchema, type PdfClient, type PdfKind, type PdfRenderResult } from './pdf.client.js';
import { sign } from './sign.js';

export interface HttpPdfClientConfig {
  nodeEnv: string;
  /** Sem barra no fim, por exemplo http://127.0.0.1:4312. */
  baseUrl: string;
  /** Segredo compartilhado com o serviço; no mínimo 32 bytes. Nunca entra em erro nem em registro. */
  secret: Buffer;
  warn?: (code: string) => void;
  /** Relógio em milissegundos; o teste injeta um fixo. */
  now?: () => number;
  /** O teste injeta `fetch` falso quando precisa; por padrão, o `fetch` global. */
  fetchImpl?: typeof fetch;
}

const PATHS: Record<PdfKind, string> = { week: '/v1/render/week', wod: '/v1/render/wod' };
/** Limite do corpo da resposta, em bytes (vale para todo status). A leitura para ao passar dele, sem guardar o resto. */
export const MAX_PDF_RESPONSE_BYTES = 40_000_000;
const okSchema = z.object({ status: z.literal('ok'), pdf_base64: z.string().min(8), qa: pdfQaSchema });
const qaFailedSchema = z.object({ status: z.literal('qa_failed'), qa: pdfQaSchema });
const codeOf = (text: string): string => {
  try {
    const c = (JSON.parse(text) as { code?: unknown }).code;
    return typeof c === 'string' && /^[A-Z_]{1,40}$/.test(c) ? c : 'UNKNOWN';
  } catch {
    return 'UNKNOWN';
  }
};

/**
 * POST assinado para o serviço de PDF. O corpo enviado é exatamente o corpo assinado.
 * 200 -> resultado. 422 e outro 4xx (menos 401, 408 e 429) -> PdfPermanentError. 401, 408, 429, 5xx, rede e tempo esgotado -> PdfTransientError.
 * Os erros levam só o status e o código do serviço, nunca texto do corpo enviado nem da resposta.
 * Nota: o serviço recusa o mesmo par (requestId, segundo) duas vezes com 401; por isso uma nova tentativa só deve ocorrer depois de pelo menos 1 segundo.
 */
export class HttpPdfClient implements PdfClient {
  constructor(private readonly cfg: HttpPdfClientConfig) {}

  async render(kind: PdfKind, body: unknown, ctx: { requestId: string; timeoutMs: number }): Promise<PdfRenderResult> {
    assertNoOpenTx(this.cfg.nodeEnv, this.cfg.warn);
    const payload = Buffer.from(JSON.stringify(body));
    const timestamp = Math.floor((this.cfg.now ?? Date.now)() / 1000);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.max(1, ctx.timeoutMs));
    let status: number;
    let text = '';
    let tooLarge = false;
    try {
      const res = await (this.cfg.fetchImpl ?? fetch)(`${this.cfg.baseUrl}${PATHS[kind]}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Evo-Timestamp': String(timestamp),
          'X-Evo-Signature': sign(this.cfg.secret, timestamp, payload),
          'X-Evo-Request-Id': ctx.requestId,
        },
        body: payload,
        signal: ctrl.signal,
        redirect: 'error', // o corpo assinado nunca segue para outro endereço
      });
      status = res.status;
      try {
        text = await readTextLimited(res, MAX_PDF_RESPONSE_BYTES);
      } catch (e) {
        if (!(e instanceof BodyTooLargeError)) throw e;
        tooLarge = true; // sem corpo: 200 vira erro permanente; outro status segue a regra do status, com código UNKNOWN
      }
    } catch {
      throw new PdfTransientError(ctrl.signal.aborted ? 'serviço de PDF: tempo esgotado' : 'serviço de PDF: falha de rede');
    } finally {
      clearTimeout(timer);
    }
    if (status === 200) {
      if (tooLarge) throw new PdfPermanentError('serviço de PDF: resposta grande demais');
      return this.parseOk(text);
    }
    const code = codeOf(text);
    if (status === 501) throw new PdfPermanentError(`serviço de PDF: ${status} ${code}`); // rota ainda não existe no serviço: repetir não resolve
    if (status === 401 || status === 408 || status === 429 || status >= 500) throw new PdfTransientError(`serviço de PDF: ${status} ${code}`);
    throw new PdfPermanentError(`serviço de PDF: ${status} ${code}`);
  }

  private parseOk(text: string): PdfRenderResult {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new PdfTransientError('serviço de PDF: resposta fora do formato');
    }
    const ok = okSchema.safeParse(json);
    if (ok.success) {
      const pdf = Buffer.from(ok.data.pdf_base64, 'base64');
      if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new PdfTransientError('serviço de PDF: o arquivo não é um PDF');
      return { status: 'ok', pdf, qa: ok.data.qa };
    }
    const failed = qaFailedSchema.safeParse(json);
    if (failed.success) return { status: 'qa_failed', qa: failed.data.qa };
    throw new PdfTransientError('serviço de PDF: resposta fora do formato');
  }
}
