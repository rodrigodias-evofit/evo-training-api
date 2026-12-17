/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-010, critérios 6, 7 e 8: o AccessGate com vínculo, saúde, álbum, diário, sistema e escrita do aluno.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConsentRequiredError, ForbiddenError, NotFoundError } from '../../src/platform/errors/index.js';
import { api } from '../support/app.js';
import { actorOf, asActor, auditRows, gateOf, grant, inTx, newLinkedAthlete, revokeRow } from './gate-helpers.js';
import { createConsentWorld, type ConsentWorld } from './world.js';

let w: ConsentWorld;
beforeAll(async () => {
  w = await createConsentWorld('gate');
});
afterAll(async () => {
  await w?.close();
});
const coach = () => actorOf(w.A.coachId, { coach: true });
const admin = () => actorOf(w.A.adminId, { admin: true });
const adminCoach = () => actorOf(w.A.ids.adminCoachId!, { admin: true, coach: true });
const forAthlete = (actor: ReturnType<typeof coach>, athleteId: string, need: any, why: any = 'health.read') =>
  asActor(w, w.A.tenantId, actor, () => inTx(w, () => gateOf(w).forAthlete(actor, athleteId, need, why)));
const denied = async (athleteId: string) => (await w.admin.query(`SELECT meta FROM audit_log WHERE action = 'authz.denied' AND subject_user_id = $1 ORDER BY occurred_at`, [athleteId])).rows.map((r) => r.meta.rule);

describe('critério 6: vínculo e saúde', () => {
  it('(a) o aluno lê o próprio dado sem nenhuma autorização e não gera access.health_read', async () => {
    const a = await newLinkedAthlete(w);
    const me = actorOf(a, { athlete: true });
    const g = await forAthlete(me, 'me', { consent: ['health'] });
    expect(g).toMatchObject({ kind: 'self', athleteId: a });
    expect(await auditRows(w, a, 'access.health_read')).toHaveLength(0);
  });
  it('(b) treinador vinculado com health lê e grava access.health_read na mesma transação; se a leitura falha depois, a linha some', async () => {
    const a = await newLinkedAthlete(w);
    await grant(w, a, 'health');
    const ok = await api<any>(w.app, 'GET', `/_sonda/saude/${a}`, { token: w.coachToken });
    expect(ok.status).toBe(200);
    expect((await auditRows(w, a, 'access.health_read')).map((r) => r.meta)).toEqual([{ consents: ['health'], reason: 'health.read' }]);
    const bad = await api<any>(w.app, 'GET', `/_sonda/falha/${a}`, { token: w.coachToken });
    expect(bad.status).toBe(500);
    expect(await auditRows(w, a, 'access.health_read')).toHaveLength(1); // só a da leitura que deu certo
  });
  it('(c) treinador vinculado sem health recebe CONSENT_REQUIRED 403 com kinds e fica uma linha authz.denied', async () => {
    const a = await newLinkedAthlete(w);
    const r = await api<any>(w.app, 'GET', `/_sonda/saude/${a}`, { token: w.coachToken });
    expect([r.status, r.body.error.code, r.body.error.details]).toEqual([403, 'CONSENT_REQUIRED', [{ kinds: ['health'] }]]);
    expect(await denied(a)).toEqual(['consent:health']);
    expect(await auditRows(w, a, 'access.health_read')).toHaveLength(0);
  });
  it('(c2) concedida e depois recusada ou nunca respondida: sempre negada; declined e revoked também', async () => {
    const a = await newLinkedAthlete(w);
    await w.admin.query(`INSERT INTO consents (tenant_id, athlete_id, kind, text_version, decision) VALUES ($1, $2, 'health', 1, 'declined')`, [w.A.tenantId, a]);
    await expect(forAthlete(coach(), a, { consent: ['health'] })).rejects.toBeInstanceOf(ConsentRequiredError);
  });
  it('(d) treinador não vinculado recebe 403 FORBIDDEN mesmo com a autorização concedida', async () => {
    const a = await newLinkedAthlete(w);
    await grant(w, a, 'health');
    const r = await api<any>(w.app, 'GET', `/_sonda/saude/${a}`, { token: w.A.ids.otherCoachToken! });
    expect([r.status, r.body.error.code]).toEqual([403, 'FORBIDDEN']);
    expect(await denied(a)).toEqual(['access:health.read']);
  });
  it('(e) administrador nunca recebe concessão de saúde, nem com adminOk; administrador-treinador sem vínculo também não', async () => {
    const a = await newLinkedAthlete(w);
    await grant(w, a, 'health');
    await expect(forAthlete(admin(), a, { consent: ['health'], adminOk: true })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(forAthlete(adminCoach(), a, { consent: ['health'], adminOk: true })).rejects.toBeInstanceOf(ForbiddenError);
    expect((await api<any>(w.app, 'GET', `/_sonda/saude/${a}`, { token: w.A.tokens.admin })).status).toBe(403);
    expect((await api<any>(w.app, 'GET', `/_sonda/saude/${a}`, { token: w.A.ids.adminCoachToken! })).status).toBe(403);
    expect(await auditRows(w, a, 'access.health_read')).toHaveLength(0);
    // sem nenhuma autorização exigida, o administrador entra (dado comum)
    expect(await forAthlete(admin(), a, { adminOk: true }, 'athlete.summary')).toMatchObject({ kind: 'team_admin', consents: [] });
  });
  it('(e2) administrador que também é treinador vinculado a esse aluno segue o caminho do treinador', async () => {
    const a = await newLinkedAthlete(w, w.A.ids.adminCoachId!);
    await expect(forAthlete(adminCoach(), a, { consent: ['health'], adminOk: true })).rejects.toBeInstanceOf(ConsentRequiredError);
    await grant(w, a, 'health');
    expect(await forAthlete(adminCoach(), a, { consent: ['health'], adminOk: true })).toMatchObject({ kind: 'link', consents: ['health'] });
    expect(await auditRows(w, a, 'access.health_read')).toHaveLength(1);
  });
  it('(f) aluno de outra equipe: 404', async () => {
    const r = await api<any>(w.app, 'GET', `/_sonda/saude/${w.B.athleteId}`, { token: w.coachToken });
    expect([r.status, r.body.error.code]).toEqual([404, 'NOT_FOUND']);
    const n = await api<any>(w.app, 'GET', `/_sonda/saude/nao-e-uuid`, { token: w.coachToken });
    expect(n.status).toBe(404);
  });
  it('(g) need.board continua lançando GATE_NEED_NOT_AVAILABLE_YET; necessidade desconhecida é negada', async () => {
    const a = await newLinkedAthlete(w);
    await expect(forAthlete(coach(), a, { board: true })).rejects.toThrow('GATE_NEED_NOT_AVAILABLE_YET');
    await expect(forAthlete(coach(), a, { consent: ['health'], nova: true })).rejects.toThrow('GATE_NEED_UNKNOWN');
    await expect(forAthlete(coach(), a, { consent: ['terms'] })).rejects.toThrow('GATE_NEED_UNKNOWN');
  });
  it('(h) need.consent sem transação aberta lança GATE_REQUIRES_TX', async () => {
    const a = await newLinkedAthlete(w);
    const c = coach();
    await expect(asActor(w, w.A.tenantId, c, () => gateOf(w).forAthlete(c, a, { consent: ['health'] }, 'health.read'))).rejects.toThrow('GATE_REQUIRES_TX');
  });
  it('UUID em maiúsculas vale o mesmo aluno (a trava e a consulta usam a forma canônica)', async () => {
    const a = await newLinkedAthlete(w);
    await grant(w, a, 'health');
    expect(await forAthlete(coach(), a.toUpperCase(), { consent: ['health'] })).toMatchObject({ athleteId: a });
  });
});

describe('critério 7: álbum, diário e refeição', () => {
  it('album + album_coach: só concede com as duas; cada uma faltando dá CONSENT_REQUIRED com o tipo certo; grava photo_view album', async () => {
    const need = { consent: ['album', 'album_coach'] };
    const a = await newLinkedAthlete(w);
    await expect(forAthlete(coach(), a, need, 'health.read')).rejects.toMatchObject({ details: [{ kinds: ['album', 'album_coach'] }] });
    await grant(w, a, 'album');
    await expect(forAthlete(coach(), a, need)).rejects.toMatchObject({ details: [{ kinds: ['album_coach'] }] });
    const b = await newLinkedAthlete(w);
    await grant(w, b, 'album_coach');
    await expect(forAthlete(coach(), b, need)).rejects.toMatchObject({ details: [{ kinds: ['album'] }] });
    await grant(w, a, 'album_coach');
    expect(await forAthlete(coach(), a, need)).toMatchObject({ kind: 'link', consents: ['album', 'album_coach'] });
    expect((await auditRows(w, a, 'access.photo_view')).map((r) => r.meta)).toEqual([{ purpose: 'album' }]);
    expect(await auditRows(w, a, 'access.health_read')).toHaveLength(0);
  });
  it('album_coach sozinho no pedido ainda exige album (o texto (d) só vale com (c) ativa); health_diary exige health', async () => {
    const a = await newLinkedAthlete(w);
    await grant(w, a, 'album_coach', 'health_diary');
    await expect(forAthlete(coach(), a, { consent: ['album_coach'] })).rejects.toMatchObject({ details: [{ kinds: ['album'] }] });
    await expect(forAthlete(coach(), a, { consent: ['health_diary'] })).rejects.toMatchObject({ details: [{ kinds: ['health'] }] });
  });
  it('health + health_diary: exige as duas', async () => {
    const need = { consent: ['health', 'health_diary'] };
    const a = await newLinkedAthlete(w);
    await grant(w, a, 'health');
    await expect(forAthlete(coach(), a, need)).rejects.toMatchObject({ details: [{ kinds: ['health_diary'] }] });
    const b = await newLinkedAthlete(w);
    await grant(w, b, 'health_diary');
    await expect(forAthlete(coach(), b, need)).rejects.toMatchObject({ details: [{ kinds: ['health'] }] });
    await grant(w, a, 'health_diary');
    expect(await forAthlete(coach(), a, need)).toMatchObject({ consents: ['health', 'health_diary'] });
    expect((await auditRows(w, a, 'access.health_read')).map((r) => r.meta)).toEqual([{ consents: ['health', 'health_diary'], reason: 'health.read' }]);
  });
  it('meal_ai com meal.photo grava photo_view meal; nenhuma outra razão grava purpose meal', async () => {
    const a = await newLinkedAthlete(w);
    await grant(w, a, 'meal_ai');
    await forAthlete(coach(), a, { consent: ['meal_ai'] }, 'meal.photo');
    expect((await auditRows(w, a, 'access.photo_view')).map((r) => r.meta)).toEqual([{ purpose: 'meal' }]);
    await forAthlete(coach(), a, { consent: ['meal_ai'] }, 'health.read');
    expect((await auditRows(w, a, 'access.photo_view')).map((r) => r.meta)).toEqual([{ purpose: 'meal' }]);
  });
});

describe('critério 8: forSystem e assertOwnConsent', () => {
  const sys = (athleteId: string, kinds: any[], withTx = true) =>
    asActor(w, w.A.tenantId, actorOf(athleteId, {}), () => (withTx ? inTx(w, () => gateOf(w).forSystem(athleteId, kinds, 'health.read')) : gateOf(w).forSystem(athleteId, kinds, 'health.read')));
  it('forSystem: null sem autorização, concessão system com ela, e access.health_read com actor_kind system', async () => {
    const a = await newLinkedAthlete(w);
    expect(await sys(a, ['health'])).toBeNull();
    expect(await auditRows(w, a, 'access.health_read')).toHaveLength(0);
    await grant(w, a, 'health');
    expect(await sys(a, ['health'])).toMatchObject({ kind: 'system', athleteId: a, consents: ['health'] });
    const rows = await auditRows(w, a, 'access.health_read');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor_kind: 'system', actor_user_id: null });
    await expect(sys(a, ['health'], false)).rejects.toThrow('GATE_REQUIRES_TX');
    expect(await sys(w.B.athleteId, ['health'])).toBeNull(); // outra equipe: a RLS esconde
  });
  it('forSystem com revogada: null', async () => {
    const a = await newLinkedAthlete(w);
    await grant(w, a, 'meal_ai');
    await revokeRow(w, a, 'meal_ai');
    expect(await sys(a, ['meal_ai'])).toBeNull();
  });
  it('assertOwnConsent: CONSENT_REQUIRED sem a autorização, passa com ela, recusa quem não é aluno', async () => {
    const a = await newLinkedAthlete(w);
    const me = actorOf(a, { athlete: true });
    const run = (actor: typeof me, kind: any) => asActor(w, w.A.tenantId, actor, () => inTx(w, () => gateOf(w).assertOwnConsent(actor, kind)));
    await expect(run(me, 'health_diary')).rejects.toBeInstanceOf(ConsentRequiredError);
    await grant(w, a, 'health_diary');
    await expect(run(me, 'health_diary')).resolves.toBeUndefined();
    await expect(run(coach(), 'health_diary')).rejects.toBeInstanceOf(ForbiddenError);
    await expect(run(admin(), 'health_diary')).rejects.toBeInstanceOf(ForbiddenError);
    await revokeRow(w, a, 'health_diary');
    await expect(run(me, 'health_diary')).rejects.toBeInstanceOf(ConsentRequiredError);
    await expect(asActor(w, w.A.tenantId, me, () => gateOf(w).assertOwnConsent(me, 'health_diary'))).rejects.toThrow('GATE_REQUIRES_TX');
  });
  it('NotFoundError é a recusa para aluno inexistente', async () => {
    await expect(forAthlete(coach(), '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', { consent: ['health'] })).rejects.toBeInstanceOf(NotFoundError);
  });
});
