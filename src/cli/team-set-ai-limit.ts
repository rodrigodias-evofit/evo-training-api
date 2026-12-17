import type { INestApplicationContext } from '@nestjs/common';
import { AiBudgetService } from '../modules/ai/index.js';
import { AuditService } from '../modules/audit/index.js';
import { Db } from '../platform/db/index.js';
import { parseFlags } from './args.js';
import type { CliCommand } from './command.js';

const USAGE = 'Uso: team:set-ai-limit --team <código da equipe> --usd <valor entre 0 e 10000>';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Muda o teto mensal de IA da equipe e o do período corrente. Roda com o papel `app` dentro da equipe (Db.asTenant): nunca com `evo_ops`. */
export const teamSetAiLimit: CliCommand = {
  name: 'team:set-ai-limit',
  description: 'Muda o limite mensal de IA de uma equipe, em dólares (--team, --usd)',
  role: 'app',
  async run(args: string[], app: INestApplicationContext): Promise<number> {
    let flags: ReturnType<typeof parseFlags<'team' | 'usd'>>;
    try {
      flags = parseFlags(args, ['team', 'usd'] as const);
    } catch {
      console.error(USAGE);
      return 2;
    }
    const usd = flags.usd !== undefined && /^[0-9]+(\.[0-9]+)?$/.test(flags.usd) ? Number(flags.usd) : NaN;
    if (!flags.team || !UUID.test(flags.team) || !Number.isFinite(usd) || usd < 0 || usd > 10000) {
      console.error(USAGE);
      return 2;
    }
    const db = app.get(Db);
    const budget = app.get(AiBudgetService);
    const audit = app.get(AuditService);
    const found = await db.asTenant(flags.team, () =>
      db.transaction(async () => {
        const ok = await budget.setTeamLimit(flags.team!, usd);
        if (ok) await audit.record('team.update', { objectType: 'team', objectId: flags.team, meta: { fields: ['ai_limit_micro'] }, actor: { kind: 'operator' } });
        return ok;
      }),
    );
    if (!found) {
      console.error('Equipe não encontrada.');
      return 1;
    }
    console.log(`Limite de IA da equipe ${flags.team}: US$ ${usd.toFixed(2)} por mês.`);
    return 0;
  },
};
