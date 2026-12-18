import type { INestApplicationContext } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { AuditService } from '../modules/audit/index.js';
import { Db } from '../platform/db/index.js';
import type { CliCommand } from './command.js';

// 5 anos. Desde a migração 030 o gatilho audit_log_guard deixa apagar com 6 meses, e o trabalho diário ops.retention apaga a auditoria
// com mais de RETENTION_AUDIT_MONTHS (6 meses). Este comando continua só para o operador apagar o que tiver passado de 5 anos.
export const MIN_DAYS = 1825;
export const MAX_DAYS = 36500;
const BATCH = 5000;

// O expurgo atravessa todas as equipes e roda como evo_migrator (BYPASSRLS): a equipe do contexto não filtra nada.
// Db.transaction exige alguma equipe, então usamos um id sem equipe real, só para abrir a transação.
const asOperator = <T>(db: Db, fn: () => Promise<T>): Promise<T> => db.asTenant(randomUUID(), () => db.transaction(fn));

// O corte de 5 anos (`now() - interval '5 years'`) pode ter 1826 dias (ano bissexto).
// O corte efetivo é o mais antigo dos dois (LEAST): o comando nunca apaga linha com menos de 5 anos.
export async function countOlder(db: Db, days: number): Promise<number> {
  const r = await asOperator(db, () =>
    db.client().$queryRaw<{ n: bigint }[]>`
      SELECT count(*)::bigint AS n FROM audit_log
      WHERE occurred_at < LEAST(now() - make_interval(days => ${days}::int), now() - interval '5 years')`,
  );
  return Number(r[0]!.n);
}

/**
 * Apaga em lotes de 5.000, uma transação por lote. Só o papel evo_migrator passa pelo gatilho.
 * `progress.deleted` acompanha o total já gravado: se um lote falha, quem chamou ainda sabe quantas linhas saíram.
 */
export async function purgeOlder(db: Db, days: number, progress: { deleted: number } = { deleted: 0 }): Promise<number> {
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
    progress.deleted = total;
    if (n < BATCH) return total;
  }
}

const USAGE = 'Uso: audit:purge --older-than-days <1825 a 36500> [--confirm]';

/**
 * Sem `--confirm` (ou com `--dry-run`), só conta e imprime. Com `--confirm`, apaga e grava a ação `audit.purge`
 * (operador, `tenant_id` nulo, papel evo_ops por `Db.globalTransaction`) com os dias de corte e a quantidade apagada.
 * Antes de apagar, confere que a transação do operador abre: sem OPS_DATABASE_URL, nada é apagado.
 */
export const auditPurge: CliCommand = {
  name: 'audit:purge',
  description: 'Conta as linhas de audit_log mais antigas que N dias (--older-than-days, mínimo 1825). Com --confirm, apaga e registra a ação audit.purge.',
  role: 'migrator',
  async run(args: string[], app: INestApplicationContext): Promise<number> {
    let days: number;
    let confirm: boolean;
    try {
      const { values } = parseArgs({
        args,
        options: { 'older-than-days': { type: 'string' }, confirm: { type: 'boolean' }, 'dry-run': { type: 'boolean' } },
        allowPositionals: false,
        strict: true,
      });
      const raw = values['older-than-days'];
      if (raw === undefined || !/^\d+$/.test(raw)) throw new Error('uso');
      days = Number(raw);
      confirm = values.confirm === true && values['dry-run'] !== true;
    } catch {
      console.error(USAGE);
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
    if (!confirm) {
      console.log(`Apagaria ${await countOlder(db, days)} linhas. Nada foi apagado. Para apagar, repita com --confirm.`);
      return 0;
    }
    const audit = app.get(AuditService);
    await db.globalTransaction(async () => undefined); // sem o papel evo_ops não há como registrar: para antes de apagar
    const progress = { deleted: 0 };
    try {
      await purgeOlder(db, days, progress);
    } finally {
      // grava também quando um lote falha no meio: os lotes anteriores já saíram
      await db.globalTransaction(() =>
        audit.record('audit.purge', { actor: { kind: 'operator' }, meta: { olderThanDays: days, deleted: progress.deleted } }),
      );
    }
    console.log(`Apagou ${progress.deleted} linhas.`);
    return 0;
  },
};
