import { Global, Module } from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/config.schema.js';
import { FileMailSender } from './file-mail-sender.js';
import { MAIL_SENDER, type MailSender } from './mail.js';

@Global()
@Module({
  providers: [
    {
      provide: MAIL_SENDER,
      inject: [ENV],
      useFactory: (env: Env): MailSender => {
        if (env.MAIL_DRIVER === 'smtp') throw new Error('MAIL_DRIVER=smtp não implementado'); // produção fica bloqueada até haver fornecedor
        return new FileMailSender(env.NODE_ENV, env.MAIL_DIR);
      },
    },
  ],
  exports: [MAIL_SENDER],
})
export class MailModule {}
