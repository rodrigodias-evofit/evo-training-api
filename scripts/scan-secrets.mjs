#!/usr/bin/env node
// Procura segredos no repositório. Nunca imprime o trecho achado.
// Uso:
//   node scripts/scan-secrets.mjs [--root <pasta>]   árvore atual; imprime `arquivo:linha`
//   node scripts/scan-secrets.mjs --history [--root <pasta>]
//        histórico do repositório git da pasta de trabalho (ou de --root): linhas acrescentadas em `git log -p --all`;
//        imprime `tipo commit arquivo`, uma vez por combinação
//   node scripts/scan-secrets.mjs --self-test       cria um repositório descartável e confere os dois modos
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const argv = process.argv.slice(2);
const rootArg = argv.indexOf('--root');
const SKIP = new Set(['node_modules', 'dist', '.dev', '.git', 'generated', 'coverage']);

/** Padrões fortes: o nome é o tipo que sai na saída, nunca o valor. */
const STRONG = [
  ['openrouter_key', /sk-or-v1-[A-Za-z0-9]{20,}/],
  ['private_key', /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['aws_access_key', /AKIA[0-9A-Z]{16}/],
  ['github_token', /gh[pous]_[A-Za-z0-9]{30,}/],
];
// Atribuição com valor literal. Valor que começa com $ (variável ou substituição de comando) não é segredo escrito.
const ASSIGN = /(PASSWORD|SECRET|API_KEY|TOKEN)\s*=\s*["']?(?!\$)[^\s#"']{8,}/;
const BINARY = /\.(png|jpe?g|gif|ico|woff2?|pdf|lock)$/i;

const skipFile = (f) => BINARY.test(f) || f === 'yarn.lock';
const skipAssign = (f) => f === '.env.example' || f.startsWith('test/') || f.startsWith('scripts/__tests__/');

/** Tipo do segredo na linha, ou null. */
export function kindOf(file, line) {
  for (const [kind, re] of STRONG) if (re.test(line)) return kind;
  if (!skipAssign(file) && ASSIGN.test(line)) return 'literal_assignment';
  return null;
}

function treeFiles(root, useGit) {
  if (useGit && existsSync(join(root, '.git'))) {
    try {
      const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' });
      const list = out.split('\n').filter(Boolean);
      if (list.length) return list.filter((f) => existsSync(join(root, f)));
    } catch { /* sem git: percorre a árvore */ }
  }
  const acc = [];
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      if (SKIP.has(n)) continue;
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else acc.push(relative(root, p));
    }
  };
  walk(root);
  return acc;
}

/** Árvore atual: lista `arquivo:linha`. */
export function scanTree(root, useGit = true) {
  const hits = [];
  for (const f of treeFiles(root, useGit)) {
    if (skipFile(f)) continue;
    let text;
    try { text = readFileSync(join(root, f), 'utf8'); } catch { continue; }
    text.split('\n').forEach((line, i) => { if (kindOf(f, line)) hits.push(`${f}:${i + 1}`); });
  }
  return hits;
}

/**
 * Histórico: lê `git log -p --all` em fluxo (o histórico pode ser grande) e confere só as linhas acrescentadas.
 * Devolve `tipo commit arquivo` sem repetição. Commit com 12 caracteres.
 */
export async function scanHistory(cwd) {
  const git = spawn('git', ['-c', 'core.quotePath=false', 'log', '-p', '--all', '--no-color', '--no-ext-diff', '--format=commit %H'], {
    cwd, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let err = '';
  git.stderr.on('data', (d) => { err += d; });
  const done = new Promise((res) => git.on('close', res));
  const seen = new Set();
  const hits = [];
  let commit = '';
  let file = null;
  let prev = '';
  for await (const line of createInterface({ input: git.stdout, crlfDelay: Infinity })) {
    const header = prev.startsWith('--- ') && line.startsWith('+++ '); // cabeçalho do arquivo vem logo depois de `--- `
    prev = line;
    if (line.startsWith('commit ') && /^commit [0-9a-f]{40,64}$/.test(line)) { commit = line.slice(7, 19); file = null; continue; }
    if (header) { file = line === '+++ /dev/null' ? null : line.replace(/^\+\+\+ (b\/)?/, ''); continue; }
    if (!file || !line.startsWith('+') || skipFile(file)) continue;
    const kind = kindOf(file, line.slice(1));
    if (!kind) continue;
    const key = `${kind} ${commit} ${file}`;
    if (!seen.has(key)) { seen.add(key); hits.push(key); }
  }
  const code = await done;
  if (code !== 0) throw new Error(`git log falhou (código ${code}): ${err.split('\n')[0]}`);
  return hits;
}

/** Repositório descartável com um segredo de mentira que entra num commit e sai no seguinte. */
async function selfTest() {
  const d = mkdtempSync(join(tmpdir(), 'scan-secrets-'));
  const fail = (msg) => { throw new Error(`self-test: ${msg}`); };
  try {
    const g = (...a) => execFileSync('git', ['-c', 'user.name=Teste', '-c', 'user.email=teste@exemplo.test', '-c', 'commit.gpgsign=false', ...a], { cwd: d, stdio: 'pipe' });
    g('init', '-q');
    const fake = ['sk', 'or', 'v1', 'b'.repeat(30)].join('-'); // montado em partes: não é segredo real
    writeFileSync(join(d, 'config.ts'), `export const k = '${fake}';\n`);
    writeFileSync(join(d, 'run.sh'), 'DB_PASSWORD=$(openssl rand -hex 16)\n');
    g('add', '.');
    g('commit', '-q', '-m', 'com segredo');
    const first = g('rev-parse', 'HEAD').toString().trim().slice(0, 12);
    writeFileSync(join(d, 'config.ts'), 'export const k = process.env.K;\n');
    g('commit', '-q', '-am', 'tira o segredo');
    if (scanTree(d).length !== 0) fail('a árvore atual devia estar limpa');
    const hits = await scanHistory(d);
    if (JSON.stringify(hits) !== JSON.stringify([`openrouter_key ${first} config.ts`])) fail(`histórico achou ${JSON.stringify(hits)}`);
    if (hits.join('\n').includes('bbbb')) fail('a saída trouxe o valor');
    writeFileSync(join(d, 'ruim.sh'), ['API', 'KEY=valorliteral12345\n'].join('_')); // montado em partes, como acima
    if (JSON.stringify(scanTree(d)) !== JSON.stringify(['ruim.sh:1'])) fail('a árvore não achou a atribuição literal');
    console.log('scan-secrets --self-test: ok');
    return 0;
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}

async function main() {
  if (argv.includes('--self-test')) return selfTest();
  if (argv.includes('--history')) {
    const cwd = resolve(rootArg >= 0 ? argv[rootArg + 1] : process.cwd());
    const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' });
    if (top.status !== 0) {
      console.error('scan-secrets --history: a pasta não é um repositório git');
      return 2;
    }
    const hits = await scanHistory(cwd);
    for (const h of hits) console.error(h);
    if (hits.length) return 1;
    console.log('scan-secrets --history: ok');
    return 0;
  }
  const root = resolve(rootArg >= 0 ? argv[rootArg + 1] : new URL('..', import.meta.url).pathname);
  const hits = scanTree(root, rootArg < 0);
  for (const h of hits) console.error(h);
  if (hits.length) return 1;
  console.log('scan-secrets: ok');
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = await main();
