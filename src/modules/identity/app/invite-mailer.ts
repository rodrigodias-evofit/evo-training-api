import { Inject, Injectable } from '@nestjs/common';
import { ENV } from '../../../platform/config/config.module.js';
import type { Env } from '../../../platform/config/config.schema.js';
import { AppError } from '../../../platform/errors/index.js';
import { MAIL_SENDER, type MailReceipt, type MailSender } from '../../../platform/mail/index.js';
import { mailTexts } from './mail-texts.pt-BR.js';

/** Envia os e-mails com token. Sempre fora de transação (o FileMailSender recusa com transação aberta). */
@Injectable()
export class InviteMailer {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
  ) {}

  /** Falha do envio: 502 MAIL_FAILED. O convite já está gravado e o administrador reenvia. */
  async send(teamName: string, email: string, token: string): Promise<MailReceipt | void> {
    try {
      return await this.mail.send({
        to: email,
        subject: mailTexts.invite.subject(teamName),
        text: mailTexts.invite.body(teamName, this.env.WEB_BASE_URL, token),
      });
    } catch (e) {
      if ((e as { code?: string })?.code === 'TX_OPEN_DURING_EXTERNAL_CALL') throw e; // erro de programa, não de envio
      throw new AppError('MAIL_FAILED', 502);
    }
  }

  async sendReset(email: string, token: string): Promise<void> {
    await this.mail.send({ to: email, subject: mailTexts.reset.subject, text: mailTexts.reset.body(this.env.WEB_BASE_URL, token) });
  }
}
