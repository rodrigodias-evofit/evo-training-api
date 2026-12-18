/** A HIST-ET-022 troca a implementação. Chamada dentro da transação da publicação. */
export interface WodPdfRequestPort {
  requestOnPublish(wodId: string): Promise<void>;
}
export const WOD_PDF_REQUEST = Symbol('WOD_PDF_REQUEST');
export class NoopWodPdfRequester implements WodPdfRequestPort {
  async requestOnPublish(): Promise<void> {}
}
