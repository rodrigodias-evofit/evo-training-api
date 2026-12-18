/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-018, critério 10 (L-41): fila de alertas de dor (rota 67) e marcação como visto (rota 68). O varredor de saúde do HIST-ET-010 cobre conceder, revogar e 403.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { painAlertPageSchema } from '../../src/modules/training/api/sessions.dto.js';
import { api } from '../support/app.js';
import { sealHealth } from '../support/health-text.js';
import { buildTrainingWorld, count, decideHealth, newAthlete, one, op, painData, publishedWeekFor, sessionData, type TrainingWorld } from './harness.js';

let w: TrainingWorld;
beforeAll(async () => { w = await buildTrainingWorld('painroutes'); });
afterAll(async () => { await w?.close(); });

const coach = () => w.A.tokens.coach;
const list = (token = coach(), q = '') => api<any>(w.app, 'GET', `/v1/pain-alerts?unseen=true${q}`, { token });
const reads = (athleteId: string) => count(w, `SELECT count(*) AS n FROM audit_log WHERE action = 'access.health_read' AND subject_user_id = $1`, [athleteId]);

/** Aluno novo vinculado ao treinador, com `health` e alertas gravados pelo caminho real (a sincronização). */
async function student(notes: string[], health = true) {
  const a = await newAthlete(w, w.A, { health });
  const v = await publishedWeekFor(w, a.id);
  const sessionId = randomUUID();
  await one(w, op('session', sessionData(w.A, { weekVersionId: v.versionId }), { id: sessionId }), a.token);
  const ids: string[] = [];
  for (const note of notes) {
    const id = randomUUID();
    if (health) expect((await one(w, op('pain_alert', painData(w.A, sessionId, { note }), { id }), a.token)).result).toBe('applied');
    else await w.admin.query('INSERT INTO pain_alerts (id, tenant_id, athlete_id, session_id, exercise_id, note_enc) VALUES ($1, $2, $3, $4, $5, $6)', [id, w.A.tenantId, a.id, sessionId, w.A.ids.exerciseId, sealHealth('pain_alerts', w.A.tenantId, id, note)]);
    ids.push(id);
  }
  return { ...a, sessionId, ids };
}

describe('rota 67: a fila', () => {
  it('devolve só alertas não vistos de aluno com vínculo e autorização em vigor; a nota aparece; o corpo segue o contrato e não fala de lesão', async () => {
    const ok = await student(['nota do aluno ok']);
    const noConsent = await student(['nota sem autorização'], false);
    const r = await list();
    expect(r.status).toBe(200);
    expect(() => painAlertPageSchema.parse(r.body)).not.toThrow();
    const mine = r.body.items.filter((i: any) => i.athleteId === ok.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ id: ok.ids[0], athleteName: 'Aluno Exemplo Novo', sessionId: ok.sessionId, exerciseId: w.A.ids.exerciseId, seenAt: null, note: 'nota do aluno ok' });
    expect(r.body.items.map((i: any) => i.athleteId)).not.toContain(noConsent.id);
    expect(r.text).not.toContain('nota sem autorização');
    expect(r.text).not.toMatch(/les[aã]o|injur|lesion/i);
    expect(r.headers.get('cache-control')).toBe('no-store');
  });

  it('o gate grava access.health_read uma vez por aluno por chamada, mesmo com vários alertas, e nenhuma linha para quem ele nega', async () => {
    const a = await student(['um', 'dois', 'tres']);
    const denied = await student(['sem autorização'], false);
    const b0 = await reads(a.id);
    await list();
    expect(await reads(a.id)).toBe(b0 + 1);
    await list();
    expect(await reads(a.id)).toBe(b0 + 2);
    expect(await reads(denied.id)).toBe(0);
  });

  it('treinador sem vínculo e treinador de outra equipe não veem nada (200, lista vazia); administrador e aluno recebem 403', async () => {
    const a = await student(['só do vinculado']);
    for (const token of [w.A.ids.otherCoachToken!, w.A.ids.adminCoachToken!, w.B.tokens.coach]) {
      const r = await list(token);
      expect([r.status, r.body.items, r.body.nextCursor], 'sem vínculo').toEqual([200, [], null]);
      expect(r.text).not.toContain(a.id);
    }
    for (const token of [w.A.tokens.admin, a.token]) expect((await list(token)).status).toBe(403);
    expect((await list('')).status).toBe(401);
  });

  it('paginação: mais recente primeiro, nextCursor, fim da lista e cursor ruim', async () => {
    const a = await student(['p1', 'p2', 'p3']);
    const mine = (r: any) => r.body.items.filter((i: any) => i.athleteId === a.id).map((i: any) => i.note);
    const all = await list(coach(), '&limit=100');
    expect(mine(all)).toEqual(['p3', 'p2', 'p1']);
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 100; i++) {
      const page: any = await list(coach(), `&limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      expect(page.status).toBe(200);
      expect(page.body.items.length).toBeLessThanOrEqual(2);
      seen.push(...page.body.items.map((x: any) => x.id));
      cursor = page.body.nextCursor;
      if (!cursor) break;
    }
    expect(cursor).toBeNull();
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toEqual(all.body.items.map((x: any) => x.id));
    expect((await list(coach(), '&cursor=lixo')).status).toBe(400);
    expect((await api<any>(w.app, 'GET', '/v1/pain-alerts?unseen=false', { token: coach() })).status).toBe(400);
    expect((await list(coach(), '&limit=101')).status).toBe(400);
  });
});

describe('rota 68: marcar como visto', () => {
  it('204; grava seen_at e seen_by; repetir mantém o primeiro registro; o alerta sai da fila', async () => {
    const a = await student(['marcar']);
    const id = a.ids[0]!;
    const first = await api<any>(w.app, 'POST', `/v1/pain-alerts/${id}/seen`, { token: coach() });
    expect([first.status, first.text]).toEqual([204, '']);
    const row = (await w.admin.query('SELECT seen_at, seen_by FROM pain_alerts WHERE id = $1', [id])).rows[0];
    expect(row.seen_by).toBe(w.A.coachId);
    expect(row.seen_at).toBeInstanceOf(Date);
    expect((await list()).body.items.some((i: any) => i.id === id)).toBe(false);

    await new Promise((r) => setTimeout(r, 30));
    expect((await api<any>(w.app, 'POST', `/v1/pain-alerts/${id}/seen`, { token: coach() })).status).toBe(204);
    expect((await w.admin.query('SELECT seen_at, seen_by FROM pain_alerts WHERE id = $1', [id])).rows[0]).toEqual(row);
  });

  it('o primeiro seen_by nunca é sobrescrito, mesmo se outro registro anterior existir', async () => {
    const a = await student(['já visto']);
    await w.admin.query(`UPDATE pain_alerts SET seen_at = '2026-12-01T10:00:00Z', seen_by = $2 WHERE id = $1`, [a.ids[0], w.A.ids.otherCoachId]);
    expect((await api<any>(w.app, 'POST', `/v1/pain-alerts/${a.ids[0]}/seen`, { token: coach() })).status).toBe(204);
    const row = (await w.admin.query('SELECT seen_at, seen_by FROM pain_alerts WHERE id = $1', [a.ids[0]])).rows[0];
    expect([row.seen_at.toISOString(), row.seen_by]).toEqual(['2026-12-01T10:00:00.000Z', w.A.ids.otherCoachId]);
  });

  it('404 fora do escopo (inexistente, sem vínculo, outra equipe) com o mesmo corpo; 403 CONSENT_REQUIRED sem autorização vigente, e nada é gravado', async () => {
    const a = await student(['escopo']);
    const strip = (b: any) => ({ ...b.error, requestId: '' });
    const ghost = await api<any>(w.app, 'POST', `/v1/pain-alerts/${randomUUID()}/seen`, { token: coach() });
    const noLink = await api<any>(w.app, 'POST', `/v1/pain-alerts/${a.ids[0]}/seen`, { token: w.A.ids.otherCoachToken! });
    const otherTeam = await api<any>(w.app, 'POST', `/v1/pain-alerts/${a.ids[0]}/seen`, { token: w.B.tokens.coach });
    expect([ghost.status, noLink.status, otherTeam.status]).toEqual([404, 404, 404]);
    expect(strip(noLink.body)).toEqual(strip(ghost.body));
    expect(strip(otherTeam.body)).toEqual(strip(ghost.body));
    expect((await w.admin.query('SELECT seen_at FROM pain_alerts WHERE id = $1', [a.ids[0]])).rows[0].seen_at).toBeNull();

    const bare = await student(['sem autorização'], false);
    const denied = await api<any>(w.app, 'POST', `/v1/pain-alerts/${bare.ids[0]}/seen`, { token: coach() });
    expect([denied.status, denied.body.error.code]).toEqual([403, 'CONSENT_REQUIRED']);
    expect(denied.text).not.toMatch(/les[aã]o|injur|sem autorização/i);
    expect((await w.admin.query('SELECT seen_at FROM pain_alerts WHERE id = $1', [bare.ids[0]])).rows[0].seen_at).toBeNull();

    // a checagem roda também nas chamadas repetidas: marcado, depois revogado, ainda dá 403
    const x = await student(['repetida']);
    expect((await api<any>(w.app, 'POST', `/v1/pain-alerts/${x.ids[0]}/seen`, { token: coach() })).status).toBe(204);
    await decideHealth(w, x.token, 'revoked');
    expect((await api<any>(w.app, 'POST', `/v1/pain-alerts/${x.ids[0]}/seen`, { token: coach() })).body.error.code).toBe('CONSENT_REQUIRED');
  });

  it('alerta apagado pelo aluno responde 404; id que não é uuid responde 400; aluno e administrador recebem 403', async () => {
    const a = await student(['apagar']);
    await one(w, op('pain_alert', painData(w.A, a.sessionId), { id: a.ids[0]!, rev: 2, deleted: true }), a.token);
    expect((await api<any>(w.app, 'POST', `/v1/pain-alerts/${a.ids[0]}/seen`, { token: coach() })).status).toBe(404);
    expect((await api<any>(w.app, 'POST', '/v1/pain-alerts/xxx/seen', { token: coach() })).status).toBe(400);
    for (const token of [a.token, w.A.tokens.admin]) expect((await api<any>(w.app, 'POST', `/v1/pain-alerts/${randomUUID()}/seen`, { token })).status).toBe(403);
  });
});

// Por último: o texto 2 vale para o banco inteiro, e os alunos criados antes dele ficam em texto antigo.
describe('texto antigo (stale)', () => {
  it('autorização em texto antigo: o aluno sai da lista, sem nota e sem erro; depois do novo aceite volta', async () => {
    const a = await student(['nota que não pode vazar']);
    expect((await list()).body.items.some((i: any) => i.athleteId === a.id)).toBe(true);
    const mark = () => api<any>(w.app, 'POST', `/v1/pain-alerts/${a.ids[0]}/seen`, { token: coach() });
    await w.admin.query(`INSERT INTO consent_texts (kind, version, body_pt, body_sha256) VALUES ('health', 3, 'Texto novo', sha256(convert_to('Texto novo', 'UTF8')))`);
    const r = await list();
    expect(r.status).toBe(200);
    expect(r.body.items.some((i: any) => i.athleteId === a.id)).toBe(false);
    expect(r.text).not.toContain('nota que não pode vazar');
    expect((await mark()).body.error.code).toBe('CONSENT_REQUIRED'); // a rota 68 também recusa em texto antigo
    expect((await decideHealth(w, a.token, 'granted', { textVersion: 3 })).status).toBe(200);
    expect((await list()).body.items.some((i: any) => i.athleteId === a.id)).toBe(true);
  });
});
