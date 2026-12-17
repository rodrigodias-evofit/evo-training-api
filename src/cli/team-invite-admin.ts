import type { INestApplicationContext } from '@nestjs/common';
import { TeamsService } from '../modules/teams/index.js';
import { AppError } from '../platform/errors/index.js';
import { parseFlags } from './args.js';
import type { CliCommand } from './command.js';

const USAGE = 'Uso: team:invite-admin --team <código da equipe> --admin-email <e-mail>';

/** Novo convite de administrador para uma equipe que já existe: o primeiro e-mail falhou ou o convite venceu. Nunca imprime o token. */
export const teamInviteAdmin: CliCommand = {
  name: 'team:invite-admin',
  description: 'Envia um novo convite de administrador para uma equipe que já existe (--team, --admin-email)',
  role: 'app',
  async run(args: string[], app: INestApplicationContext): Promise<number> {
    let flags: ReturnType<typeof parseFlags<'team' | 'admin-email'>>;
    try {
      flags = parseFlags(args, ['team', 'admin-email'] as const);
    } catch {
      console.error(USAGE);
      return 2;
    }
    if (!flags.team || !flags['admin-email']) {
      console.error(USAGE);
      return 2;
    }
    try {
      const r = await app.get(TeamsService).inviteAdmin(flags.team, flags['admin-email']);
      console.log(`Convite enviado para a equipe: ${r.name}`);
      if (r.mail && r.mail.location) console.log(`E-mail gravado em: ${r.mail.location}`);
      return 0;
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      console.error(e.code === 'NOT_FOUND' ? 'Equipe não encontrada.' : `Não foi possível enviar o convite (${e.code}).`);
      return 1;
    }
  },
};
