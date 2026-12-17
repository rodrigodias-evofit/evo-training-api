#!/usr/bin/env node
// Procura segredos no repositório. Imprime só `arquivo:linha`, nunca o trecho achado.
// Uso: node scripts/scan-secrets.mjs [--root <pasta>]
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const rootArg = process.argv.indexOf('--root');
const ROOT = resolve(rootArg > 0 ? process.argv[rootArg + 1] : new URL('..', import.meta.url).pathname);
const SKIP = new Set(['node_modules', 'dist', '.dev', '.git', 'generated', 'coverage']);

function files() {
  if (rootArg < 0 && existsSync(join(ROOT, '.git'))) {
    try {
      const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' });
      const list = out.split('\n').filter(Boolean);
      if (list.length) return list.filter((f) => existsSync(join(ROOT, f)));
    } catch { /* sem git: percorre a árvore */ }
  }
  const acc = [];
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      if (SKIP.has(n)) continue;
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else acc.push(relative(ROOT, p));
    }
  };
  walk(ROOT);
  return acc;
}

const strong = [
  /sk-or-v1-[A-Za-z0-9]{20,}/,
  /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /AKIA[0-9A-Z]{16}/,
  /gh[pous]_[A-Za-z0-9]{30,}/,
];
// Atribuição com valor literal. Valor que começa com $ (variável ou substituição de comando) não é segredo escrito.
const assign = /(PASSWORD|SECRET|API_KEY|TOKEN)\s*=\s*["']?(?!\$)[^\s#"']{8,}/;
const binary = /\.(png|jpe?g|gif|ico|woff2?|pdf|lock)$/i;

let found = 0;
for (const f of files()) {
  if (binary.test(f) || f === 'yarn.lock') continue;
  let text;
  try { text = readFileSync(join(ROOT, f), 'utf8'); } catch { continue; }
  const skipAssign = f === '.env.example' || f.startsWith('test/') || f.startsWith('scripts/__tests__/');
  text.split('\n').forEach((line, i) => {
    if (strong.some((r) => r.test(line)) || (!skipAssign && assign.test(line))) {
      console.error(`${f}:${i + 1}`);
      found++;
    }
  });
}
if (found) process.exit(1);
console.log('scan-secrets: ok');
