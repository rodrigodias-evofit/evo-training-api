import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { assertNoOpenTx } from '../tenancy/index.js';
import type { MailMessage, MailReceipt, MailSender } from './mail.js';

const noBreaks = (s: string, what: string): string => {
  if (/[\r\n]/.test(s)) throw new Error(`${what} com quebra de linha`); // evita injeção de cabeçalho
  return s;
};

/** Grava um .eml por mensagem (ambiente de desenvolvimento e teste). O arquivo é só do dono: o corpo traz o token. */
export class FileMailSender implements MailSender {
  constructor(
    private readonly nodeEnv: string,
    private readonly dir: string = './.dev/mail',
  ) {}

  async send(msg: MailMessage): Promise<MailReceipt> {
    assertNoOpenTx(this.nodeEnv); // e-mail nunca sai com transação aberta
    const dir = resolve(this.dir);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const stamp = new Date().toISOString().replace(/:/g, '-');
    const file = join(dir, `${stamp}-${randomUUID()}.eml`);
    const subject = `=?UTF-8?B?${Buffer.from(noBreaks(msg.subject, 'assunto'), 'utf8').toString('base64')}?=`;
    const body = [
      'From: no-reply@evo-training.invalid',
      `To: ${noBreaks(msg.to, 'destinatário')}`,
      `Subject: ${subject}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      '',
      msg.text,
      '',
    ].join('\r\n');
    await writeFile(file, body, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    return { location: file };
  }
}
