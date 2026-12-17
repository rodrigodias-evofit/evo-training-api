import { assertNoOpenTx } from '../../../platform/tenancy/index.js';
import { PdfPermanentError, PdfTransientError, type PdfClient, type PdfKind, type PdfQa, type PdfRenderResult } from './pdf.client.js';

export type FakePdfScenario = 'ok' | 'qa_failed' | 'failed' | 'transient';

/** Bytes fixos de um PDF mínimo, para os testes conferirem SHA-256 e tamanho. */
export const FAKE_PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');

interface Expected { pages?: number; links?: number }

/** PDF_DRIVER=fake. Serve `week` e `wod`; para `wod` o relatório sempre tem 1 página. */
export class FakePdfClient implements PdfClient {
  private scenario: FakePdfScenario = 'ok';
  private transientCalls = 0;
  /** Cada chamada: o tipo e o id do pedido (o corpo não é guardado). */
  readonly calls: Array<{ kind: PdfKind; requestId: string }> = [];
  constructor(private readonly deps: { nodeEnv: string; warn?: (code: string) => void } = { nodeEnv: 'test' }) {}

  setScenario(s: FakePdfScenario): void {
    this.scenario = s;
    this.transientCalls = 0;
  }

  async render(kind: PdfKind, body: unknown, ctx: { requestId: string; timeoutMs: number }): Promise<PdfRenderResult> {
    assertNoOpenTx(this.deps.nodeEnv, this.deps.warn);
    this.calls.push({ kind, requestId: ctx.requestId });
    switch (this.scenario) {
      case 'failed':
        throw new PdfPermanentError('serviço de PDF falso: 422 INVALID_PAYLOAD');
      case 'transient':
        if (++this.transientCalls <= 2) throw new PdfTransientError('serviço de PDF falso: 503 BUSY');
        return { status: 'ok', pdf: FAKE_PDF_BYTES, qa: this.qa(kind, body, true) };
      case 'qa_failed':
        return { status: 'qa_failed', qa: this.qa(kind, body, false) };
      default:
        return { status: 'ok', pdf: FAKE_PDF_BYTES, qa: this.qa(kind, body, true) };
    }
  }

  /** O relatório segue `body.expected`: páginas e links do relatório são os esperados. */
  private qa(kind: PdfKind, body: unknown, ok: boolean): PdfQa {
    const exp = ((body as { expected?: Expected } | null)?.expected ?? {}) as Expected;
    const pages = kind === 'wod' ? 1 : (exp.pages ?? 1);
    const links = exp.links ?? 0;
    const accent = (body as { theme?: { accent_hex?: string | null } } | null)?.theme?.accent_hex;
    return {
      ok,
      pages,
      links: { expected: links, actual: links, with_entities: 0 },
      slack: [],
      movement_lines: [],
      theme: { accent_hex: accent ?? '#6B7280', fallback: !accent, text_on_accent: 4.83, accent_on_background: 3.93 },
      problems: ok ? [] : [{ code: 'LINES_OVER_LIMIT', page: 3, detail: '17 linhas; o máximo é 13' }],
    };
  }
}
