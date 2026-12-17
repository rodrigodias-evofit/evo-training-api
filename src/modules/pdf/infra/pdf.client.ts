import { z } from 'zod';

// Cliente do serviço de PDF (HIST-ET-017, L-40). Só `*.client.ts` e `platform` fazem chamada de rede (BR-6).
export type PdfKind = 'week' | 'wod';

export const pdfQaSchema = z.object({
  ok: z.boolean(),
  pages: z.number().int().min(0),
  links: z.object({ expected: z.number().int().min(0), actual: z.number().int().min(0), with_entities: z.number().int().min(0) }),
  slack: z.array(z.object({ page: z.number().int(), mm: z.number() })),
  movement_lines: z.array(z.object({ page: z.number().int(), rows: z.number().int() })),
  theme: z.object({ accent_hex: z.string(), fallback: z.boolean(), text_on_accent: z.number(), accent_on_background: z.number() }),
  problems: z.array(z.object({ code: z.string(), page: z.number().int().nullable(), detail: z.string() })),
});
export type PdfQa = z.infer<typeof pdfQaSchema>;

export type PdfRenderResult =
  | { status: 'ok'; pdf: Buffer; qa: PdfQa }
  | { status: 'qa_failed'; qa: PdfQa };

export interface PdfClient {
  /** Fora de transação (assertNoOpenTx). `body` é o corpo do contrato pdf-render.v1; ele nunca vai para registro nem para erro. */
  render(kind: PdfKind, body: unknown, ctx: { requestId: string; timeoutMs: number }): Promise<PdfRenderResult>;
}

/** Falha que pode passar sozinha: rede, tempo esgotado, 5xx, 503 (ocupado), 401 e resposta fora do formato. A fila tenta de novo. */
export class PdfTransientError extends Error {}
/** Falha que repetir não resolve: 422 (corpo recusado ou grande demais), 501 e outro 4xx. O artefato vira `failed` sem nova tentativa. */
export class PdfPermanentError extends Error {}

export const PDF_CLIENT = Symbol('PDF_CLIENT');
