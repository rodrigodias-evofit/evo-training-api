import { Db } from '../platform/db/index.js';

/** Apaga as chaves de bloqueio com mais de 7 dias sem bloqueio vigente. Papel evo_ops, sem equipe. */
export async function throttlePurge(db: Db): Promise<number> {
  return db.globalTransaction(() =>
    db.client().$executeRaw`
      DELETE FROM login_throttle
      WHERE updated_at < now() - interval '7 days' AND (locked_until IS NULL OR locked_until < now())`,
  );
}
