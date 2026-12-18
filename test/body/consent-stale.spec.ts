/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste */
// HIST-ET-025, critério 6b (parte da API): texto novo de `health_diary` faz a concessão antiga valer como não concedida (L-41) até o novo aceite.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api } from '../support/app.js';
import { grantConsent } from '../support/seed-full.js';
import { buildBodyWorld, count, decide, listMeasurements, measOp, syncBatch, type BodyWorld } from './support.js';

let w: BodyWorld;
beforeAll(async () => { w = await buildBodyWorld('meas_stale'); }, 120_000);
afterAll(async () => { await w?.close(); });

const code = (r: { status: number; body: any }) => [r.status, r.body?.error?.code, r.body?.error?.details?.[0]?.kinds];

describe('texto de autorização antigo', () => {
  it('versão 2 publicada: escrita e leitura recusadas (aluno e treinador), apagar permitido, pacote em stale; novo aceite reabre', async () => {
    await grantConsent(w.admin, w.A.tenantId, w.A.athleteId, 'health');
    const kept = randomUUID();
    expect((await syncBatch(w, [measOp(kept, {})])).body.results[0].result).toBe('applied');
    expect((await listMeasurements(w, w.A.tokens.coach, w.A.athleteId)).status).toBe(200);

    await w.admin.query(`INSERT INTO consent_texts (kind, version, body_pt, body_sha256) VALUES ('health_diary', 2, 'Texto novo', sha256(convert_to('Texto novo', 'UTF8')))`);

    const before = await count(w, 'SELECT count(*) AS n FROM body_measurements WHERE athlete_id = $1', [w.A.athleteId]);
    const id = randomUUID();
    expect((await syncBatch(w, [measOp(id, {})])).body.results[0]).toMatchObject({ result: 'rejected', code: 'CONSENT_REQUIRED' });
    expect(await count(w, 'SELECT count(*) AS n FROM body_measurements WHERE athlete_id = $1', [w.A.athleteId])).toBe(before);
    expect(code(await listMeasurements(w, w.A.tokens.athlete))).toEqual([403, 'CONSENT_REQUIRED', ['health_diary']]);
    expect(code(await listMeasurements(w, w.A.tokens.coach, w.A.athleteId))).toEqual([403, 'CONSENT_REQUIRED', ['health_diary']]);
    const pack = await api<any>(w.app, 'GET', '/v1/athletes/me/offline-pack', { token: w.A.tokens.athlete });
    expect(pack.body?.consents?.health_diary).toBe('stale');

    // apagar continua permitido
    expect((await syncBatch(w, [measOp(kept, null, { rev: 2, deleted: true })])).body.results[0]).toMatchObject({ result: 'applied', serverRev: 2 });
    expect(await count(w, 'SELECT count(*) AS n FROM body_measurements WHERE id = $1', [kept])).toBe(0);

    // novo aceite, no texto 2: a operação retida no aparelho é enviada de novo e vale
    expect((await decide(w, w.A.tokens.athlete, 'health_diary', 'granted', { textVersion: 2 })).status).toBe(200);
    expect((await syncBatch(w, [measOp(id, {})])).body.results[0]).toMatchObject({ result: 'applied' });
    expect((await listMeasurements(w, w.A.tokens.athlete)).status).toBe(200);
    expect((await listMeasurements(w, w.A.tokens.coach, w.A.athleteId)).status).toBe(200);
  });
});
