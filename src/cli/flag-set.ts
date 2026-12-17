import type { INestApplicationContext } from '@nestjs/common';
import { parseArgs } from 'node:util';
import { FeaturesService, FLAG_KEYS } from '../modules/features/index.js';
import { Db } from '../platform/db/index.js';
import type { FlagKey } from '../platform/features/index.js';
import type { CliCommand } from './command.js';

const USAGE = 'Uso: flag:set --key real_photo_ai|body_fat_estimate --on|--off';

/** Liga ou desliga uma chave geral. Papel evo_ops, sem equipe: o papel app não tem UPDATE em feature_flags. */
export const flagSet: CliCommand = {
  name: 'flag:set',
  description: 'Liga ou desliga uma chave geral (--key real_photo_ai|body_fat_estimate, --on ou --off)',
  role: 'ops',
  async run(args: string[], app: INestApplicationContext): Promise<number> {
    let values: { key?: string; on?: boolean; off?: boolean };
    try {
      ({ values } = parseArgs({
        args,
        options: { key: { type: 'string' }, on: { type: 'boolean' }, off: { type: 'boolean' } },
        allowPositionals: false,
        strict: true,
      }));
    } catch {
      console.error(USAGE);
      return 2;
    }
    const key = values.key as FlagKey | undefined;
    if (!key || !FLAG_KEYS.includes(key)) {
      console.error(`Chave inválida. ${USAGE}`);
      return 2;
    }
    if (values.on === values.off || (values.on !== true && values.off !== true)) {
      console.error(`Use exatamente uma das opções --on ou --off. ${USAGE}`);
      return 2;
    }
    const enabled = values.on === true;
    const features = app.get(FeaturesService);
    await app.get(Db).globalTransaction(() => features.setFlag(key, enabled, 'cli:flag:set'));
    console.log(`Chave ${key} ${enabled ? 'ligada' : 'desligada'}.`);
    return 0;
  },
};
