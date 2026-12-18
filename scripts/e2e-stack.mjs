#!/usr/bin/env node
// Pilha de ponta a ponta da HIST-ET-020. Uso: node scripts/e2e-stack.mjs up | down
//   up:   banco evo_e2e (migrações até a etiqueta atual + pgboss + catálogo base), contêiner do PDF evo-training-pdf-e2e,
//         espião de rede entre a API e o PDF (grava o corpo real enviado em test/e2e/out/week-payload.json) e a API.
//   down: encerra só o que o `up` iniciou (pids guardados), apaga o contêiner evo-training-pdf-e2e, o banco evo_e2e e a pasta temporária.
// Rode com `heavy` por fora (o docker build e o prisma migrate rodam dentro da mesma vaga; este script nunca chama heavy).
// Portas (variáveis opcionais): E2E_API_PORT (4310), E2E_PDF_PORT (4312), E2E_SPY_PORT (4314).
// O segredo do PDF nasce aqui, aleatório, e fica só na memória e em test/e2e/out/.stack.json (modo 0600). Nunca é impresso.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import pg from 'pg';
import { buildUrls, readSecrets, withDatabase } from './lib/env.mjs';

const root = resolve(new URL('..', import.meta.url).pathname);
const OUT = join(root, 'test', 'e2e', 'out');
const STACK = join(OUT, '.stack.json');
const DB = 'evo_e2e';
const CONTAINER = 'evo-training-pdf-e2e';
const IMAGE = 'evo-training-pdf:e2e';
const PORTS = {
  api: Number(process.env.E2E_API_PORT ?? 4310),
  pdf: Number(process.env.E2E_PDF_PORT ?? 4312),
  spy: Number(process.env.E2E_SPY_PORT ?? 4314),
};

const fail = (msg) => { console.error(`e2e-stack: ${msg}`); process.exit(1); };
// Chaves de mídia e do texto de saúde: nascem na memória a cada subida, valem para a CLI e para a API desta pilha
// e não vão para o estado da pilha nem para o registro.
const MEDIA_KEYS = {
  PHOTO_MASTER_KEY: randomBytes(32).toString('base64'), PHOTO_LINK_SECRET: randomBytes(32).toString('base64url'),
  PRIVACY_CONTACT_EMAIL: 'privacidade@exemplo.test',
};
const log = (msg) => console.log(`e2e-stack: ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Pasta do serviço de PDF ao lado desta cópia: evo-training-api-w020 -> evo-training-pdf-w020. */
function pdfDir() {
  if (process.env.E2E_PDF_DIR) return resolve(process.env.E2E_PDF_DIR);
  const sibling = resolve(root, '..', basename(root).replace('evo-training-api', 'evo-training-pdf'));
  return existsSync(sibling) ? sibling : resolve(root, '..', 'evo-training-pdf');
}

function urls() {
  const s = readSecrets();
  const u = buildUrls(s, DB);
  if (!u.MIGRATION_DATABASE_URL || !u.DATABASE_URL || !u.OPS_DATABASE_URL) fail('.dev/secrets.env sem as senhas dos papéis: rode scripts/dev-up.sh');
  if (!s.AUTH_HMAC_KEY) fail('.dev/secrets.env sem AUTH_HMAC_KEY: rode scripts/dev-up.sh');
  return { ...u, ADMIN_URL: withDatabase(u.MIGRATION_DATABASE_URL, 'evo_dev'), AUTH_HMAC_KEY: s.AUTH_HMAC_KEY };
}

function freeGb() {
  const out = execFileSync('df', ['-g', '/System/Volumes/Data'], { encoding: 'utf8' });
  return Number(out.trim().split('\n')[1].split(/\s+/)[3]);
}

async function withClient(url, fn) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}

/** Apaga só o banco evo_e2e. O migrator não encerra conexão de outro papel: espera a API soltar as dela. */
async function dropDb(adminUrl) {
  await withClient(adminUrl, async (c) => {
    for (let i = 0; ; i++) {
      try {
        await c.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
        return;
      } catch (e) {
        if (e.code !== '42501' || i >= 100) throw e;
        await sleep(100);
      }
    }
  });
}

async function createDb(u) {
  await dropDb(u.ADMIN_URL); // sobra de uma execução anterior com o mesmo nome fixo
  await withClient(u.ADMIN_URL, (c) => c.query(`CREATE DATABASE ${DB}`));
  await withClient(u.MIGRATION_DATABASE_URL, async (c) => {
    await c.query('GRANT USAGE ON SCHEMA public TO app, evo_ops');
    await c.query('ALTER DEFAULT PRIVILEGES FOR ROLE evo_migrator IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC');
  });
  const env = { ...process.env, MIGRATION_DATABASE_URL: u.MIGRATION_DATABASE_URL };
  // A etiqueta atual é a última chave de scripts/release-map.json; o mapa aponta para a última migração, então o deploy aplica tudo.
  const map = JSON.parse(readFileSync(join(root, 'scripts', 'release-map.json'), 'utf8'));
  const tag = Object.keys(map).at(-1);
  const newest = readdirSync(join(root, 'prisma', 'migrations')).filter((m) => /^\d{12}_/.test(m)).sort().at(-1);
  if (newest.split('_')[0] > map[tag]) fail(`a migração ${newest} é posterior à etiqueta ${tag} (${map[tag]}); acrescente a linha no release-map.json`);
  execFileSync(process.execPath, [join(root, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'], { cwd: root, env, stdio: 'pipe' });
  execFileSync(process.execPath, [join(root, 'scripts', 'migrate-pgboss.mjs')], { cwd: root, env, stdio: 'pipe' });
  execFileSync(process.execPath, [join(root, 'dist', 'cli', 'main.js'), 'catalog:import', 'prisma/seed/catalog.v1.json'], {
    cwd: root, stdio: 'pipe',
    env: { ...process.env, NODE_ENV: 'development', EVO_ROLE: 'api', DATABASE_URL: u.DATABASE_URL, OPS_DATABASE_URL: u.OPS_DATABASE_URL, AUTH_HMAC_KEY: u.AUTH_HMAC_KEY, LOG_LEVEL: 'error', ...MEDIA_KEYS },
  });
  log(`banco ${DB} pronto (etiqueta ${tag}, pgboss e catálogo base)`);
}

function docker(args, opts = {}) {
  return spawnSync('docker', args, { encoding: 'utf8', ...opts });
}

function startPdf(secret) {
  docker(['rm', '-f', CONTAINER]); // só o contêiner de nome fixo desta pilha
  const b = docker(['build', '--target', 'runtime', '-t', IMAGE, pdfDir()], { stdio: ['ignore', 'ignore', 'pipe'] });
  if (b.status !== 0) fail(`docker build do PDF falhou: ${b.stderr.split('\n').slice(-5).join(' | ')}`);
  const r = docker(
    ['run', '-d', '--name', CONTAINER, '-p', `127.0.0.1:${PORTS.pdf}:4312`, '-m', '768m', '--read-only', '--tmpfs', '/tmp', '-e', 'PDF_SHARED_SECRET', IMAGE],
    { env: { ...process.env, PDF_SHARED_SECRET: secret } }, // o valor vai pelo ambiente, nunca pela linha de comando
  );
  if (r.status !== 0) fail(`docker run do PDF falhou: ${r.stderr.trim()}`);
  log(`contêiner ${CONTAINER} na porta ${PORTS.pdf}`);
}

function spawnDetached(args, env, logFile) {
  const fd = openSync(logFile, 'a', 0o600);
  const p = spawn(process.execPath, args, { cwd: root, env, detached: true, stdio: ['ignore', fd, fd] });
  p.unref();
  closeSync(fd);
  return p.pid;
}

async function waitHealth(url, ms = 60_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch { /* ainda subindo */ }
    await sleep(500);
  }
  fail(`sem resposta em ${url} depois de ${ms / 1000} s`);
}

async function up() {
  if (existsSync(STACK)) fail('a pilha já está de pé (test/e2e/out/.stack.json existe). Rode `down` antes.');
  const gb = freeGb();
  if (gb < 10) fail(`só ${gb} GB livres em /System/Volumes/Data (mínimo 10).`);
  const status = spawnSync('heavy', ['--status'], { encoding: 'utf8' });
  log(`fila heavy: ${(status.stdout || status.stderr || 'indisponível').trim().replace(/\n/g, ' | ')}`);
  if (!existsSync(join(root, 'dist', 'main.js'))) fail('dist/main.js ausente: rode `heavy yarn build` antes.');
  mkdirSync(OUT, { recursive: true });
  const u = urls();
  const tmp = mkdtempSync(join(tmpdir(), 'evo-e2e-'));
  const mailDir = join(tmp, 'mail');
  const storageDir = join(tmp, 'storage');
  mkdirSync(mailDir, { mode: 0o700 });
  mkdirSync(storageDir, { mode: 0o700 });
  const secret = randomBytes(48).toString('base64url');
  const state = { db: DB, container: CONTAINER, ports: PORTS, apiUrl: `http://127.0.0.1:${PORTS.api}`, tmpDir: tmp, mailDir, storageDir, pids: {}, pdfSecret: secret };
  const save = () => writeFileSync(STACK, JSON.stringify(state, null, 2), { mode: 0o600 });
  save(); // grava cedo: um `down` depois de falha parcial ainda acha o que apagar
  await createDb(u);
  startPdf(secret);
  await waitHealth(`http://127.0.0.1:${PORTS.pdf}/healthz`);
  state.pids.spy = spawnDetached([join(root, 'scripts', 'e2e-stack.mjs'), 'spy'], { ...process.env }, join(tmp, 'spy.log'));
  save();
  await waitHealth(`http://127.0.0.1:${PORTS.spy}/spy-healthz`, 10_000);
  const apiEnv = {
    PATH: process.env.PATH, HOME: process.env.HOME,
    // NODE_ENV=development, não `test`: com `test` o pg-boss não roda os trabalhos sozinho (só em drain()), e o ciclo precisa da IA e do PDF de verdade.
    NODE_ENV: 'development', EVO_ROLE: 'all', HOST: '127.0.0.1', PORT: String(PORTS.api), LOG_LEVEL: 'info',
    DATABASE_URL: u.DATABASE_URL, OPS_DATABASE_URL: u.OPS_DATABASE_URL, AUTH_HMAC_KEY: u.AUTH_HMAC_KEY,
    AI_PROVIDER: 'fake', PDF_DRIVER: 'http', PDF_BASE_URL: `http://127.0.0.1:${PORTS.spy}`, PDF_SHARED_SECRET: secret,
    STORAGE_DRIVER: 'disk', STORAGE_DIR: storageDir, MAIL_DRIVER: 'file', MAIL_DIR: mailDir,
    COOKIE_SECURE: 'false', TRUST_PROXY: 'false', CORS_ORIGINS: 'http://127.0.0.1:4313', WEB_BASE_URL: 'http://127.0.0.1:4311',
    // HIST-ET-028: o módulo de mídia (L-123) e o de privacidade (HIST-ET-027) não sobem sem estas variáveis.
    // As chaves de mídia nascem na memória a cada subida e não vão para o estado da pilha nem para o registro.
    ...MEDIA_KEYS,
  };
  state.pids.api = spawnDetached([join(root, 'dist', 'main.js')], apiEnv, join(tmp, 'api.log'));
  save();
  await waitHealth(`${state.apiUrl}/healthz`);
  await waitHealth(`${state.apiUrl}/readyz`, 20_000);
  log(`API em ${state.apiUrl} (pid ${state.pids.api}); espião do PDF na porta ${PORTS.spy}; registros em ${tmp}`);
  log('pilha de pé');
}

/** Encerra um processo só se a linha de comando for a que este script iniciou. */
function killOwn(pid, marker) {
  if (!pid) return;
  const ps = spawnSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
  if (ps.status !== 0 || !ps.stdout.includes(marker)) return;
  try { process.kill(pid, 'SIGTERM'); } catch { /* já saiu */ }
}

async function waitGone(pid, ms = 35_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try { process.kill(pid, 0); } catch { return; }
    await sleep(200);
  }
  try { process.kill(pid, 'SIGKILL'); } catch { /* já saiu */ }
}

async function down() {
  const state = existsSync(STACK) ? JSON.parse(readFileSync(STACK, 'utf8')) : null;
  if (state?.pids?.api) {
    killOwn(state.pids.api, join('dist', 'main.js'));
    await waitGone(state.pids.api);
  }
  if (state?.pids?.spy) {
    killOwn(state.pids.spy, 'e2e-stack.mjs spy');
    await waitGone(state.pids.spy, 5_000);
  }
  docker(['rm', '-f', CONTAINER]);
  await dropDb(urls().ADMIN_URL);
  if (state?.tmpDir && basename(state.tmpDir).startsWith('evo-e2e-')) rmSync(state.tmpDir, { recursive: true, force: true });
  rmSync(STACK, { force: true });
  log(`pilha derrubada (contêiner ${CONTAINER}, banco ${DB} e pasta temporária apagados)`);
}

/**
 * Espião de rede: repassa tudo ao contêiner do PDF e grava o último corpo de POST /v1/render/week em test/e2e/out/week-payload.json
 * (só o corpo; os cabeçalhos de assinatura não são gravados). O teste 5 do ciclo e o teste do PDF leem esse arquivo.
 */
function spy() {
  createServer((req, res) => {
    if (req.url === '/spy-healthz') { res.writeHead(200).end('ok'); return; }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      if (req.method === 'POST' && req.url === '/v1/render/week') {
        try {
          JSON.parse(body.toString('utf8'));
          writeFileSync(join(OUT, 'week-payload.json'), body, { mode: 0o600 });
        } catch { /* corpo não JSON: não grava */ }
      }
      const fwd = request({ host: '127.0.0.1', port: PORTS.pdf, method: req.method, path: req.url, headers: req.headers }, (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      });
      fwd.on('error', () => { res.writeHead(502).end(); });
      fwd.end(body);
    });
  }).listen(PORTS.spy, '127.0.0.1');
}

const mode = process.argv[2];
if (mode === 'up') await up().catch((e) => fail(`falhou: ${e.code ?? e.message}`));
else if (mode === 'down') await down().catch((e) => fail(`falhou: ${e.code ?? e.message}`));
else if (mode === 'spy') spy();
else fail('uso: node scripts/e2e-stack.mjs up | down');
