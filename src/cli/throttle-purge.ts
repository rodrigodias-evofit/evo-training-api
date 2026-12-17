import type { INestApplicationContext } from '@nestjs/common';
import { Db } from '../platform/db/index.js';
import type { CliCommand } from './command.js';

/** Apaga as chaves de bloqueio com mais de 7 dias sem bloqueio vigente. Papel evo_ops, sem equipe. */
export async function throttlePurge(db: Db): Promise<number> {
  return db.globalTransaction(() =>
    db.client().$executeRaw`
      DELETE FROM login_throttle
      WHERE updated_at < now() - interval '7 days' AND (locked_until IS NULL OR locked_until < now())`,
  );
}

export const throttlePurgeCommand: CliCommand = {
  name: 'throttle:purge',
  description: 'Apaga bloqueios de login antigos',
  role: 'ops',
  async run(_args: string[], app: INestApplicationContext): Promise<number> {
    console.log(`Apagou ${await throttlePurge(app.get(Db))} linhas.`);
    return 0;
  },
};
