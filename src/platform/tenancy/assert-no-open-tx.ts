import { als } from './context.js';

export class OpenTxDuringExternalCall extends Error {
  readonly code = 'TX_OPEN_DURING_EXTERNAL_CALL';
  constructor() {
    super('chamada externa com transação aberta');
  }
}

/** Chamada por AiGateway, PdfClient, ObjectStore e MailSender antes de enviar. */
export function assertNoOpenTx(nodeEnv: string, warn?: (code: string) => void): void {
  if (!als.getStore()?.inTx) return;
  if (nodeEnv === 'production') {
    warn?.('TX_OPEN_DURING_EXTERNAL_CALL');
    return;
  }
  throw new OpenTxDuringExternalCall();
}
