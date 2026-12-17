#!/usr/bin/env node
// Toda migração que cria tabela com coluna tenant_id precisa chamar evo_enable_tenant_rls('<tabela>' ...) no mesmo arquivo.
// Exceção explícita no mesmo arquivo: -- evo:rls-exempt <tabela> <motivo>
// Uso: node scripts/check-rls.mjs [--dir <pasta de migrações>]
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
const dirArg = process.argv.indexOf('--dir');
const dir = dirArg > 0
  ? resolve(process.argv[dirArg + 1])
  : join(new URL('..', import.meta.url).pathname, 'prisma', 'migrations');
let bad = 0;
if (existsSync(dir)) for (const m of readdirSync(dir)) {
  const f = join(dir, m, 'migration.sql');
  if (!existsSync(f)) continue;
  const sql = readFileSync(f, 'utf8');
  for (const t of sql.matchAll(/CREATE TABLE\s+(?:IF NOT EXISTS\s+)?"?(\w+)"?\s*\(([\s\S]*?)\n\)\s*;/g)) {
    if (!/\btenant_id\b/.test(t[2])) continue;
    const ok = new RegExp(`evo_enable_tenant_rls\\(\\s*'(?:public\\.)?"?${t[1]}"?'`).test(sql)
            || new RegExp(`--\\s*evo:rls-exempt\\s+${t[1]}\\s+\\S+`).test(sql);
    if (!ok) { console.error(`${m}: tabela ${t[1]} tem tenant_id e não chama evo_enable_tenant_rls`); bad++; }
  }
}
process.exit(bad ? 1 : 0);
