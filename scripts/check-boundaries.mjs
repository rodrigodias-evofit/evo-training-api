#!/usr/bin/env node
// Regras BR-1 a BR-7 de D-2. Uso: node scripts/check-boundaries.mjs [--root <pasta>]
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const rootArg = process.argv.indexOf('--root');
const ROOT = resolve(rootArg > 0 ? process.argv[rootArg + 1] : new URL('..', import.meta.url).pathname);
const SRC = join(ROOT, 'src');
const ALLOWED = {
  identity: ['audit'], teams: ['identity', 'audit', 'ai'], access: ['audit'],
  athletes: ['access', 'catalog', 'audit'], catalog: ['audit'], ai: ['features', 'audit'],
  weeks: ['ai', 'athletes', 'catalog', 'access', 'pdf', 'audit'],
  training: ['weeks', 'access', 'athletes', 'audit'], wods: ['catalog', 'access', 'pdf', 'audit'],
  pdf: ['audit'], nutrition: ['access', 'media', 'ai', 'features', 'audit'],
  body: ['access', 'media', 'audit'], media: [], privacy: ['access', 'audit'], audit: [], features: ['audit'],
};
const violations = [];
const edges = new Map();
const add = (file, rule, msg) => violations.push(`${relative(ROOT, file)}: ${rule} ${msg}`);

function* walk(dir) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === 'generated') continue; // cliente Prisma gerado: não é código do projeto
      yield* walk(p);
    } else if (/\.(ts|mjs)$/.test(name) && !name.endsWith('.d.ts')) yield p;
  }
}
const zoneOf = (abs) => {
  const rel = relative(SRC, abs).split(sep);
  if (rel[0] === 'modules') return { kind: 'module', name: rel[1], inner: rel.slice(2).join('/') };
  if (rel[0] === 'platform') return { kind: 'platform' };
  if (rel[0] === 'method') return { kind: 'method' };
  return { kind: rel[0] === 'cli' ? 'cli' : 'other' };
};
const importRe = /(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

for (const file of walk(SRC)) {
  const src = readFileSync(file, 'utf8');
  const zone = zoneOf(file);
  const isRepo = file.endsWith('.repository.ts');
  const isClient = file.endsWith('.client.ts');
  for (const m of src.matchAll(importRe)) {
    const spec = m[1] ?? m[2];
    if (spec.includes('generated/prisma') && !(zone.kind === 'platform' && file.includes(`${sep}platform${sep}db${sep}`)) && !isRepo)
      add(file, 'BR-5', `importa o cliente Prisma gerado: ${spec}`);
    if (zone.kind === 'method' && (/^@nestjs|^@prisma|^node:(fs|net|http|https)|^pg$/.test(spec)))
      add(file, 'BR-3', `método importa ${spec}`);
    if (!spec.startsWith('.')) continue;
    const target = resolve(dirname(file), spec.replace(/\.js$/, '.ts'));
    const tz = zoneOf(target);
    if (zone.kind === 'method' && tz.kind !== 'method') add(file, 'BR-3', `método importa fora de src/method: ${spec}`);
    if (zone.kind === 'platform' && tz.kind === 'module') add(file, 'BR-4', `platform importa módulo: ${spec}`);
    if (zone.kind === 'module' && tz.kind === 'module' && tz.name !== zone.name) {
      if (tz.inner !== 'index.ts') add(file, 'BR-1', `import de interior de outro módulo: ${spec}`);
      if (!(ALLOWED[zone.name] ?? []).includes(tz.name)) add(file, 'BR-2', `${zone.name} não pode importar ${tz.name}`);
      (edges.get(zone.name) ?? edges.set(zone.name, new Set()).get(zone.name)).add(tz.name);
    }
  }
  if (zone.kind === 'method' && /Date\.now\(|new Date\(\)|\bfetch\(/.test(src)) add(file, 'BR-3', 'relógio global ou rede no método');
  if (/\bfetch\(/.test(src) && !(isClient || zone.kind === 'platform')) add(file, 'BR-6', 'chamada de rede fora de *.client.ts e platform');
  if (/\.asTenant\(/.test(src) && !(zone.kind === 'platform' || zone.kind === 'cli' || /\.spec\.ts$/.test(file)))
    add(file, 'BR-7', 'asTenant fora de platform, cli e test');
  if (/\.globalTransaction\(/.test(src) &&
      !(zone.kind === 'cli' || file.includes(`${sep}platform${sep}db${sep}`) || /\.spec\.ts$/.test(file)))
    add(file, 'BR-7', 'globalTransaction fora de src/cli, platform/db e test');
  if (/gate_user_by_email|gate_active_tenants/.test(src) &&
      !(file.includes(`${sep}platform${sep}db${sep}gate.ts`) || (zone.kind === 'module' && zone.name === 'identity')))
    add(file, 'BR-7', 'função de porta fora de identity e platform/db/gate.ts');
  // HIST-ET-023 (L-62): a foto decifrada para a exportação só sai por `media` e `privacy`.
  if (/\.readForOwnExport\(/.test(src) && !(zone.kind === 'module' && (zone.name === 'media' || zone.name === 'privacy')) && !/\.spec\.ts$/.test(file))
    add(file, 'BR-8', 'readForOwnExport fora de media e privacy');
}
// ciclos (BR-2)
const state = new Map();
const dfs = (n, path) => {
  if (state.get(n) === 1) { violations.push(`BR-2 ciclo: ${[...path, n].join(' -> ')}`); return; }
  if (state.get(n) === 2) return;
  state.set(n, 1);
  for (const t of edges.get(n) ?? []) dfs(t, [...path, n]);
  state.set(n, 2);
};
for (const n of edges.keys()) dfs(n, []);

if (violations.length) { console.error(violations.join('\n')); process.exit(1); }
console.log('check-boundaries: ok');
