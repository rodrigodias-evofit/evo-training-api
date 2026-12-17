import type { TxClient } from '../../../platform/db/index.js';

/**
 * Pede o PDF da semana na MESMA transação da aprovação (sem rede). A HIST-ET-017 troca a implementação por uma que grava `pdf_artifacts`
 * e enfileira `pdf.render`. `statusAfterRequest` diz o que a rota 56 devolve em `pdfStatus`; sem ele, vale `none`.
 */
export interface PdfRequestPort {
  readonly statusAfterRequest?: 'pending' | 'none';
  requestWeekPdf(tx: TxClient, input: { tenantId: string; versionId: string; requestId: string }): Promise<void>;
}
export const PDF_REQUESTER = Symbol('PDF_REQUESTER');
export type WeekApprovedEvent = { versionId: string; weekId: string; athleteId: string; tenantId: string };
