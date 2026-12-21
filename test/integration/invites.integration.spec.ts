/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Critérios 2, 3, 5, 8 e 13 e o sigilo do token: convite, aceite, reenvio, e-mail em uso, tratador na transação, papéis, envio.
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Db } from '../../src/platform/db/index.js';
import { InviteAcceptedBus } from '../../src/platform/events/index.js';
import { FileMailSender, MAIL_SENDER } from '../../src/platform/mail/index.js';
import { currentContext } from '../../src/platform/tenancy/index.js';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';
import {
  acceptBody, ATHLETE_ROLES, brasiliaDate, COACH_ROLES, createInvite, inviteTokenOf, mails, mailsTo, newMailDir,
} from '../support/team-flows.js';

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
let B: TeamSeed;
const mailDir = newMailDir();
type Err = { error: { code: string; message: string } };
const secretOf = (token: string) => token.split('.')[1]!;
const issued: string[] = []; // todo token emitido nos testes: nenhum pode aparecer em resposta, auditoria ou registro de idempotência

beforeAll(async () => {
  td = await createTestDatabase('invites');
  admin = await connect(td.adminUrl);
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl, mailDir });
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

/** Convida e devolve o token tirado do e-mail. */
async function invite(email: string, roles = COACH_ROLES, extra: { coachId?: string } = {}, token = A.tokens.admin) {
  const r = await createInvite(app, token, { email, roles, ...extra });
  expect(r.status, r.text).toBe(201);
  const mail = mailsTo(mailDir, email).at(-1)!;
  const t = inviteTokenOf(mail);
  issued.push(t);
  return { invite: r.body, token: t, mail };
}
const accept = (token: string, over: Record<string, unknown> = {}) =>
  api<any>(app, 'POST', '/v1/auth/invites/accept', { body: acceptBody(token, over) });
const usersByEmail = async (email: string) => (await admin.query('SELECT * FROM users WHERE email = $1', [email])).rows;

describe('criação do convite e sigilo do token', () => {
  it('201 sem token na resposta; o e-mail traz o link com o token; o convite vale 72 h', async () => {
    const { invite: inv, token, mail } = await invite('treinador1@exemplo.test');
    expect(inv).toMatchObject({ email: 'treinador1@exemplo.test', roles: COACH_ROLES, coachId: null, state: 'open', usedAt: null, revokedAt: null });
    expect(JSON.stringify(inv)).not.toContain(secretOf(token));
    expect(Object.keys(inv).sort()).toEqual(['coachId', 'createdAt', 'email', 'expiresAt', 'id', 'revokedAt', 'roles', 'state', 'usedAt']);
    expect(mail.body).toContain(`http://web.exemplo.test/invite/${A.tenantId}.`);
    expect(mail.body).toContain('No aplicativo, use este código:');
    const ttl = (Date.parse(inv.expiresAt) - Date.parse(inv.createdAt)) / 1000;
    expect(Math.abs(ttl - 72 * 3600)).toBeLessThan(60);
  });

  it('a listagem mostra o estado e nunca o token', async () => {
    const r = await api<any>(app, 'GET', '/v1/team/invites', { token: A.tokens.admin });
    expect(r.status).toBe(200);
    expect(r.body.items.length).toBeGreaterThan(0);
    for (const t of issued) expect(r.text).not.toContain(secretOf(t));
    expect(r.body.items[0]).not.toHaveProperty('token');
  });

  it('o e-mail não leva senha nem hash (critério 13)', async () => {
    const m = mails(mailDir).at(-1)!;
    expect(m.raw).not.toMatch(/senha-|argon2|\$argon/i);
    expect(m.raw).toContain('Content-Type: text/plain; charset=utf-8');
    expect(m.raw).toMatch(/Subject: =\?UTF-8\?B\?/);
  });
});

describe('critério 2: aceite, uso único, vencimento e reenvio', () => {
  it('o aceite grava usuário, dois termos, marca used_at e devolve a sessão; reusar o token dá 410', async () => {
    const { token } = await invite('aceita1@exemplo.test');
    const ins = await api<any>(app, 'POST', '/v1/auth/invites/inspect', { body: { token } });
    expect(ins.status).toBe(200);
    expect(ins.body).toMatchObject({ teamName: A.name, roles: COACH_ROLES, emailMasked: 'a***@exemplo.test' });
    expect(ins.body.documents.map((d: any) => [d.docKind, d.version]).sort()).toEqual([['privacy', 2], ['terms', 1]]);
    expect(ins.text).not.toContain('aceita1@');
    expect(ins.body).not.toHaveProperty('equipmentOptions');

    const r = await accept(token);
    expect(r.status, r.text).toBe(201);
    expect(r.body.user).toMatchObject({ email: 'aceita1@exemplo.test', name: 'Pessoa Exemplo', roles: COACH_ROLES });
    expect(r.body.team.name).toBe(A.name);
    expect((await api(app, 'GET', '/v1/me', { token: r.body.token })).status).toBe(200); // a sessão funciona
    const [u] = await usersByEmail('aceita1@exemplo.test');
    expect(u.tenant_id).toBe(A.tenantId);
    expect(u.password_hash).toMatch(/^\$argon2id\$/);
    const terms = await admin.query('SELECT doc_kind, version FROM terms_acceptances WHERE user_id = $1 ORDER BY doc_kind', [u.id]);
    expect(terms.rows).toEqual([{ doc_kind: 'privacy', version: 2 }, { doc_kind: 'terms', version: 1 }]);
    expect((await admin.query('SELECT used_at FROM invites WHERE email = $1', ['aceita1@exemplo.test'])).rows[0].used_at).not.toBeNull();
    const aud = await admin.query(`SELECT action FROM audit_log WHERE subject_user_id = $1 OR actor_user_id = $1 ORDER BY occurred_at`, [u.id]);
    expect(aud.rows.map((x) => x.action)).toEqual(expect.arrayContaining(['invite.accept', 'auth.login']));

    const again = await accept(token);
    expect(again.status).toBe(410);
    expect(again.body.error.code).toBe('TOKEN_INVALID');
    expect((await api(app, 'POST', '/v1/auth/invites/inspect', { body: { token } })).status).toBe(410);
    expect(await usersByEmail('aceita1@exemplo.test')).toHaveLength(1);
  });

  it('token com 72 h e 1 s devolve 410 e não grava usuário', async () => {
    const { token } = await invite('vencido1@exemplo.test');
    await admin.query(`UPDATE invites SET created_at = now() - interval '72 hours 1 second', expires_at = now() - interval '1 second' WHERE email = $1`, ['vencido1@exemplo.test']);
    const r = await accept(token);
    expect(r.status).toBe(410);
    expect(r.body.error.code).toBe('TOKEN_INVALID');
    expect(await usersByEmail('vencido1@exemplo.test')).toHaveLength(0);
    expect((await api(app, 'POST', '/v1/auth/invites/inspect', { body: { token } })).status).toBe(410);
  });

  it('um convite vencido não bloqueia novo convite para o mesmo e-mail', async () => {
    await invite('vencido1@exemplo.test');
    const open = await admin.query(`SELECT count(*)::int AS n FROM invites WHERE email = 'vencido1@exemplo.test' AND used_at IS NULL AND revoked_at IS NULL`);
    expect(open.rows[0].n).toBe(1);
  });

  it('token malformado, de outra equipe ou inventado devolve 410', async () => {
    const good = await invite('forjado1@exemplo.test');
    const forged = `${B.tenantId}.${secretOf(good.token)}`; // segredo certo, equipe errada
    expect((await accept(forged)).status).toBe(410);
    expect((await accept('lixo')).status).toBe(410);
    expect((await accept(`${A.tenantId}.${'x'.repeat(43)}`)).status).toBe(410);
    expect(await usersByEmail('forjado1@exemplo.test')).toHaveLength(0);
  });

  it('convite aberto repetido dá 409 CONFLICT; reenviar revoga o aberto e o novo vale', async () => {
    const first = await invite('reenvio1@exemplo.test');
    const dup = await createInvite(app, A.tokens.admin, { email: 'reenvio1@exemplo.test', roles: COACH_ROLES });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('CONFLICT');

    const before = mailsTo(mailDir, 'reenvio1@exemplo.test').length;
    const r = await api<any>(app, 'POST', `/v1/team/invites/${first.invite.id}/resend`, { token: A.tokens.admin, headers: { 'idempotency-key': randomUUID() } });
    expect(r.status, r.text).toBe(200);
    expect(r.body.id).not.toBe(first.invite.id);
    const second = inviteTokenOf(mailsTo(mailDir, 'reenvio1@exemplo.test').at(-1)!);
    issued.push(second);
    expect(mailsTo(mailDir, 'reenvio1@exemplo.test')).toHaveLength(before + 1);
    expect((await accept(first.token)).status).toBe(410); // o token antigo morreu
    expect((await accept(second)).status).toBe(201);
    const used = await api<any>(app, 'POST', `/v1/team/invites/${r.body.id}/resend`, { token: A.tokens.admin, headers: { 'idempotency-key': randomUUID() } });
    expect(used.status).toBe(409); // convite já usado
    expect(used.body.error.code).toBe('CONFLICT');
  });

  it('revogar: o token morre; revogar usado dá 409; id de outra equipe dá 404', async () => {
    const a = await invite('revoga1@exemplo.test');
    expect((await api(app, 'DELETE', `/v1/team/invites/${a.invite.id}`, { token: A.tokens.admin })).status).toBe(204);
    expect((await accept(a.token)).status).toBe(410);
    expect((await api(app, 'DELETE', `/v1/team/invites/${a.invite.id}`, { token: A.tokens.admin })).status).toBe(204); // repetir é inofensivo
    const used = await admin.query(`SELECT id FROM invites WHERE email = 'aceita1@exemplo.test'`);
    const u = await api<Err>(app, 'DELETE', `/v1/team/invites/${used.rows[0].id}`, { token: A.tokens.admin });
    expect([u.status, u.body.error.code]).toEqual([409, 'CONFLICT']);
    expect((await api(app, 'DELETE', `/v1/team/invites/${a.invite.id}`, { token: B.tokens.admin })).status).toBe(404);
    expect((await api(app, 'DELETE', `/v1/team/invites/${randomUUID()}`, { token: A.tokens.admin })).status).toBe(404);
  });

  it('aceites simultâneos do mesmo convite criam um usuário só', async () => {
    const { token } = await invite('corrida1@exemplo.test');
    const rs = await Promise.all(Array.from({ length: 6 }, () => accept(token)));
    const codes = rs.map((r) => r.status).sort();
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    expect(codes.filter((c) => c === 410)).toHaveLength(5);
    expect(await usersByEmail('corrida1@exemplo.test')).toHaveLength(1);
    expect((await admin.query(`SELECT count(*)::int AS n FROM terms_acceptances t JOIN users u ON u.id = t.user_id WHERE u.email = 'corrida1@exemplo.test'`)).rows[0].n).toBe(2);
  });
});

describe('critério 3: EMAIL_IN_USE', () => {
  it('convidar e-mail de outra equipe dá 409 sem dizer a equipe', async () => {
    const r = await createInvite(app, A.tokens.admin, { email: B.emails.coach, roles: COACH_ROLES });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('EMAIL_IN_USE');
    expect(r.text).not.toContain(B.name);
    expect(r.text).not.toContain(B.tenantId);
    expect((await admin.query('SELECT 1 FROM invites WHERE email = $1', [B.emails.coach])).rowCount).toBe(0);
  });

  it('aceitar convite cujo e-mail passou a existir dá 409 e não grava usuário', async () => {
    const { token } = await invite('depois1@exemplo.test');
    await admin.query(
      `INSERT INTO users (tenant_id, email, name, password_hash, is_coach) VALUES ($1, 'depois1@exemplo.test', 'Outra Pessoa', 'x', true)`, [B.tenantId]);
    const r = await accept(token);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('EMAIL_IN_USE');
    expect((await usersByEmail('depois1@exemplo.test')).filter((u) => u.tenant_id === A.tenantId)).toHaveLength(0);
    expect((await admin.query(`SELECT used_at FROM invites WHERE email = 'depois1@exemplo.test'`)).rows[0].used_at).toBeNull();
  });
});

describe('critério 5: tratador do convite dentro da transação do aceite', () => {
  it('o aluno escolhe equipamentos no convite e o treinador vinculado lê a lista na ficha', async () => {
    const email = 'aluno-equipamento@exemplo.test';
    const { token } = await invite(email, ATHLETE_ROLES, { coachId: A.coachId });
    const info = await api<any>(app, 'POST', '/v1/auth/invites/inspect', { body: { token } });
    expect(info.body.equipmentOptions).toContainEqual({ code: 'band', namePt: 'Elástico' });
    const birthDate = await brasiliaDate(admin, '-30 years');
    expect((await accept(token, { birthDate, equipment: ['nao_existe'] })).status).toBe(422);
    expect(await usersByEmail(email)).toHaveLength(0);
    const ok = await accept(token, { birthDate, equipment: ['dumbbell', 'band'] });
    expect(ok.status, ok.text).toBe(201);
    const sheet = await api<any>(app, 'GET', `/v1/athletes/${ok.body.user.id}/profile`, { token: A.tokens.coach });
    expect(sheet.body).toMatchObject({ equipment: ['band', 'dumbbell'], complete: false, bodyweightOnly: false });
  });

  it('recebe o evento dentro da transação; se lança erro, o aceite inteiro é desfeito', async () => {
    const bus = app.get(InviteAcceptedBus);
    const seen: Array<{ inTx: boolean; coachId: string | null; isAthlete: boolean; invitedBy: string | null; tenantId: string }> = [];
    let fail = false;
    bus.register({
      async handle(e) {
        seen.push({ inTx: currentContext()?.inTx === true, coachId: e.coachId, isAthlete: e.isAthlete, invitedBy: e.invitedBy, tenantId: e.tenantId });
        if (fail) throw new Error('tratador falhou');
      },
    });
    const birth = await brasiliaDate(admin, '-30 years');
    const { token } = await invite('aluno1@exemplo.test', ATHLETE_ROLES, { coachId: A.coachId });

    fail = true;
    const bad = await accept(token, { birthDate: birth });
    expect(bad.status).toBe(500);
    expect(await usersByEmail('aluno1@exemplo.test')).toHaveLength(0);
    expect((await admin.query(`SELECT count(*)::int AS n FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.email = 'aluno1@exemplo.test'`)).rows[0].n).toBe(0);
    expect((await admin.query(`SELECT used_at FROM invites WHERE email = 'aluno1@exemplo.test'`)).rows[0].used_at).toBeNull();

    fail = false;
    const ok = await accept(token, { birthDate: birth });
    expect(ok.status, ok.text).toBe(201);
    const last = seen.at(-1)!;
    expect(last).toEqual({ inTx: true, coachId: A.coachId, isAthlete: true, invitedBy: A.adminId, tenantId: A.tenantId });
  });
});

describe('critério 8: papéis inválidos', () => {
  it('aluno com papel de administrador ou treinador, sem papel, e coachId inválido devolvem 422 ROLE_INVALID', async () => {
    const cases: Array<[string, any]> = [
      ['aluno e administrador', { email: 'r1@exemplo.test', roles: { admin: true, coach: false, athlete: true } }],
      ['aluno e treinador', { email: 'r2@exemplo.test', roles: { admin: false, coach: true, athlete: true } }],
      ['sem papel', { email: 'r3@exemplo.test', roles: { admin: false, coach: false, athlete: false } }],
      ['coachId com treinador', { email: 'r4@exemplo.test', roles: COACH_ROLES, coachId: A.coachId }],
      ['coachId que é aluno', { email: 'r5@exemplo.test', roles: ATHLETE_ROLES, coachId: A.athleteId }],
      ['coachId de outra equipe', { email: 'r6@exemplo.test', roles: ATHLETE_ROLES, coachId: B.coachId }],
      ['coachId inexistente', { email: 'r7@exemplo.test', roles: ATHLETE_ROLES, coachId: randomUUID() }],
    ];
    for (const [label, body] of cases) {
      const r = await createInvite(app, A.tokens.admin, body);
      expect([label, r.status, r.body.error?.code]).toEqual([label, 422, 'ROLE_INVALID']);
    }
    expect((await admin.query(`SELECT 1 FROM invites WHERE email LIKE 'r_@exemplo.test'`)).rowCount).toBe(0);
  });

  it('coachId de treinador desativado também é recusado', async () => {
    const coach = await admin.query(`INSERT INTO users (tenant_id, email, name, password_hash, is_coach, status) VALUES ($1, 'inativo1@exemplo.test', 'Inativo', 'x', true, 'disabled') RETURNING id`, [A.tenantId]);
    const r = await createInvite(app, A.tokens.admin, { email: 'r8@exemplo.test', roles: ATHLETE_ROLES, coachId: coach.rows[0].id });
    expect([r.status, r.body.error.code]).toEqual([422, 'ROLE_INVALID']);
  });

  it('corpo inválido e e-mail malformado dão 400', async () => {
    expect((await createInvite(app, A.tokens.admin, { email: 'sem-arroba', roles: COACH_ROLES })).status).toBe(400);
    expect((await api(app, 'POST', '/v1/team/invites', { token: A.tokens.admin, body: { email: 'x@y.test' }, headers: { 'idempotency-key': randomUUID() } })).status).toBe(400);
  });
});

describe('equipe B não alcança convite, usuário nem treinador da equipe A', () => {
  it('lista, reenvio e revogação de convite da A pela B devolvem vazio ou 404', async () => {
    const a = await invite('isolado1@exemplo.test');
    const list = await api<any>(app, 'GET', '/v1/team/invites', { token: B.tokens.admin });
    expect(list.status).toBe(200);
    expect(list.text).not.toContain('isolado1@exemplo.test');
    const rs = await api(app, 'POST', `/v1/team/invites/${a.invite.id}/resend`, { token: B.tokens.admin, headers: { 'idempotency-key': randomUUID() } });
    expect(rs.status).toBe(404);
    expect((await admin.query('SELECT revoked_at FROM invites WHERE id = $1', [a.invite.id])).rows[0].revoked_at).toBeNull();
  });
});

describe('critério 13: o e-mail não sai com transação aberta e a falha do envio não inutiliza o convite', () => {
  it('FileMailSender.send dentro de uma transação lança TX_OPEN_DURING_EXTERNAL_CALL e não escreve arquivo', async () => {
    const sender = app.get<FileMailSender>(MAIL_SENDER);
    const db = app.get(Db);
    const n = mails(mailDir).length;
    await expect(
      db.asTenant(A.tenantId, () => db.transaction(() => sender.send({ to: 'x@exemplo.test', subject: 's', text: 't' }))),
    ).rejects.toMatchObject({ code: 'TX_OPEN_DURING_EXTERNAL_CALL' });
    expect(mails(mailDir)).toHaveLength(n);
  });

  it('o serviço de convite envia o e-mail fora da transação', async () => {
    const sender = app.get<FileMailSender>(MAIL_SENDER);
    const spy = vi.spyOn(sender, 'send');
    await invite('foratx1@exemplo.test');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.results[0]!.type).toBe('return');
    spy.mockRestore();
  });

  it('falha do envio: 502 MAIL_FAILED, convite gravado e aberto; reenviar funciona e o novo token vale', async () => {
    const sender = app.get<FileMailSender>(MAIL_SENDER);
    const spy = vi.spyOn(sender, 'send').mockRejectedValueOnce(new Error('disco cheio'));
    const r = await createInvite(app, A.tokens.admin, { email: 'falha1@exemplo.test', roles: COACH_ROLES });
    expect(r.status).toBe(502);
    expect(r.body.error.code).toBe('MAIL_FAILED');
    expect(r.text).not.toContain('disco cheio');
    spy.mockRestore();
    const row = (await admin.query(`SELECT id, revoked_at, used_at FROM invites WHERE email = 'falha1@exemplo.test'`)).rows;
    expect(row).toHaveLength(1);
    expect(row[0]).toMatchObject({ revoked_at: null, used_at: null });
    const rs = await api<any>(app, 'POST', `/v1/team/invites/${row[0].id}/resend`, { token: A.tokens.admin, headers: { 'idempotency-key': randomUUID() } });
    expect(rs.status).toBe(200);
    const t = inviteTokenOf(mailsTo(mailDir, 'falha1@exemplo.test').at(-1)!);
    issued.push(t);
    expect((await accept(t)).status).toBe(201);
  });
});

describe('sigilo: nenhum token emitido aparece em auditoria, idempotência nem resposta', () => {
  it('varre audit_log, idempotency_keys e invites', async () => {
    expect(issued.length).toBeGreaterThan(8);
    const dump = JSON.stringify([
      (await admin.query('SELECT * FROM audit_log')).rows,
      (await admin.query('SELECT * FROM idempotency_keys')).rows,
      (await admin.query('SELECT id, email, state FROM (SELECT id, email, \'x\' AS state FROM invites) i')).rows,
    ]);
    for (const t of issued) {
      expect(dump).not.toContain(secretOf(t));
      expect(dump).not.toContain(t);
    }
    expect((await admin.query('SELECT count(*)::int AS n FROM idempotency_keys')).rows[0].n).toBeGreaterThan(5);
  });
});
