/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-018, critério 8 (L-4, L-41): sem a autorização `health` em vigor, o alerta de dor não é gravado em lugar nenhum, nem sem a nota.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTrainingWorld, count, decideHealth, freeLimiter, newAthlete, one, op, painData, publishedWeekFor, sessionData, sync, type TrainingWorld } from './harness.js';
import { openHealth } from '../support/health-text.js';

let w: TrainingWorld;
let me: { id: string; token: string };
let sessionId: string;
const NOTE = 'Dor aguda no joelho direito ao agachar';
const total = (sql = 'SELECT count(*) AS n FROM pain_alerts WHERE athlete_id = $1') => count(w, sql, [me.id]);

beforeAll(async () => {
  w = await buildTrainingWorld('painconsent');
  me = await newAthlete(w);
  const v = await publishedWeekFor(w, me.id);
  sessionId = randomUUID();
  expect(await one(w, op('session', sessionData(w.A, { weekVersionId: v.versionId }), { id: sessionId }), me.token)).toMatchObject({ result: 'applied' });
});
afterAll(async () => { await w?.close(); });

const pain = (over: Record<string, unknown> = {}, o: Partial<Parameters<typeof op>[2]> = {}) => op('pain_alert', painData(w.A, sessionId, over), o);
const textsEverywhere = async (needle: string): Promise<number> => {
  // Procura o texto da nota em todas as tabelas que o servidor poderia usar para guardá-lo: alerta, auditoria e sessão.
  // As notas ficam cifradas (migração 031): abre cada uma e procura o texto aberto.
  const opened = async (table: 'pain_alerts' | 'workout_sessions') =>
    (await w.admin.query(`SELECT id, tenant_id, note_enc FROM ${table} WHERE note_enc IS NOT NULL`)).rows
      .filter((r) => (openHealth(table, r.tenant_id, r.id, r.note_enc) ?? '').toLowerCase().includes(needle.toLowerCase())).length;
  const a = await opened('pain_alerts');
  const b = await count(w, `SELECT count(*) AS n FROM audit_log WHERE meta::text ILIKE $1 OR action ILIKE $1`, [`%${needle}%`]);
  const c = await opened('workout_sessions');
  return a + b + c;
};

describe('sem a autorização (a)', () => {
  it('nunca concedida: rejected/CONSENT_REQUIRED, ação retry_after_consent, zero linha (com e sem nota) e a nota não aparece em lugar nenhum', async () => {
    for (const [i, data] of [{ note: NOTE }, { note: null }].entries()) {
      const r = await one(w, pain(data), me.token);
      expect(r, `variação ${i}`).toMatchObject({ result: 'rejected', code: 'CONSENT_REQUIRED', action: 'retry_after_consent' });
    }
    expect(await total()).toBe(0);
    expect(await textsEverywhere('joelho direito')).toBe(0);
  });

  it('a autorização é conferida ANTES de tudo: dado inválido, sessão que não existe e apagar também voltam CONSENT_REQUIRED', async () => {
    expect((await one(w, pain({ extra: 1 }), me.token)).code).toBe('CONSENT_REQUIRED');
    expect((await one(w, pain({ sessionId: randomUUID() }), me.token)).code).toBe('CONSENT_REQUIRED');
    expect((await one(w, pain({}, { rev: 2, deleted: true }), me.token)).code).toBe('CONSENT_REQUIRED');
    expect(await total()).toBe(0);
  });

  it('o lote continua: a sessão do mesmo lote é aplicada e só a dor é recusada', async () => {
    const s2 = randomUUID();
    const v = (await w.admin.query('SELECT id FROM week_versions v WHERE EXISTS (SELECT 1 FROM weeks x WHERE x.id = v.week_id AND x.athlete_id = $1)', [me.id])).rows[0].id;
    freeLimiter(w);
    const r = await sync(w, [op('session', sessionData(w.A, { weekVersionId: v }), { id: s2 }), op('pain_alert', painData(w.A, s2))], me.token);
    expect(r.body.results.map((x: any) => x.code ?? x.result)).toEqual(['applied', 'CONSENT_REQUIRED']);
    expect(await total()).toBe(0);
  });

  it('autorização recusada (declined) também não grava', async () => {
    const other = await newAthlete(w);
    await w.admin.query(`INSERT INTO consents (tenant_id, athlete_id, kind, text_version, decision) VALUES ($1, $2, 'health', 1, 'declined')`, [w.A.tenantId, other.id]);
    expect((await one(w, pain(), other.token)).code).toBe('CONSENT_REQUIRED');
    expect(await count(w, 'SELECT count(*) AS n FROM pain_alerts WHERE athlete_id = $1', [other.id])).toBe(0);
  });
});

describe('com a autorização em vigor, depois da revogação e do texto antigo', () => {
  it('concedida (rota 39): grava a linha inteira, com a nota; reenviar dá duplicate', async () => {
    expect((await decideHealth(w, me.token, 'granted')).status).toBe(200);
    const id = randomUUID();
    expect(await one(w, pain({ note: NOTE }, { id }), me.token)).toMatchObject({ result: 'applied', serverRev: 1, action: 'remove' });
    const row = (await w.admin.query('SELECT tenant_id, note_enc, athlete_id, session_id FROM pain_alerts WHERE id = $1', [id])).rows[0];
    expect({ note: openHealth('pain_alerts', row.tenant_id, id, row.note_enc), athlete_id: row.athlete_id, session_id: row.session_id }).toEqual({ note: NOTE, athlete_id: me.id, session_id: sessionId });
    expect(await one(w, pain({ note: NOTE }, { id }), me.token)).toMatchObject({ result: 'duplicate', serverRev: 1 });
    expect(await total()).toBe(1);
  });

  it('com a autorização: sessão ausente é PARENT_MISSING e exercício de outra equipe é VALIDATION; apagar com a autorização grava deleted_at', async () => {
    expect((await one(w, pain({ sessionId: randomUUID() }), me.token)).code).toBe('PARENT_MISSING');
    expect((await one(w, pain({ exerciseId: w.B.ids.exerciseId }), me.token)).code).toBe('VALIDATION');
    const id = randomUUID();
    await one(w, pain({}, { id }), me.token);
    expect(await one(w, pain({}, { id, rev: 2, deleted: true }), me.token)).toMatchObject({ result: 'applied', serverRev: 2 });
    expect((await w.admin.query('SELECT deleted_at FROM pain_alerts WHERE id = $1', [id])).rows[0].deleted_at).not.toBeNull();
  });

  it('revogada: volta a recusar, nada novo é gravado e reenvio de operação antiga também é recusado', async () => {
    const before = await total();
    const old = pain({ note: 'dor antiga' });
    expect((await one(w, old, me.token)).result).toBe('applied');
    expect((await decideHealth(w, me.token, 'revoked')).status).toBe(200);
    const r = await one(w, pain({ note: 'dor depois de revogar' }), me.token);
    expect(r).toMatchObject({ result: 'rejected', code: 'CONSENT_REQUIRED' });
    expect((await one(w, old, me.token)).code).toBe('CONSENT_REQUIRED');
    expect(await total()).toBe(before + 1);
    expect(await textsEverywhere('depois de revogar')).toBe(0);
  });

  it('texto antigo (stale): concedida no texto 1 com o texto 2 vigente é recusada, zero linha nova; depois do novo aceite grava', async () => {
    const v = (await w.admin.query('SELECT v.id FROM week_versions v JOIN weeks x ON x.id = v.week_id WHERE x.athlete_id = $1', [me.id])).rows[0].id;
    const sid = randomUUID();
    await one(w, op('session', sessionData(w.A, { weekVersionId: v }), { id: sid }), me.token);
    expect((await decideHealth(w, me.token, 'granted')).status).toBe(200); // volta a conceder no texto 1
    expect((await one(w, op('pain_alert', painData(w.A, sid)), me.token)).result).toBe('applied');
    const before = await total();

    await w.admin.query(`INSERT INTO consent_texts (kind, version, body_pt, body_sha256) VALUES ('health', 3, 'Texto novo', sha256(convert_to('Texto novo', 'UTF8')))`);
    const stale = await one(w, op('pain_alert', painData(w.A, sid, { note: 'dor com texto antigo' })), me.token);
    expect(stale).toMatchObject({ result: 'rejected', code: 'CONSENT_REQUIRED', action: 'retry_after_consent' });
    expect(await total()).toBe(before);
    expect(await textsEverywhere('texto antigo')).toBe(0);

    expect((await decideHealth(w, me.token, 'granted', { textVersion: 3 })).status).toBe(200);
    expect((await one(w, op('pain_alert', painData(w.A, sid, { note: 'dor com texto novo' })), me.token)).result).toBe('applied');
    expect(await total()).toBe(before + 1);
  });
});
