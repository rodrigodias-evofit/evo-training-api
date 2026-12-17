import type { INestApplicationContext } from '@nestjs/common';
import { TeamNameTakenError, TeamsService } from '../modules/teams/index.js';
import { AppError } from '../platform/errors/index.js';
import { parseFlags } from './args.js';
import type { CliCommand } from './command.js';

/** `team:create --name "<nome>" --admin-email <e-mail>`. Nunca imprime o token. */
export const teamCreate: CliCommand = {
  name: 'team:create',
  description: 'Cria uma equipe e envia o convite do primeiro administrador (--name, --admin-email)',
  role: 'app',
  async run(args: string[], app: INestApplicationContext): Promise<number> {
    let flags: ReturnType<typeof parseFlags<'name' | 'admin-email'>>;
    try {
      flags = parseFlags(args, ['name', 'admin-email'] as const);
    } catch {
      console.error('Uso: team:create --name "<nome>" --admin-email <e-mail>');
      return 2;
    }
    if (!flags.name || !flags['admin-email']) {
      console.error('Uso: team:create --name "<nome>" --admin-email <e-mail>');
      return 2;
    }
    try {
      const r = await app.get(TeamsService).createTeam(flags.name, flags['admin-email']);
      console.log(`Equipe criada: ${r.name}`);
      console.log(`Código da equipe: ${r.tenantId}`);
      if (r.mailFailed) {
        console.error(`O e-mail do convite não saiu. Envie outro: team:invite-admin --team ${r.tenantId} --admin-email <e-mail>`);
        return 1;
      }
      if (r.mail && r.mail.location) console.log(`E-mail gravado em: ${r.mail.location}`);
      return 0;
    } catch (e) {
      if (e instanceof TeamNameTakenError) {
        console.error('Nome de equipe já em uso.');
        return 1;
      }
      if (e instanceof AppError) {
        console.error(`Não foi possível criar a equipe (${e.code}).`);
        return 1;
      }
      throw e;
    }
  },
};
