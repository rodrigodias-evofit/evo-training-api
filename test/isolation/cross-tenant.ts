// Verificações genéricas, guiadas pelo registro (tenantCol, pk, mode). Nunca usam `id` nem `tenant_id` fixos.
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { TableEntry } from '../../src/platform/db/table-registry.js';
import type { Db } from '../../src/platform/db/db.js';

const ident = (s: string) => {
  if (!/^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/.test(s)) throw new Error(`identificador suspeito: ${s}`);
  return s.split('.').map((p) => `"${p}"`).join('.');
};
const col = (s: string) => ident(s);

export interface CrossResult {
  table: string;
  problems: string[];
}

const isPermissionDenied = (e: unknown) => /42501|permission denied|é só de acréscimo/.test(`${(e as Error)?.message} ${JSON.stringify((e as { meta?: unknown })?.meta ?? {})}`);

/**
 * Pressupõe ao menos uma linha da equipe `owner` na tabela. Com o contexto de outra equipe:
 * SELECT devolve 0, UPDATE e DELETE afetam 0 linhas (em `append` e `read` também vale o erro 42501),
 * e sem contexto o SELECT devolve 0. Devolve a lista de problemas (vazia = passa).
 */
export async function crossTenantProblems(entry: TableEntry, admin: pg.Client, db: Db, owner: string): Promise<CrossResult> {
  const problems: string[] = [];
  if (!entry.tenantCol) return { table: entry.name, problems };
  const t = ident(entry.name);
  const tc = col(entry.tenantCol);
  const other = randomUUID();
  const row = (await admin.query(`SELECT ${entry.pk.map(col).join(', ')} FROM ${t} WHERE ${tc} = $1 LIMIT 1`, [owner])).rows[0];
  if (!row) return { table: entry.name, problems: ['sem linha da equipe dona para testar'] };
  const where = entry.pk.map((p, i) => `${col(p)} = $${i + 1}`).join(' AND ');
  const vals = entry.pk.map((p) => row[p]);
  const asOther = <T>(fn: () => Promise<T>) => db.asTenant(other, () => db.transaction(fn));

  const sel = await asOther(() => db.client().$queryRawUnsafe<unknown[]>(`SELECT 1 FROM ${t} WHERE ${where}`, ...vals));
  if (sel.length !== 0) problems.push(`SELECT cruzado devolveu ${sel.length} linha(s)`);

  for (const [label, sql] of [
    ['UPDATE', `UPDATE ${t} SET ${tc} = ${tc} WHERE ${where}`],
    ['DELETE', `DELETE FROM ${t} WHERE ${where}`],
  ] as const) {
    try {
      const n = await asOther(() => db.client().$executeRawUnsafe(sql, ...vals));
      if (n !== 0) problems.push(`${label} cruzado afetou ${n} linha(s)`);
    } catch (e) {
      // Negar o privilégio (42501) também isola: vale em qualquer modo (por exemplo, `users` e `teams` sem DELETE para app).
      const tolerated = isPermissionDenied(e);
      if (!tolerated) problems.push(`${label} cruzado falhou de forma inesperada: ${(e as Error).message.slice(0, 80)}`);
    }
  }

  const stillThere = await admin.query(`SELECT 1 FROM ${t} WHERE ${where}`, vals);
  if (stillThere.rowCount !== 1) problems.push('a linha da equipe dona mudou ou sumiu');

  return { table: entry.name, problems };
}

/** Tabelas de `public` que não estão no registro nem na lista de exceções. */
export async function unregisteredTables(admin: pg.Client, known: Set<string>): Promise<string[]> {
  const r = await admin.query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`,
  );
  return r.rows.map((x) => x.table_name as string).filter((n) => !known.has(n));
}

/** Tabelas (nome qualificado) sem ENABLE, FORCE ou política. */
export async function tablesWithoutRls(admin: pg.Client, names: string[]): Promise<string[]> {
  const bad: string[] = [];
  for (const n of names) {
    const c = await admin.query(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = $1::regclass`, [n]);
    const bare = n.replace(/^.*\./, '');
    const schema = n.includes('.') ? n.split('.')[0] : 'public';
    const p = await admin.query('SELECT 1 FROM pg_policies WHERE schemaname = $1 AND tablename = $2', [schema, bare]);
    if (!c.rows[0]?.relrowsecurity || !c.rows[0]?.relforcerowsecurity || !p.rowCount) bad.push(n);
  }
  return bad;
}
