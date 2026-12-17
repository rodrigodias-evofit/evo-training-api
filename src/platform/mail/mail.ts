export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}
/** `location` só existe no driver de arquivo (caminho do .eml); o comando de operador o mostra. Nunca é o token. */
export interface MailReceipt {
  location?: string;
}
export const MAIL_SENDER = Symbol('MAIL_SENDER');
export interface MailSender {
  send(msg: MailMessage): Promise<MailReceipt | void>;
}
