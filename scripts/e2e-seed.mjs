#!/usr/bin/env node
// Semente da pilha de ponta a ponta (HIST-ET-020). Uso: node scripts/e2e-seed.mjs (com a pilha de pé: scripts/e2e-stack.mjs up).
// Cria, pela CLI e pela API (nunca por SQL), duas equipes:
//   A "Equipe Exemplo": administrador, treinador "Treinador Exemplo" (treinador@exemplo.test) e aluno "Aluno Exemplo" (aluno@exemplo.test),
//     com o vínculo, a ficha completa (objetivo, nível, 5 dias, 60 minutos, equipamento) e marcas de 1RM em 3 exercícios,
//     SEM a autorização `health`.
//   B "Equipe Exemplo B": administrador, treinador "Treinador Exemplo B" e aluno "Aluno Exemplo B".
// Os convites são aceitos com o token lido dos .eml da pasta de e-mails da pilha. Senha de todos: senha-de-teste-10 (só em teste).
// Idempotente: quem já entra com a senha não é criado de novo. Grava test/e2e/out/seed.json (sem token nem senha de sessão).
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildUrls, readSecrets } from './lib/env.mjs';

const root = resolve(new URL('..', import.meta.url).pathname);
const OUT = join(root, 'test', 'e2e', 'out');
const STACK = join(OUT, '.stack.json');
const SENHA_DE_TESTE = 'senha-de-teste-10'; // só em teste

const fail = (msg) => { console.error(`e2e-seed: ${msg}`); process.exit(1); };
if (!existsSync(STACK)) fail('pilha fora do ar: rode `node scripts/e2e-stack.mjs up` antes.');
const stack = JSON.parse(readFileSync(STACK, 'utf8'));
const API = stack.apiUrl;

const TEAMS = {
  A: {
    name: 'Equipe Exemplo',
    accentHex: '#1F6FEB',
    admin: { email: 'admin@exemplo.test', name: 'Administrador Exemplo' },
    coach: { email: 'treinador@exemplo.test', name: 'Treinador Exemplo' },
    athlete: { email: 'aluno@exemplo.test', name: 'Aluno Exemplo' },
  },
  B: {
    name: 'Equipe Exemplo B',
    accentHex: '#B4530A',
    admin: { email: 'admin-b@exemplo.test', name: 'Administrador Exemplo B' },
    coach: { email: 'treinador-b@exemplo.test', name: 'Treinador Exemplo B' },
    athlete: { email: 'aluno-b@exemplo.test', name: 'Aluno Exemplo B' },
  },
};
const EQUIPMENT = ['barbell', 'rack', 'plates', 'dumbbell', 'bench', 'pullup_bar', 'kettlebell', 'box'];
const MARKS = [['back_squat', 100], ['deadlift', 140], ['bench_press', 80]];

async function call(method, path, body, { token, idem } = {}) {
  const headers = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  if (idem) headers['idempotency-key'] = randomUUID();
  const r = await fetch(`${API}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* não JSON */ }
  return { status: r.status, body: json };
}
const must = (r, want, what) => {
  if (r.status !== want) fail(`${what}: esperado ${want}, veio ${r.status} ${r.body?.error?.code ?? ''}`);
  return r.body;
};

/** Entra com a senha de teste. 429 (limite de 30 entradas por minuto por IP) espera o tempo pedido e tenta de novo. */
async function login(email) {
  for (let i = 0; i < 10; i++) {
    const r = await call('POST', '/v1/auth/login', { email, password: SENHA_DE_TESTE, client: 'web' });
    if (r.status === 429) {
      await new Promise((ok) => setTimeout(ok, 1000 * (r.body?.error?.retryAfterSec ?? 5)));
      continue;
    }
    return r.status === 200 ? r.body : null;
  }
  return fail(`entrada de ${email} ainda limitada (429) depois de 10 tentativas`);
}

/** Token do convite mais novo para o endereço, lido dos .eml (texto 8bit). */
async function inviteToken(email) {
  for (let i = 0; i < 40; i++) {
    const files = readdirSync(stack.mailDir).filter((f) => f.endsWith('.eml'))
      .map((f) => join(stack.mailDir, f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    for (const f of files) {
      const raw = readFileSync(f, 'utf8');
      if (!new RegExp(`^To: ${email.replace(/[.]/g, '\\.')}\\s*$`, 'mi').test(raw)) continue;
      // O token é "<uuid da equipe>.<segredo base64url>"; o segredo não tem ponto, então o ponto final da frase fica de fora.
      const m = /código: ([0-9a-f-]{36}\.[\w-]+)/.exec(raw);
      if (m) return m[1];
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return fail(`sem e-mail de convite para ${email}`);
}

async function accept(email, name, birthDate) {
  const token = await inviteToken(email);
  const info = must(await call('POST', '/v1/auth/invites/inspect', { token }), 200, `inspecionar convite de ${email}`);
  const body = { token, name, password: SENHA_DE_TESTE, acceptedDocs: info.documents.map((d) => ({ docKind: d.docKind, version: d.version })), client: 'web' };
  if (birthDate) body.birthDate = birthDate;
  return must(await call('POST', '/v1/auth/invites/accept', body), 201, `aceitar convite de ${email}`);
}

function cli(...args) {
  const s = readSecrets();
  const u = buildUrls(s, stack.db);
  return execFileSync(process.execPath, [join(root, 'dist', 'cli', 'main.js'), ...args], {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: process.env.PATH, NODE_ENV: 'development', EVO_ROLE: 'api', LOG_LEVEL: 'error', DATABASE_URL: u.DATABASE_URL, OPS_DATABASE_URL: u.OPS_DATABASE_URL,
      AUTH_HMAC_KEY: s.AUTH_HMAC_KEY, MAIL_DRIVER: 'file', MAIL_DIR: stack.mailDir, WEB_BASE_URL: 'http://127.0.0.1:4311',
      // A CLI carrega o módulo de mídia e o de privacidade, que exigem estas variáveis. Os comandos da semente
      // (equipe e convite) não cifram nada, então uma chave nova, só desta chamada, basta.
      PHOTO_MASTER_KEY: randomBytes(32).toString('base64'), PHOTO_LINK_SECRET: randomBytes(32).toString('base64url'),
      PRIVACY_CONTACT_EMAIL: 'privacidade@exemplo.test',
    },
  });
}

async function ensureUser(admin, who, roles, coachId, birthDate) {
  const done = await login(who.email);
  if (done) return done.user;
  const open = must(await call('GET', '/v1/team/invites', undefined, { token: admin }), 200, 'listar convites');
  const pending = open.items.some((i) => i.email === who.email && i.state === 'open');
  if (!pending) {
    const body = { email: who.email, roles };
    if (coachId) body.coachId = coachId;
    if (roles.athlete) body.adultConfirmed = true; // quem convida confirma que o aluno tem 18 anos ou mais
    must(await call('POST', '/v1/team/invites', body, { token: admin, idem: true }), 201, `convidar ${who.email}`);
  }
  return (await accept(who.email, who.name, birthDate)).user;
}

async function seedTeam(key) {
  const t = TEAMS[key];
  let adminSession = await login(t.admin.email);
  if (!adminSession) {
    try {
      cli('team:create', '--name', t.name, '--admin-email', t.admin.email);
    } catch (e) {
      if (!String(e.stderr ?? '').includes('já em uso')) fail(`team:create ${t.name}: ${String(e.stderr ?? e.code).trim()}`);
    }
    adminSession = await accept(t.admin.email, t.admin.name);
  }
  const admin = adminSession.token;
  const teamId = admin.split('.')[0]; // o token é "<tenantId>.<segredo>"
  // Cor com contraste suficiente: sem cor, o PDF usa o tema neutro e devolve o aviso THEME_FALLBACK em qa.problems.
  must(await call('PATCH', '/v1/team', { accentHex: t.accentHex }, { token: admin }), 200, `cor da equipe ${t.name}`);
  const coach = await ensureUser(admin, t.coach, { admin: false, coach: true, athlete: false });
  const athlete = await ensureUser(admin, t.athlete, { admin: false, coach: false, athlete: true }, coach.id, '1990-05-20');
  const out = { name: t.name, teamId, admin: { ...t.admin, id: adminSession.user.id }, coach: { ...t.coach, id: coach.id }, athlete: { ...t.athlete, id: athlete.id } };
  if (key === 'A') {
    const coachTok = (await login(t.coach.email)).token;
    must(await call('PUT', `/v1/athletes/${athlete.id}/profile`, { goal: 'strength', level: 'intermediate', daysPerWeek: 5, minutesPerSession: 60, equipment: EQUIPMENT }, { token: coachTok }), 200, 'ficha do aluno A');
    const list = must(await call('GET', '/v1/catalog/exercises?kind=strength&limit=100', undefined, { token: coachTok }), 200, 'catálogo');
    out.marks = [];
    for (const [slug, kg] of MARKS) {
      const ex = list.items.find((e) => e.slug === slug);
      if (!ex) fail(`exercício ${slug} fora do catálogo base`);
      must(await call('PUT', `/v1/athletes/${athlete.id}/marks/${ex.id}`, { oneRmKg: kg, measuredOn: '2026-12-01', source: 'tested' }, { token: coachTok }), 200, `marca de ${slug}`);
      out.marks.push({ exerciseId: ex.id, slug, oneRmKg: kg });
    }
  }
  return out;
}

const seed = { password: SENHA_DE_TESTE, apiUrl: API, A: await seedTeam('A'), B: await seedTeam('B') };
writeFileSync(join(OUT, 'seed.json'), JSON.stringify(seed, null, 2), { mode: 0o600 });
console.log(`e2e-seed: ok (equipe A ${seed.A.teamId ?? '?'}, equipe B ${seed.B.teamId ?? '?'}; test/e2e/out/seed.json)`);
