import type { CliCommand } from './command.js';
import { auditPurge } from './audit-purge.js';
import { catalogImport } from './catalog-import.js';
import { flagSet } from './flag-set.js';
import { healthDecryptRollback, healthEncryptBackfill } from './health-text.js';
import { keysRewrap } from './keys-rewrap.js';
import { teamCreate } from './team-create.js';
import { teamInviteAdmin } from './team-invite-admin.js';
import { teamSetAiLimit } from './team-set-ai-limit.js';
import { throttlePurgeCommand } from './throttle-purge.js';

/** Cada história que cria comando de operador acrescenta uma linha no fim. */
export const commands: CliCommand[] = [throttlePurgeCommand, teamCreate, teamInviteAdmin, auditPurge, catalogImport, flagSet, teamSetAiLimit, keysRewrap, healthEncryptBackfill, healthDecryptRollback];
