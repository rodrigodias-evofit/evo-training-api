/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// O log da aplicação não vaza dado pessoal: nem e-mail, senha, nome, texto livre, token (de sessão, convite ou redefinição) nem mensagem de erro.
import { Controller, Get, type INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOG_STREAM } from '../../src/platform/logging/index.js';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { grantConsent, seedFull, TEST_PASSWORD, type TeamSeed } from '../support/seed-full.js';
import { acceptBody, ATHLETE_ROLES, brasiliaDate, createInvite, inviteTokenOf, mailsTo, newMailDir, resetTokenOf } from '../support/team-flows.js';

const S_EMAIL = 'SENTINELA-EMAIL-7421@exemplo.test';
const S_PASS = 'SENTINELA-SENHA-9ZqX!42';
const S_NAME = 'SENTINELA-NOME-Aluno Exemplo Sentinela';
const S_OBS = 'SENTINELA-OBS-texto livre de treino';

@Controller('_teste')
class ExplodeController {
  @Get('explode')
  explode(): never {
    throw new Error(`falha com ${S_EMAIL} e ${S_PASS}`);
  }
}

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
const lines: string[] = [];
const mailDir = newMailDir();
const secrets: string[] = []; // todo token emitido e seu segredo
const capture = { write: (chunk: string) => void lines.push(...String(chunk).split('\n').filter((l) => l.trim() !== '')) };

beforeAll(async () => {
  td = await createTestDatabase('logscan');
  admin = await connect(td.adminUrl);
  ({ teamA: A } = await seedFull(td.adminUrl));
  app = await createTestApp({
    appUrl: td.appUrl, opsUrl: td.opsUrl, mailDir, controllers: [ExplodeController], logLevel: 'info', overrides: [[LOG_STREAM, capture]],
  });
  lines.length = 0; // fora a subida da aplicação: aqui só entram as chamadas
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

const remember = (token: string) => secrets.push(token, token.split('.')[1]!);

describe('varredura do registro depois de uma bateria de chamadas', () => {
  let fiveHundred: any;

  beforeAll(async () => {
    const post = (path: string, body: unknown, token?: string) => api<any>(app, 'POST', path, { body, token });
    // login errado (e-mail e senha sentinela) e certo
    await post('/v1/auth/login', { email: S_EMAIL, password: S_PASS, client: 'web', deviceLabel: S_OBS });
    await post('/v1/auth/login', { email: A.emails.coach, password: 'SENTINELA-SENHA-errada!1', client: 'web' });
    const ok = await post('/v1/auth/login', { email: A.emails.coach, password: TEST_PASSWORD, client: 'web', deviceLabel: S_OBS });
    remember(ok.body.token);
    // pedido com o token real no cabeçalho
    remember(A.tokens.admin);
    await api(app, 'GET', '/v1/me', { token: A.tokens.admin });
    await api(app, 'PATCH', '/v1/team', { token: A.tokens.admin, body: { name: S_NAME } });
    await api(app, 'GET', `/v1/athletes?q=${encodeURIComponent(S_NAME)}`, { token: A.tokens.admin });
    // convite com e-mail sentinela: inspeção e aceite com nome e senha sentinela
    const inv = await createInvite(app, A.tokens.admin, { email: S_EMAIL, roles: ATHLETE_ROLES, coachId: A.coachId });
    expect(inv.status, inv.text).toBe(201);
    const inviteToken = inviteTokenOf(mailsTo(mailDir, S_EMAIL.toLowerCase()).at(-1)!);
    remember(inviteToken);
    await post('/v1/auth/invites/inspect', { token: inviteToken });
    const acc = await post('/v1/auth/invites/accept', acceptBody(inviteToken, { name: S_NAME, password: S_PASS, deviceLabel: S_OBS, birthDate: await brasiliaDate(admin, '-30 years') }));
    expect(acc.status, acc.text).toBe(201);
    if (acc.body.token) remember(acc.body.token);
    // redefinição de senha
    await post('/v1/auth/password-reset/request', { email: A.emails.athlete });
    const resetToken = resetTokenOf(mailsTo(mailDir, A.emails.athlete).at(-1)!);
    remember(resetToken);
    const conf = await post('/v1/auth/password-reset/confirm', { token: resetToken, newPassword: S_PASS });
    expect(conf.status, conf.text).toBe(204);
    // erro 500 provocado: o corpo e o registro não podem trazer a mensagem
    fiveHundred = await api<any>(app, 'GET', '/_teste/explode', { token: A.tokens.admin });
  });

  it('a bateria gerou registro de verdade, inclusive do erro 500', () => {
    expect(lines.length).toBeGreaterThan(10);
    expect(fiveHundred.status).toBe(500);
    expect(lines.some((l) => l.includes('"status":500'))).toBe(true);
  });

  it('nenhuma linha contém sentinela, a senha de teste nem texto do pedido', () => {
    for (const l of lines) {
      expect(l.toLowerCase()).not.toContain('sentinela');
      expect(l).not.toContain(TEST_PASSWORD);
      expect(l).not.toContain('falha com');
    }
  });

  it('nenhuma linha contém token inteiro nem seu segredo (sessão, convite, redefinição)', () => {
    expect(secrets.length).toBeGreaterThanOrEqual(8);
    for (const l of lines) for (const s of secrets) expect(l.includes(s), `token em ${l.slice(0, 80)}`).toBe(false);
  });

  it('nenhuma linha contém e-mail (só o domínio fixo do remetente é permitido)', () => {
    const email = /[^\s"@]+@[^\s"@]+\.[a-z]{2,}/gi;
    for (const l of lines) {
      const hits = (l.match(email) ?? []).filter((h) => !h.endsWith('@evo-training.invalid'));
      expect(hits, l).toEqual([]);
    }
  });

  it('toda linha é JSON com requestId, e só traz campos da lista fechada', () => {
    const allowed = new Set(['time', 'level', 'msg', 'requestId', 'method', 'route', 'status', 'durationMs', 'tenantId', 'userId', 'errorCode']);
    for (const l of lines) {
      const o = JSON.parse(l);
      expect(typeof o.requestId, l).toBe('string');
      expect(o.requestId.length, l).toBeGreaterThan(0);
      expect(Object.keys(o).filter((k) => !allowed.has(k)), l).toEqual([]);
    }
  });

  it('o erro 500 responde só INTERNAL, o requestId e a mensagem fixa', () => {
    expect(Object.keys(fiveHundred.body.error).sort()).toEqual(['code', 'details', 'message', 'requestId', 'retryAfterSec']);
    expect(fiveHundred.body.error.code).toBe('INTERNAL');
    expect(fiveHundred.text).not.toContain('SENTINELA');
    expect(fiveHundred.text).not.toContain('falha com');
  });
});

// HIST-ET-011, critério 12: a nota de lesão (texto livre de saúde) e o valor de uma marca de 1RM não aparecem em nenhuma linha de log,
// nem nas chamadas que dão certo nem nas que falham (validação, falta de autorização, erro interno).
describe('nota de lesão e marca de 1RM fora do registro', () => {
  const S_NOTE = 'SENTINELA-NOTA-LESAO-ombro-direito-3391';
  const S_NOTE2 = 'SENTINELA-NOTA-EDITADA-dor-cronica-5527';
  const S_KG = 271.83; // valor sentinela da marca; a linha de log não pode trazê-lo
  let mine: string[];

  beforeAll(async () => {
    const start = lines.length;
    await grantConsent(admin, A.tenantId, A.athleteId, 'health');
    const coach = A.tokens.coach;
    const path = `/v1/athletes/${A.athleteId}`;
    // marcas: gravação (com o valor incomum confirmado), correção e leitura
    await api(app, 'PUT', `${path}/marks/${A.ids.exerciseId}`, { token: coach, body: { oneRmKg: S_KG, measuredOn: '2026-01-05', source: 'tested' } });
    await api(app, 'PUT', `${path}/marks/${A.ids.exerciseId}`, { token: coach, body: { oneRmKg: S_KG, measuredOn: '2026-01-05', source: 'tested' } });
    await api(app, 'PUT', `${path}/marks/${A.ids.exerciseId}`, { token: coach, body: { oneRmKg: 311.19, measuredOn: '2026-01-06', source: 'tested' } }); // 409
    await api(app, 'GET', `${path}/marks`, { token: coach });
    // lesões: criar, conflito, editar a nota, encerrar, ler
    const created = await api<any>(app, 'POST', `${path}/injuries`, { token: coach, body: { region: 'neck', note: S_NOTE, startedOn: '2026-01-05' } });
    expect(created.status, created.text).toBe(201);
    await api(app, 'POST', `${path}/injuries`, { token: coach, body: { region: 'neck', note: S_NOTE, startedOn: '2026-01-05' } }); // 409
    await api(app, 'POST', `${path}/injuries`, { token: coach, body: { region: 'neck', note: S_NOTE + 'x'.repeat(300), startedOn: '2026-01-05' } }); // 400
    await api(app, 'POST', `${path}/injuries`, { token: coach, body: { note: S_NOTE, startedOn: '2026-01-05' } }); // 400, sem região
    await api(app, 'POST', `${path}/injuries`, { token: coach, body: { region: 'knee', note: S_NOTE, startedOn: '2999-01-01' } }); // 422
    await api(app, 'PATCH', `${path}/injuries/${created.body.id}`, { token: coach, body: { note: S_NOTE2 } });
    await api(app, 'GET', `${path}/injuries`, { token: coach });
    await api(app, 'GET', '/v1/athletes/me/injuries', { token: A.tokens.athlete });
    await api(app, 'PATCH', `${path}/injuries/${created.body.id}`, { token: coach, body: { status: 'closed', note: S_NOTE2 } });
    await api(app, 'PATCH', `${path}/injuries/${created.body.id}`, { token: coach, body: { note: S_NOTE2 } }); // 422: já encerrada
    // sem a autorização: recusa com a nota no corpo da requisição
    await admin.query(`INSERT INTO consents (tenant_id, athlete_id, kind, text_version, decision, decided_at) VALUES ($1, $2, 'health', 1, 'revoked', now() + interval '1 second')`, [A.tenantId, A.athleteId]);
    await api(app, 'POST', `${path}/injuries`, { token: coach, body: { region: 'hip', note: S_NOTE, startedOn: '2026-01-05' } });
    await api(app, 'POST', '/v1/athletes/me/injuries', { token: A.tokens.athlete, body: { region: 'hip', note: S_NOTE, startedOn: '2026-01-05' } });
    mine = lines.slice(start);
  });

  it('as chamadas geraram registro de verdade, de todos os resultados (201, 200, 400, 403, 409, 422)', () => {
    expect(mine.length).toBeGreaterThanOrEqual(14);
    const statuses = new Set(mine.map((l) => JSON.parse(l).status));
    for (const st of [200, 201, 400, 403, 409, 422]) expect(statuses.has(st), `sem linha de status ${st}`).toBe(true);
  });
  it('nenhuma linha contém a nota, a nota editada nem pedaço delas', () => {
    for (const l of mine) {
      expect(l).not.toContain('SENTINELA');
      expect(l).not.toContain('ombro-direito');
      expect(l).not.toContain('dor-cronica');
    }
  });
  it('nenhuma linha contém o valor da marca de 1RM', () => {
    for (const l of mine) {
      expect(l).not.toContain('271.83');
      expect(l).not.toContain('311.19');
    }
  });
  it('a nota também não está na auditoria nem na resposta de erro', async () => {
    const meta = (await admin.query('SELECT meta::text AS m FROM audit_log WHERE subject_user_id = $1', [A.athleteId])).rows;
    expect(meta.every((r) => !r.m.includes('SENTINELA'))).toBe(true);
    const err = await api<any>(app, 'POST', `/v1/athletes/${A.athleteId}/injuries`, { token: A.tokens.coach, body: { note: S_NOTE, startedOn: 'ontem' } });
    expect(err.status).toBe(400);
    expect(err.text).not.toContain('SENTINELA');
  });
});

// ---- HIST-ET-023: texto de refeição, valores e id de foto nunca entram em registro nem em `meta` de auditoria ----
describe('HIST-ET-023: refeição e foto fora do registro', () => {
  const S_MEAL = 'refeicao-sentinela-7f3a';
  it('criar, listar, resumir, abrir foto e apagar não deixam descrição nem id de foto em linha de registro nem em meta de auditoria', async () => {
    const { randomUUID } = await import('node:crypto');
    const sharp = (await import('sharp')).default;
    const { baseUrl } = await import('../support/app.js');
    const { newToken } = await import('../../src/platform/crypto/token.js');
    const fresh = async (userId: string): Promise<string> => { // sessões novas: os blocos acima encerram as do seed
      const { token, hash } = newToken(A.tenantId);
      await admin.query(`INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at) VALUES ($1, $2, $3, 'web', now() + interval '1 day')`, [A.tenantId, userId, hash]);
      return token;
    };
    const athlete = await fresh(A.athleteId);
    const coach = await fresh(A.coachId);
    await grantConsent(admin, A.tenantId, A.athleteId, 'health');
    const from = lines.length;
    const jpeg = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#a52' } }).jpeg().toBuffer();
    const fd = new FormData();
    fd.append('purpose', 'meal');
    fd.append('file', new Blob([new Uint8Array(jpeg)], { type: 'image/jpeg' }), 'foto.jpg');
    const up = await fetch(`${baseUrl(app)}/v1/athletes/me/photos`, { method: 'POST', headers: { authorization: `Bearer ${athlete}` }, body: fd });
    expect(up.status).toBe(201);
    const photoId = ((await up.json()) as any).id as string;
    const mealId = randomUUID();
    const op = (rev: number, deleted: boolean) => ({ seq: rev, entity: 'meal', id: mealId, rev, deleted,
      data: deleted ? {} : { eatenAt: '2027-01-04T12:00:00.000Z', kind: 'lunch', description: S_MEAL, kcal: 777, proteinG: 33.3, carbsG: 44.4, fatG: 11.1, photoId } });
    expect((await api<any>(app, 'POST', '/v1/sync/batch', { token: athlete, body: { ops: [op(1, false)] } })).body.results[0].result).toBe('applied');
    expect((await api<any>(app, 'GET', `/v1/athletes/${A.athleteId}/meals`, { token: coach })).status).toBe(200);
    expect((await api<any>(app, 'GET', '/v1/athletes/me/meals/summary?date=2027-01-04', { token: athlete })).status).toBe(200);
    const l = await api<any>(app, 'GET', `/v1/photos/${photoId}/link`, { token: coach });
    expect((await fetch(`${baseUrl(app)}${l.body.url}`)).status).toBe(200);
    await api<any>(app, 'POST', '/v1/sync/batch', { token: athlete, body: { ops: [op(2, true)] } });
    expect((await api<any>(app, 'DELETE', `/v1/photos/${photoId}`, { token: athlete })).status).toBe(404); // já foi com a refeição
    const mine = lines.slice(from);
    expect(mine.length).toBeGreaterThan(5);
    for (const s of [S_MEAL, photoId]) expect(mine.filter((x) => x.includes(s)), s).toEqual([]);
    // Valores numéricos: antes de procurar, tira ids (UUID e hex), horários e durações, que trazem dígitos por acaso
    // (um id de pedido com "777" já reprovou este teste no GitHub). O número só conta com borda: 777 inteiro, não parte de outro.
    const noise = (x: string) => x.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '').replace(/\b[0-9a-f]{16,}\b/gi, '')
      .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z?/g, '').replace(/"(time|durationMs|pid|ms)":\d+(\.\d+)?/g, '');
    for (const n of ['777', '33.3']) {
      const re = new RegExp(`(^|[^\\d.])${n.replace('.', '\\.')}($|[^\\d])`);
      expect(mine.map(noise).filter((x) => re.test(x)), n).toEqual([]);
    }
    const metas = (await admin.query(`SELECT meta::text AS m FROM audit_log WHERE meta::text LIKE $1 OR meta::text LIKE $2`, [`%${S_MEAL}%`, `%${photoId}%`])).rows;
    expect(metas).toEqual([]);
  });
});

// ---- HIST-ET-025: valor de medida nunca entra em registro nem em `meta` de auditoria (critério 10) ----
describe('HIST-ET-025: medidas fora do registro', () => {
  it('gravar, editar, recusar, ler (aluno e treinador) e apagar não deixam 97,3 nem 88,8 em linha de registro nem em meta de auditoria', async () => {
    const { randomUUID } = await import('node:crypto');
    const { newToken } = await import('../../src/platform/crypto/token.js');
    const fresh = async (userId: string): Promise<string> => { // sessões novas: os blocos acima encerram as do seed
      const { token, hash } = newToken(A.tenantId);
      await admin.query(`INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at) VALUES ($1, $2, $3, 'web', now() + interval '1 day')`, [A.tenantId, userId, hash]);
      return token;
    };
    const athlete = await fresh(A.athleteId);
    const coach = await fresh(A.coachId);
    await grantConsent(admin, A.tenantId, A.athleteId, 'health');
    await grantConsent(admin, A.tenantId, A.athleteId, 'health_diary');
    const from = lines.length;
    const id = randomUUID();
    const data = { measuredOn: '2026-11-08', weightKg: 97.3, waistCm: 88.8, hipCm: null, chestCm: null, armCm: null, thighCm: null };
    const op = (rev: number, over: Record<string, unknown> = {}) => ({ seq: rev, entity: 'measurement', id, rev, deleted: false, data, ...over });
    const batch = (ops: unknown[]) => api<any>(app, 'POST', '/v1/sync/batch', { token: athlete, body: { ops } });
    expect((await batch([op(1)])).body.results[0].result).toBe('applied');
    expect((await batch([op(1)])).body.results[0].result).toBe('duplicate');
    expect((await batch([op(2, { data: { ...data, thighCm: 300.1 } })])).body.results[0].code).toBe('VALIDATION'); // recusa com os sentinelas no corpo
    expect((await batch([op(3, { data: { ...data, measuredOn: '2027-02-30' } })])).body.results[0].code).toBe('VALIDATION');
    const self = await api<any>(app, 'GET', '/v1/athletes/me/measurements', { token: athlete });
    expect(self.body.items.some((m: any) => m.weightKg === 97.3 && m.waistCm === 88.8)).toBe(true);
    expect((await api<any>(app, 'GET', `/v1/athletes/${A.athleteId}/measurements?limit=101`, { token: coach })).status).toBe(400);
    expect((await api<any>(app, 'GET', `/v1/athletes/${A.athleteId}/measurements`, { token: coach })).status).toBe(200);
    await grantConsent(admin, A.tenantId, A.athleteId, 'health_diary', 'revoked');
    expect((await batch([op(4)])).body.results[0].code).toBe('CONSENT_REQUIRED');
    expect((await api<any>(app, 'GET', `/v1/athletes/${A.athleteId}/measurements`, { token: coach })).status).toBe(403);
    expect((await batch([op(5, { deleted: true, data: {} })])).body.results[0].result).toBe('applied');
    const mine = lines.slice(from);
    expect(mine.length).toBeGreaterThanOrEqual(9);
    // L-129: tira ids (UUID e hex), horários e durações antes de procurar; o número só conta inteiro (com borda), nas formas 97.3 e 97,3.
    const noise = (x: string) => x.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '').replace(/\b[0-9a-f]{16,}\b/gi, '')
      .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z?/g, '').replace(/"(time|durationMs|pid|ms)":\d+(\.\d+)?/g, '');
    const hits = (texts: string[]) => {
      const out: string[] = [];
      for (const n of ['97.3', '97,3', '88.8', '88,8', '300.1']) {
        const re = new RegExp(`(^|[^\\d.,])${n.replace(/[.,]/, '[.,]')}($|[^\\d])`);
        out.push(...texts.map(noise).filter((x) => re.test(x)).map((x) => `${n}: ${x.slice(0, 120)}`));
      }
      return out;
    };
    expect(hits(mine)).toEqual([]);
    const metas = (await admin.query('SELECT meta::text AS m FROM audit_log WHERE subject_user_id = $1', [A.athleteId])).rows.map((r) => r.m as string);
    expect(metas.some((m) => m.includes('measurement.list'))).toBe(true); // a leitura do treinador entrou na auditoria, sem valor
    expect(hits(metas)).toEqual([]);
  });
});

// ---- HIST-ET-027: exportação, apagamento e rota 8 fora do registro (critério 16) ----
describe('HIST-ET-027: direitos do titular fora do registro', () => {
  it('rota 8, exportação (pedido, trabalho, link, download) e apagamento não deixam e-mail, nome, texto, senha nem link em registro nem em meta', async () => {
    const { randomUUID } = await import('node:crypto');
    const { newToken } = await import('../../src/platform/crypto/token.js');
    const { BossService } = await import('../../src/platform/queue/index.js');
    const { testPasswordHash } = await import('../support/seed-full.js');
    const { baseUrl } = await import('../support/app.js');
    const S27 = { email: 'sentinela.titular@exemplo.test', name: 'Titular Sentinela', meal: 'refeicao-sentinela-27aa', pass: 'SENHA-sentinela-errada-27' };
    const id = randomUUID();
    await admin.query(
      `INSERT INTO users (id, tenant_id, email, name, password_hash, is_athlete, birth_date) VALUES ($1, $2, $3, $4, $5, true, '1990-01-01')`,
      [id, A.tenantId, S27.email, S27.name, await testPasswordHash()],
    );
    const { sealHealth } = await import('../support/health-text.js');
    const mealId = randomUUID();
    await admin.query(`INSERT INTO meals (id, tenant_id, athlete_id, eaten_at, kind, description_enc, kcal) VALUES ($1, $2, $3, now(), 'lunch', $4, 600)`, [
      mealId, A.tenantId, id, sealHealth('meals', A.tenantId, mealId, S27.meal),
    ]);
    const { token, hash } = newToken(A.tenantId);
    await admin.query(`INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at) VALUES ($1, $2, $3, 'web', now() + interval '1 day')`, [A.tenantId, id, hash]);
    remember(token);
    const from = lines.length;
    const call = (method: string, path: string, body?: unknown) => api<any>(app, method, path, { token, body, headers: { 'idempotency-key': randomUUID() } });
    expect((await call('PATCH', '/v1/me', { email: 'sentinela.novo@exemplo.test', currentPassword: S27.pass })).status).toBe(422);
    expect((await call('PATCH', '/v1/me', { name: `${S27.name} Dois` })).status).toBe(200);
    const ex = await call('POST', '/v1/me/exports');
    expect(ex.status).toBe(202);
    await app.get(BossService).drain('privacy.export');
    expect((await call('POST', `/v1/me/exports/${ex.body.exportId}/link`, { password: S27.pass })).status).toBe(422);
    const l = await call('POST', `/v1/me/exports/${ex.body.exportId}/link`, { password: TEST_PASSWORD });
    expect(l.status).toBe(200);
    const sig = /sig=([0-9a-f]{64})/.exec(l.body.url)![1]!;
    expect((await fetch(`${baseUrl(app)}${l.body.url}`)).status).toBe(200);
    expect((await call('POST', '/v1/me/deletion', { password: S27.pass })).status).toBe(422);
    expect((await call('POST', '/v1/me/deletion', { password: TEST_PASSWORD })).status).toBe(202);
    await app.get(BossService).drain('privacy.erase');
    expect((await admin.query('SELECT status FROM users WHERE id = $1', [id])).rows[0].status).toBe('erased');
    const mine = lines.slice(from);
    expect(mine.length).toBeGreaterThanOrEqual(8);
    for (const s of [S27.email, 'sentinela.novo', S27.name, S27.meal, S27.pass, TEST_PASSWORD, sig, 'sig=', 'exp=', `${A.tenantId}/exports`, ex.body.exportId, token]) { // a rota sai só como padrão (`:exportId`)
      expect(mine.filter((x) => x.includes(s)), s).toEqual([]);
    }
    const metas = (await admin.query('SELECT meta::text AS m FROM audit_log WHERE subject_user_id = $1 OR actor_user_id = $1', [id])).rows.map((r) => r.m as string);
    expect(metas.length).toBeGreaterThanOrEqual(3);
    for (const m of metas) for (const s of [S27.email, S27.name, S27.meal, S27.pass, sig]) expect(m).not.toContain(s);
  }, 60_000);
});
