/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-011, critérios 7, 8 e 9: lesão é dado de saúde. Sem a autorização `health` vigente, ninguém grava, o treinador não lê,
// e nenhuma resposta revela que existe lesão guardada. O administrador nunca vê lesão.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AccessGate, ConsentRevokedRegistry } from '../../src/modules/access/index.js';
import { InjuryService } from '../../src/modules/athletes/index.js';
import { api } from '../support/app.js';
import { sealHealth } from '../support/health-text.js';
import { actorOf, asActor, auditRows, inTx } from '../consent/gate-helpers.js';
import { createConsentWorld, type ConsentWorld } from '../consent/world.js';
import { errBody, rows, student, type Student } from './support.js';

let w: ConsentWorld;
const control = { failHealth: false };
beforeAll(async () => {
  w = await createConsentWorld('athinjury', 20);
  // tratador de teste, registrado depois do tratador do módulo: se lançar erro, a revogação inteira (e o apagamento) é desfeita
  w.app.get(ConsentRevokedRegistry).register({
    kinds: ['health'],
    async onRevoked() {
      if (control.failHealth) throw new Error('TRATADOR_FALHOU');
    },
  });
});
afterAll(async () => {
  await w?.close();
});

const NOTE = 'FRASE-SENTINELA-NOTA-DE-SAUDE-9137';
const inj = (id: string) => `/v1/athletes/${id}/injuries`;
const listAs = (id: string, token: string) => api<any>(w.app, 'GET', inj(id), { token });
const postAs = (id: string, token: string, b: unknown) => api<any>(w.app, 'POST', inj(id), { token, body: b });
const patchAs = (id: string, injuryId: string, token: string, b: unknown) => api<any>(w.app, 'PATCH', `${inj(id)}/${injuryId}`, { token, body: b });
const knee = { region: 'knee', startedOn: '2026-01-05' };
const stored = async (id: string) => (await rows(w, 'SELECT id, region, pattern_code, CASE WHEN note_enc IS NULL THEN NULL ELSE \'(cifrada)\' END AS note, status, to_char(started_on, \'YYYY-MM-DD\') AS started_on, to_char(closed_on, \'YYYY-MM-DD\') AS closed_on FROM injuries WHERE athlete_id = $1 ORDER BY id', [id]));
/** Aluno com a autorização health. */
const withHealth = async (coachId: string | null = w.A.coachId): Promise<Student> => {
  const s = await student(w, coachId);
  expect((await s.decide('health', 'granted')).status).toBe(200);
  return s;
};
/** Lesão guardada no banco sem passar pela API (simula dado que existe e que a revogação manteve). */
const seed = async (athleteId: string, region = 'knee', note: string | null = NOTE) => {
  const id = randomUUID();
  await w.admin.query(`INSERT INTO injuries (id, tenant_id, athlete_id, region, note_enc, status, started_on, recorded_by) VALUES ($1, $2, $3, $4, $5, 'active', '2026-01-05', $6)`, [
    id, w.A.tenantId, athleteId, region, sealHealth('injuries', w.A.tenantId, id, note), w.A.coachId,
  ]);
  return id;
};

describe('critério 7 (a): sem a autorização health, ninguém grava', () => {
  it('POST do treinador vinculado e do aluno dão CONSENT_REQUIRED com os tipos que faltam, e nada é gravado', async () => {
    const s = await student(w);
    for (const token of [w.coachToken, s.token]) {
      const r = await postAs(token === s.token ? 'me' : s.id, token, { ...knee, note: NOTE });
      expect(errBody(r)).toMatchObject({ status: 403, code: 'CONSENT_REQUIRED', details: [{ kinds: ['health'] }] });
      expect(r.text).not.toContain(NOTE);
    }
    expect(await stored(s.id)).toEqual([]);
  });
  it('aluno que recusou a autorização também não grava', async () => {
    const s = await student(w);
    await s.decide('health', 'declined');
    expect((await postAs('me', s.token, knee)).body.error.code).toBe('CONSENT_REQUIRED');
    expect(await stored(s.id)).toEqual([]);
  });
  it('PATCH sem a autorização dá CONSENT_REQUIRED mesmo para uma lesão que existe, e nada muda', async () => {
    const s = await student(w);
    const id = await seed(s.id);
    for (const token of [w.coachToken, s.token]) {
      const r = await patchAs(token === s.token ? 'me' : s.id, id, token, { status: 'closed' });
      expect([r.status, r.body.error.code]).toEqual([403, 'CONSENT_REQUIRED']);
    }
    expect((await stored(s.id))[0]).toMatchObject({ status: 'active', closed_on: null });
  });
});

describe('critério 7 (b): a leitura do treinador não revela se existe lesão', () => {
  it('sem health, o corpo é o mesmo para quem tem lesão guardada e para quem nunca teve', async () => {
    const empty = await student(w);
    const full = await student(w);
    await seed(full.id);
    await seed(full.id, 'shoulder');
    const a = await listAs(empty.id, w.coachToken);
    const b = await listAs(full.id, w.coachToken);
    expect(errBody(a)).toMatchObject({ status: 403, code: 'CONSENT_REQUIRED', details: [{ kinds: ['health'] }] });
    expect(errBody(b)).toEqual(errBody(a));
    expect(Object.keys(a.body.error).sort()).toEqual(Object.keys(b.body.error).sort());
    expect(b.text).not.toContain(NOTE);
    expect(b.text).not.toContain('knee');
  });
  it('autorização revogada: a leitura do treinador na requisição seguinte dá CONSENT_REQUIRED (critério 8)', async () => {
    const s = await withHealth();
    await postAs(s.id, w.coachToken, knee);
    expect((await listAs(s.id, w.coachToken)).body.injuries).toHaveLength(1);
    await s.decide('health', 'revoked');
    const r = await listAs(s.id, w.coachToken);
    expect([r.status, r.body.error.code]).toEqual([403, 'CONSENT_REQUIRED']);
  });
});

describe('critério 7 (c): aluno com a autorização desativada', () => {
  it('revogada com os dados mantidos: GET do aluno devolve lista vazia e hiddenByConsent; as linhas continuam; ao reativar, as lesões voltam', async () => {
    const s = await withHealth();
    const created = await postAs('me', s.token, { ...knee, note: NOTE });
    expect(created.status).toBe(201);
    await s.decide('health', 'revoked');
    const hidden = await listAs('me', s.token);
    expect([hidden.status, hidden.body]).toEqual([200, { injuries: [], hiddenByConsent: true }]);
    expect(hidden.text).not.toContain(NOTE);
    expect(await stored(s.id)).toHaveLength(1);
    expect((await postAs('me', s.token, { region: 'hip', startedOn: '2026-01-05' })).body.error.code).toBe('CONSENT_REQUIRED');
    expect((await s.decide('health', 'granted')).status).toBe(200);
    const back = await listAs('me', s.token);
    expect([back.body.hiddenByConsent, back.body.injuries.map((i: any) => [i.id, i.note])]).toEqual([false, [[created.body.id, NOTE]]]);
  });
  it('nunca autorizou: o aluno recebe hiddenByConsent mesmo sem lesão (a resposta não diz se há lesão guardada)', async () => {
    const s = await student(w);
    expect((await listAs('me', s.token)).body).toEqual({ injuries: [], hiddenByConsent: true });
  });
});

describe('critério 7 (d): com a autorização, treinador e aluno criam, leem e encerram', () => {
  it('o treinador cria, lê e encerra; a lista põe as ativas primeiro e depois started_on e id decrescentes', async () => {
    const s = await withHealth();
    const a = await postAs(s.id, w.coachToken, { region: 'knee', startedOn: '2026-01-05', note: 'nota um' });
    expect(a.status).toBe(201);
    expect(a.body).toEqual({ id: a.body.id, region: 'knee', patternCode: null, note: 'nota um', status: 'active', startedOn: '2026-01-05', closedOn: null, recordedBy: w.A.coachId });
    const b = await postAs(s.id, w.coachToken, { region: 'shoulder', patternCode: 'squat', startedOn: '2026-03-01' });
    const c = await postAs(s.id, w.coachToken, { region: 'hip', startedOn: '2026-02-01' });
    await patchAs(s.id, c.body.id, w.coachToken, { status: 'closed', closedOn: '2026-02-10' });
    const l = await listAs(s.id, w.coachToken);
    expect(l.body.hiddenByConsent).toBe(false);
    expect(l.body.injuries.map((i: any) => i.id)).toEqual([b.body.id, a.body.id, c.body.id]); // ativas (03-01, 01-05), depois a encerrada
    expect(l.body.injuries.map((i: any) => i.status)).toEqual(['active', 'active', 'closed']);
  });
  it('o aluno cria, lê e encerra a própria lesão e o recordedBy é o aluno', async () => {
    const s = await withHealth();
    const a = await postAs('me', s.token, { ...knee, note: 'minha nota' });
    expect([a.status, a.body.recordedBy]).toEqual([201, s.id]);
    expect((await listAs('me', s.token)).body.injuries[0].note).toBe('minha nota');
    const closed = await patchAs('me', a.body.id, s.token, { status: 'closed', closedOn: '2026-01-20' });
    expect([closed.status, closed.body.status, closed.body.closedOn]).toEqual([200, 'closed', '2026-01-20']);
  });
  it('região "other" é aceita', async () => {
    const s = await withHealth();
    expect((await postAs(s.id, w.coachToken, { region: 'other', startedOn: '2026-01-05' })).status).toBe(201);
  });
  it('o aluno não grava nem lê lesão de outro aluno', async () => {
    const a = await withHealth();
    const b = await withHealth();
    await seed(b.id);
    expect((await listAs(b.id, a.token)).status).toBe(403);
    expect((await postAs(b.id, a.token, knee)).status).toBe(403);
    expect(await stored(a.id)).toEqual([]);
  });
});

describe('critério 7 (e): o administrador nunca recebe lesão', () => {
  it('403 em GET, POST e PATCH, com e sem a autorização, também quando acumula o papel de treinador sem vínculo', async () => {
    const withC = await withHealth();
    const without = await student(w);
    const i1 = await seed(withC.id);
    const i2 = await seed(without.id);
    for (const token of [w.A.tokens.admin, w.A.ids.adminCoachToken!]) {
      for (const [s, i] of [[withC, i1], [without, i2]] as const) {
        expect((await listAs(s.id, token)).status).toBe(403);
        expect((await postAs(s.id, token, knee)).status).toBe(403);
        expect((await patchAs(s.id, i, token, { status: 'closed' })).status).toBe(403);
      }
    }
    expect((await stored(withC.id))[0]!.status).toBe('active');
    expect((await stored(withC.id)).length + (await stored(without.id)).length).toBe(2);
  });
  it('o administrador não aparece como autor: a auditoria de leitura de saúde só traz o treinador', async () => {
    const s = await withHealth();
    await listAs(s.id, w.A.tokens.admin);
    expect(await auditRows(w, s.id, 'access.health_read')).toHaveLength(0);
  });
});

describe('critério 7 (f) e (g): vínculo e equipe', () => {
  it('treinador sem vínculo recebe 403 em GET, POST e PATCH, com a autorização concedida', async () => {
    const s = await withHealth();
    const i = await seed(s.id);
    const other = w.A.ids.otherCoachToken!;
    expect((await listAs(s.id, other)).status).toBe(403);
    expect((await postAs(s.id, other, knee)).status).toBe(403);
    expect((await patchAs(s.id, i, other, { status: 'closed' })).status).toBe(403);
    expect((await stored(s.id))).toHaveLength(1);
  });
  it('outra equipe recebe 404 (treinador e aluno), e a lesão de outro aluno sob o próprio caminho é 404', async () => {
    const s = await withHealth();
    const i = await seed(s.id);
    for (const token of [w.B.tokens.coach, w.B.tokens.athlete]) {
      expect((await listAs(s.id, token)).status).toBe(404);
      expect((await postAs(s.id, token, knee)).status).toBe(404);
      expect((await patchAs(s.id, i, token, { status: 'closed' })).status).toBe(404);
    }
    // lesão de outro aluno da mesma equipe, pedida pelo caminho do aluno errado
    const mine = await withHealth();
    expect((await patchAs(mine.id, i, w.coachToken, { status: 'closed' })).status).toBe(404);
    expect((await patchAs('me', i, mine.token, { status: 'closed' })).status).toBe(404);
    expect((await stored(s.id))[0]!.status).toBe('active');
  });
});

describe('critério 7 (h), (i) e (j): conflito e validação', () => {
  it('lesão ativa na mesma região e no mesmo padrão dá CONFLICT; depois de encerrada, passa; padrão diferente passa', async () => {
    const s = await withHealth();
    const first = await postAs(s.id, w.coachToken, knee);
    expect((await postAs(s.id, w.coachToken, knee)).body.error.code).toBe('CONFLICT');
    expect((await postAs('me', s.token, knee)).status).toBe(409);
    expect((await postAs(s.id, w.coachToken, { ...knee, patternCode: 'squat' })).status).toBe(201);
    expect((await postAs(s.id, w.coachToken, { ...knee, patternCode: 'squat' })).status).toBe(409);
    expect((await patchAs(s.id, first.body.id, w.coachToken, { status: 'closed' })).status).toBe(200);
    expect((await postAs(s.id, w.coachToken, knee)).status).toBe(201);
    expect(await stored(s.id)).toHaveLength(3);
  });
  it('PATCH com closed sem closedOn usa hoje; lesão já encerrada dá 422 (não reabre, não muda a nota)', async () => {
    const s = await withHealth();
    const a = await postAs(s.id, w.coachToken, knee);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
    const r = await patchAs(s.id, a.body.id, w.coachToken, { status: 'closed' });
    expect([r.status, r.body.closedOn]).toEqual([200, today]);
    for (const b of [{ status: 'closed' }, { note: 'mudou' }, { note: null }]) {
      const again = await patchAs(s.id, a.body.id, w.coachToken, b);
      expect([again.status, again.body.error.code], JSON.stringify(b)).toEqual([422, 'VALIDATION_FAILED']);
    }
    expect((await stored(s.id))[0]).toMatchObject({ status: 'closed', note: null });
  });
  it('PATCH: nota muda só enquanto ativa; closedOn antes do início, futuro ou sem status closed dão 422; corpo vazio dá 400', async () => {
    const s = await withHealth();
    const a = await postAs(s.id, w.coachToken, { ...knee, startedOn: '2026-03-10' });
    const n = await patchAs(s.id, a.body.id, w.coachToken, { note: 'nova nota' });
    expect([n.status, n.body.note, n.body.status]).toEqual([200, 'nova nota', 'active']);
    expect((await patchAs(s.id, a.body.id, w.coachToken, { note: null })).body.note).toBeNull();
    for (const b of [{ status: 'closed', closedOn: '2026-03-09' }, { status: 'closed', closedOn: '2999-01-01' }, { closedOn: '2026-04-01' }]) {
      const r = await patchAs(s.id, a.body.id, w.coachToken, b);
      expect([r.status, r.body.error.code], JSON.stringify(b)).toEqual([422, 'VALIDATION_FAILED']);
    }
    expect((await patchAs(s.id, a.body.id, w.coachToken, {})).status).toBe(400);
    expect((await patchAs(s.id, a.body.id, w.coachToken, { status: 'active' })).status).toBe(400);
    expect((await stored(s.id))[0]).toMatchObject({ status: 'active', closed_on: null });
  });
  it('nota com 301 caracteres, data futura, padrão desconhecido, região ausente ou fora da lista são recusadas, sem gravar e sem ecoar a nota', async () => {
    const s = await withHealth();
    const long = await postAs(s.id, w.coachToken, { ...knee, note: NOTE + 'x'.repeat(301) });
    expect(long.status).toBe(400);
    expect(long.text).not.toContain('FRASE-SENTINELA');
    expect((await postAs(s.id, w.coachToken, { ...knee, startedOn: '2999-01-01', note: NOTE })).status).toBe(422);
    expect((await postAs(s.id, w.coachToken, { ...knee, patternCode: 'nao_existe', note: NOTE })).status).toBe(422);
    const noRegion = await postAs(s.id, w.coachToken, { startedOn: '2026-01-05', note: NOTE });
    expect(noRegion.status).toBe(400);
    expect(noRegion.text).not.toContain('FRASE-SENTINELA');
    expect((await postAs(s.id, w.coachToken, { region: 'cabeca', startedOn: '2026-01-05' })).status).toBe(400);
    // caractere nulo em texto livre é entrada hostil: 400, nunca 500 do banco
    const nul = await postAs(s.id, w.coachToken, { ...knee, note: 'antes\u0000depois' });
    expect(nul.status).toBe(400);
    expect(await stored(s.id)).toEqual([]);
    // 300 caracteres passam
    expect((await postAs(s.id, w.coachToken, { ...knee, note: 'x'.repeat(300) })).status).toBe(201);
  });
  it('data de início de hoje passa; relógio fixo na meia-noite de Brasília: o dia seguinte é futuro', async () => {
    const s = await withHealth();
    const svc = w.app.get(InjuryService);
    const coach = actorOf(w.A.coachId, { coach: true });
    const call = (startedOn: string, now: string, region: 'hip' | 'neck' = 'hip') => asActor(w, w.A.tenantId, coach, () => svc.create(coach, s.id, { region, startedOn }, new Date(now)));
    await expect(call('2027-01-05', '2027-01-05T02:59:59Z')).rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: 422 });
    expect((await call('2027-01-04', '2027-01-05T02:59:59Z')).startedOn).toBe('2027-01-04');
    expect((await call('2027-01-05', '2027-01-05T03:00:00Z', 'neck')).startedOn).toBe('2027-01-05');
    // encerrar sem closedOn usa o dia do relógio dado
    const id = (await stored(s.id)).find((r) => r.started_on === '2027-01-05')!.id as string;
    const closed = await asActor(w, w.A.tenantId, coach, () => svc.update(coach, s.id, id, { status: 'closed' }, new Date('2027-01-06T01:00:00Z')));
    expect(closed.closedOn).toBe('2027-01-05'); // 22:00 de Brasília do dia 5
  });
});

describe('critério 9: auditoria de acesso', () => {
  it('a leitura do treinador grava access.health_read (consents health, reason injury.read) na mesma transação; a do aluno não grava', async () => {
    const s = await withHealth();
    await seed(s.id);
    const before = (await auditRows(w, s.id, 'access.health_read')).length;
    expect((await listAs(s.id, w.coachToken)).status).toBe(200);
    const after = await auditRows(w, s.id, 'access.health_read');
    expect(after).toHaveLength(before + 1);
    expect(after.at(-1)).toMatchObject({ meta: { consents: ['health'], reason: 'injury.read' }, actor_kind: 'user', actor_user_id: w.A.coachId });
    expect((await listAs('me', s.token)).status).toBe(200);
    expect(await auditRows(w, s.id, 'access.health_read')).toHaveLength(before + 1);
  });
  it('a nota nunca vai à auditoria: nenhuma linha de audit_log do aluno contém a nota', async () => {
    const s = await withHealth();
    await postAs(s.id, w.coachToken, { ...knee, note: NOTE });
    await listAs(s.id, w.coachToken);
    const all = await rows(w, `SELECT meta::text AS m FROM audit_log WHERE subject_user_id = $1`, [s.id]);
    expect(all.length).toBeGreaterThan(0);
    expect(all.every((r) => !r.m.includes('SENTINELA'))).toBe(true);
  });
  it('recusa por falta de autorização grava authz.denied sem a nota', async () => {
    const s = await student(w);
    await postAs(s.id, w.coachToken, { ...knee, note: NOTE });
    const denied = await rows(w, `SELECT meta::text AS m FROM audit_log WHERE subject_user_id = $1 AND action = 'authz.denied'`, [s.id]);
    expect(denied.length).toBeGreaterThan(0);
    expect(denied.every((r) => !r.m.includes('SENTINELA') && r.m.includes('consent:health'))).toBe(true);
  });
});

describe('critério 8: activeRestrictionsForGeneration e revogação', () => {
  const svc = () => w.app.get(InjuryService);
  const coach = () => actorOf(w.A.coachId, { coach: true });
  /** Roda como o treinador, dentro da equipe A, com o grant que o gate daria à geração de semana. */
  const asSystem = <T>(athleteId: string, fn: (grant: any) => Promise<T>) =>
    asActor(w, w.A.tenantId, coach(), () => inTx(w, async () => fn(await w.app.get(AccessGate).forSystem(athleteId, ['health'], 'generation.context'))));

  it('sem health: listas vazias e healthConsent false; com health: lesões ativas, regiões e padrões não nulos; a encerrada não aparece', async () => {
    const s = await withHealth();
    await postAs(s.id, w.coachToken, { region: 'shoulder', startedOn: '2026-01-05' });
    await postAs(s.id, w.coachToken, { region: 'knee', patternCode: 'squat', startedOn: '2026-01-06' });
    const done = await postAs(s.id, w.coachToken, { region: 'hip', patternCode: 'hinge', startedOn: '2026-01-07' });
    await patchAs(s.id, done.body.id, w.coachToken, { status: 'closed' });
    const out = await asSystem(s.id, (g) => svc().activeRestrictionsForGeneration(g));
    expect(out.healthConsent).toBe(true);
    expect(out.injuries).toEqual([{ region: 'shoulder', pattern: null, active: true }, { region: 'knee', pattern: 'squat', active: true }]);
    expect(out.regions.sort()).toEqual(['knee', 'shoulder']);
    expect(out.patterns).toEqual(['squat']);
    // uma concessão sem health (aluno olhando a si mesmo): vazio
    const none = await asActor(w, w.A.tenantId, actorOf(s.id, { athlete: true }), () =>
      inTx(w, async () => svc().activeRestrictionsForGeneration(await w.app.get(AccessGate).forAthlete(actorOf(s.id, { athlete: true }), 'me', { link: true }, 'athlete.profile'))));
    expect(none).toEqual({ healthConsent: false, injuries: [], regions: [], patterns: [] });
  });
  it('lesão só de ombro dá regions ["shoulder"]', async () => {
    const s = await withHealth();
    await postAs(s.id, w.coachToken, { region: 'shoulder', startedOn: '2026-01-05' });
    expect((await asSystem(s.id, (g) => svc().activeRestrictionsForGeneration(g))).regions).toEqual(['shoulder']);
  });
  it('gate.forSystem dá null depois da revogação', async () => {
    const s = await withHealth();
    expect(await asSystem(s.id, async (g) => g !== null)).toBe(true);
    await s.decide('health', 'revoked');
    expect(await asSystem(s.id, async (g) => g)).toBeNull();
  });

  it('revogar com eraseData true apaga as lesões do aluno e só as dele; a revogação grava a decisão', async () => {
    const s = await withHealth();
    const other = await withHealth();
    await postAs(s.id, w.coachToken, knee);
    await postAs(s.id, w.coachToken, { region: 'hip', startedOn: '2026-01-05' });
    await postAs(other.id, w.coachToken, knee);
    const r = await s.decide('health', 'revoked', { eraseData: true });
    expect([r.status, r.body.state]).toEqual([200, 'revoked']);
    expect(await stored(s.id)).toEqual([]);
    expect(await stored(other.id)).toHaveLength(1);
    expect((await listAs(s.id, w.coachToken)).body.error.code).toBe('CONSENT_REQUIRED');
  });
  it('revogar sem apagar (ou com eraseData false) mantém as linhas, sem leitura possível', async () => {
    for (const extra of [{}, { eraseData: false }]) {
      const s = await withHealth();
      await postAs(s.id, w.coachToken, { ...knee, note: NOTE });
      expect((await s.decide('health', 'revoked', extra)).status).toBe(200);
      expect(await stored(s.id)).toHaveLength(1);
      expect((await listAs(s.id, w.coachToken)).body.error.code).toBe('CONSENT_REQUIRED');
      const own = await listAs('me', s.token);
      expect(own.body).toEqual({ injuries: [], hiddenByConsent: true });
      expect(own.text).not.toContain(NOTE);
    }
  });
  it('quem revogou sem apagar pode pedir o apagamento depois; o segundo pedido apaga, e repetir não faz mal', async () => {
    const s = await withHealth();
    await postAs(s.id, w.coachToken, knee);
    await postAs(s.id, w.coachToken, { region: 'hip', startedOn: '2026-01-05' });
    await s.decide('health', 'revoked');
    expect(await stored(s.id)).toHaveLength(2);
    expect((await s.decide('health', 'revoked', { eraseData: true })).status).toBe(200);
    expect(await stored(s.id)).toEqual([]);
    expect((await s.decide('health', 'revoked', { eraseData: true })).status).toBe(200); // idempotente
    expect(await stored(s.id)).toEqual([]);
    // reativar e registrar lesão nova depois do apagamento funciona
    await s.decide('health', 'granted');
    expect((await postAs('me', s.token, knee)).status).toBe(201);
  });
  it('se o tratador falhar, a revogação e o apagamento são desfeitos', async () => {
    const s = await withHealth();
    await postAs(s.id, w.coachToken, knee);
    control.failHealth = true;
    try {
      const r = await s.decide('health', 'revoked', { eraseData: true });
      expect(r.status).toBe(500);
    } finally {
      control.failHealth = false;
    }
    expect(await stored(s.id)).toHaveLength(1); // o DELETE do tratador do módulo voltou junto
    expect((await listAs(s.id, w.coachToken)).status).toBe(200); // a autorização continua concedida
    expect(await rows(w, `SELECT 1 FROM consents WHERE athlete_id = $1 AND decision = 'revoked'`, [s.id])).toHaveLength(0);
  });
  it('revogar outro tipo de autorização não apaga lesão', async () => {
    const s = await withHealth();
    await s.decide('health_diary', 'granted');
    await postAs(s.id, w.coachToken, knee);
    await s.decide('health_diary', 'revoked', { eraseData: true });
    expect(await stored(s.id)).toHaveLength(1);
  });
});

// Por último: publicar a versão 2 do texto vale para o resto do banco deste arquivo, e uma aceitação feita na versão 1 passaria a ser recusada.
describe('critério 7 (c2): texto vencido', () => {
  it('texto vencido: escrita do aluno e do treinador e leitura do treinador dão CONSENT_REQUIRED; o aluno vê hiddenByConsent; o novo aceite devolve tudo', async () => {
    const s = await withHealth();
    const id = await seed(s.id);
    expect((await listAs(s.id, w.coachToken)).status).toBe(200);
    await w.admin.query(`INSERT INTO consent_texts (kind, version, body_pt, body_sha256) VALUES ('health', 3, 'Texto novo', sha256(convert_to('Texto novo', 'UTF8')))`);
    expect((await postAs('me', s.token, knee)).body.error.code).toBe('CONSENT_REQUIRED');
    expect((await postAs(s.id, w.coachToken, knee)).body.error.code).toBe('CONSENT_REQUIRED');
    expect((await patchAs(s.id, id, w.coachToken, { status: 'closed' })).body.error.code).toBe('CONSENT_REQUIRED');
    expect((await patchAs('me', id, s.token, { status: 'closed' })).body.error.code).toBe('CONSENT_REQUIRED');
    expect((await listAs(s.id, w.coachToken)).body.error.code).toBe('CONSENT_REQUIRED');
    expect((await listAs('me', s.token)).body).toEqual({ injuries: [], hiddenByConsent: true });
    expect(await stored(s.id)).toHaveLength(1);
    expect((await s.decide('health', 'granted', { textVersion: 3 })).status).toBe(200);
    expect((await listAs(s.id, w.coachToken)).body.injuries).toHaveLength(1);
    expect((await listAs('me', s.token)).body.hiddenByConsent).toBe(false);
    expect((await postAs('me', s.token, { region: 'hip', startedOn: '2026-01-05' })).status).toBe(201);
  });
});
