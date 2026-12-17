import type { INestApplicationContext } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { Db } from '../platform/db/index.js';
import type { CliCommand } from './command.js';

export const MIN_DAYS = 1825; // 5 anos: o mesmo limite do gatilho audit_log_guard
export const MAX_DAYS = 36500;
const BATCH = 5000;

// O expurgo atravessa todas as equipes e roda como evo_migrator (BYPASSRLS): a equipe do contexto não filtra nada.
// Db.transaction exige alguma equipe, então usamos um id sem equipe real, só para abrir a transação.
const asOperator = <T>(db: Db, fn: () => Promise<T>): Promise<T> => db.asTenant(randomUUID(), () => db.transaction(fn));

// O gatilho libera DELETE só abaixo de `now() - interval '5 years'`, que pode ter 1826 dias (ano bissexto).
// O corte efetivo é o mais antigo dos dois (LEAST), para que um lote nunca esbarre no gatilho.
export async function countOlder(db: Db, days: number): Promise<number> {
  const r = await asOperator(db, () =>
    db.client().$queryRaw<{ n: bigint }[]>`
      SELECT count(*)::bigint AS n FROM audit_log
      WHERE occurred_at < LEAST(now() - make_interval(days => ${days}::int), now() - interval '5 years')`,
  );
  return Number(r[0]!.n);
}

/** Apaga em lotes de 5.000, uma transação por lote. Só o papel evo_migrator passa pelo gatilho. */
export async function purgeOlder(db: Db, days: number): Promise<number> {
  let total = 0;
  for (;;) {
    const n = await asOperator(db, () =>
      db.client().$executeRaw`
        DELETE FROM audit_log WHERE id IN (
          SELECT id FROM audit_log
          WHERE occurred_at < LEAST(now() - make_interval(days => ${days}::int), now() - interval '5 years')
          ORDER BY occurred_at LIMIT ${BATCH}::int)`,
    );
    total += n;
    if (n < BATCH) return total;
  }
}

export const auditPurge: CliCommand = {
  name: 'audit:purge',
  description: 'Apaga linhas de audit_log mais antigas que N dias (--older-than-days, mínimo 1825). Use --dry-run para só contar.',
  role: 'migrator',
  async run(args: string[], app: INestApplicationContext): Promise<number> {
    let days: number;
    let dry: boolean;
    try {
      const { values } = parseArgs({ args, options: { 'older-than-days': { type: 'string' }, 'dry-run': { type: 'boolean' } }, allowPositionals: false, strict: true });
      const raw = values['older-than-days'];
      if (raw === undefined || !/^\d+$/.test(raw)) throw new Error('uso');
      days = Number(raw);
      dry = values['dry-run'] === true;
    } catch {
      console.error('Uso: audit:purge --older-than-days <1825 a 36500> [--dry-run]');
      return 2;
    }
    if (days < MIN_DAYS) {
      console.error('O mínimo é 1825 dias (5 anos).');
      return 2;
    }
    if (days > MAX_DAYS) {
      console.error('O máximo é 36500 dias.');
      return 2;
    }
    const db = app.get(Db);
    if (dry) {
      console.log(`Apagaria ${await countOlder(db, days)} linhas.`);
      return 0;
    }
    console.log(`Apagou ${await purgeOlder(db, days)} linhas.`);
    return 0;
  },
};
