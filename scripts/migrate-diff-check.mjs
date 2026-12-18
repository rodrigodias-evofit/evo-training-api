#!/usr/bin/env node
// Prova que o SQL manual e o esquema Prisma batem (T-5, L-38).
// Cria banco limpo, aplica as migrações com evo_migrator e roda `prisma migrate diff`.
// Cada diferença precisa estar em scripts/migrate-diff.allow.json (por NOME). Entrada velha também reprova.
// NÃO chama `heavy`: já roda dentro da fila.
// Uso: node scripts/migrate-diff-check.mjs [--diff-file <sql> --allow <json>]   (modo sem banco, usado nos testes)
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { dropDatabase } from './lib/drop-db.mjs';

const root = new URL('..', import.meta.url).pathname;

/** Extrai (nome, instrução) de cada diferença do script gerado pelo Prisma. */
export function parseDiff(text) {
  const out = [];
  const statements = text.split(/;\s*(?:\n|$)/).map((s) => s.replace(/^(\s*--.*\n)+/gm, '').trim()).filter(Boolean);
  for (const s of statements) {
    const q = (re) => s.match(re)?.[1];
    const name =
      q(/^(?:CREATE|DROP)\s+(?:UNIQUE\s+)?INDEX\s+(?:IF EXISTS\s+)?"([^"]+)"/i) ??
      q(/CONSTRAINT\s+"([^"]+)"/i) ??
      q(/^(?:CREATE|DROP)\s+TABLE\s+(?:IF EXISTS\s+)?"([^"]+)"/i) ??
      q(/^ALTER TABLE\s+"([^"]+)"/i) ??
      s.slice(0, 80).replace(/\s+/g, ' ');
    out.push({ name, statement: s.split('\n')[0].slice(0, 120) });
  }
  return out;
}

/** Devolve a lista de problemas (vazia = passa). */
export function evaluate(diffText, allow) {
  const found = parseDiff(diffText);
  const allowed = new Set((allow.allowed ?? []).map((a) => a.name));
  const problems = [];
  for (const d of found) if (!allowed.has(d.name)) problems.push(`diferença fora da lista: ${d.name} (${d.statement})`);
  const names = new Set(found.map((d) => d.name));
  for (const a of allowed) if (!names.has(a)) problems.push(`entrada velha na lista (não aparece mais no diff): ${a}`);
  return problems;
}

function report(problems) {
  if (problems.length) { console.error(problems.join('\n')); process.exitCode = 1; return; }
  console.log('migrate-diff-check: ok');
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const allowFile = resolve(opt('--allow') ?? join(root, 'scripts', 'migrate-diff.allow.json'));
  const allow = JSON.parse(readFileSync(allowFile, 'utf8'));
  if (opt('--diff-file')) return report(evaluate(readFileSync(resolve(opt('--diff-file')), 'utf8'), allow));

  const { loadEnv, buildUrls, withDatabase } = await import('./lib/env.mjs');
  const pg = (await import('pg')).default;
  loadEnv();
  const base = buildUrls().MIGRATION_DATABASE_URL;
  if (!base) throw new Error('rode scripts/dev-up.sh antes');
  const name = `evo_diff_${randomBytes(4).toString('hex')}`;
  const admin = new pg.Client({ connectionString: base });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  const url = withDatabase(base, name);
  const prisma = [join(root, 'node_modules', 'prisma', 'build', 'index.js')];
  const env = { ...process.env, MIGRATION_DATABASE_URL: url };
  try {
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    await c.query('GRANT USAGE ON SCHEMA public TO app, evo_ops');
    await c.end();
    execFileSync(process.execPath, [...prisma, 'migrate', 'deploy'], { cwd: root, env, stdio: 'pipe' });
    const diff = execFileSync(process.execPath, [...prisma, 'migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema', '--script'],
      { cwd: root, env, encoding: 'utf8' });
    report(evaluate(diff, allow));
  } finally {
    await dropDatabase(admin, name);
    await admin.end();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
