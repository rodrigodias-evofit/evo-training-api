/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-015, critério 4b (M10, L-58): a lesão entra na aprovação só pelo AccessGate e só com `health` vigente.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildWeeksWorld, health, type WeeksWorld } from '../harness.js';
import { approve, draftWeek, exerciseWith, freeExercises, putTree, stateOf } from './support.js';

let w: WeeksWorld;
let ex: string[];
let kneeEx: string;
beforeAll(async () => {
  w = await buildWeeksWorld('approveinj');
  ex = await freeExercises(w);
  kneeEx = await exerciseWith(w, ['knee']);
  await w.admin.query("UPDATE injuries SET status = 'closed', closed_on = '2026-02-01' WHERE athlete_id = $1", [w.A.athleteId]); // fecha a lesão da ficha de teste
});
afterAll(async () => { await w?.close(); });

const injure = (region: string) =>
  w.admin.query("INSERT INTO injuries (tenant_id, athlete_id, region, status, started_on, recorded_by) VALUES ($1, $2, $3, 'active', '2026-03-01', $4)", [w.A.tenantId, w.A.athleteId, region, w.A.coachId]);
const healthReads = async (): Promise<number> =>
  Number((await w.admin.query("SELECT count(*) AS n FROM audit_log WHERE action = 'access.health_read' AND subject_user_id = $1 AND meta->>'reason' = 'week.approve'", [w.A.athleteId])).rows[0].n);

describe('lesão cadastrada, com health vigente', () => {
  it('exercício que carrega o joelho: WEEK_RULE_VIOLATION com R03; trocado o item, aprova; access.health_read aparece uma vez e nenhuma região sai na resposta', async () => {
    await health(w);
    await injure('knee');
    const { versionId } = await draftWeek(w, { start: '2028-08-07', intent: 'readaptacao', phase: 'readaptacao', items: [{ exerciseId: kneeEx }, { exerciseId: ex[0]! }] });
    const bad = await approve(w, versionId, { confirmedWarnings: [] });
    expect(bad.status, bad.text).toBe(422);
    expect(bad.body.error.code).toBe('WEEK_RULE_VIOLATION');
    const v = bad.body.error.details[0].violations as any[];
    expect(v.map((x) => x.rule)).toEqual(['R03']);
    expect(bad.text).not.toMatch(/knee|joelho|injuryRegion/i);
    expect(await healthReads()).toBe(0); // a transação recusada desfez o registro de acesso
    expect((await stateOf(w, versionId)).state).toBe('draft');

    await putTree(w, w.A, versionId, [{ exerciseId: ex[1]! }, { exerciseId: ex[0]! }]);
    const ok = await approve(w, versionId, { confirmedWarnings: [] });
    expect(ok.status, ok.text).toBe(200);
    expect(await healthReads()).toBe(1);
  });

  it('lesão registrada depois da criação (L-58): semana progredir sem lesão dá R04 com detail.reason intent e continua rascunho; semana readaptacao com confirmação aprova', async () => {
    await w.admin.query("UPDATE injuries SET status = 'closed', closed_on = '2026-04-01' WHERE athlete_id = $1 AND status = 'active'", [w.A.athleteId]);
    const { versionId } = await draftWeek(w, { start: '2028-09-04', intent: 'progredir', items: [{ exerciseId: ex[2]! }, { exerciseId: ex[3]! }] });
    await injure('other');
    const r = await approve(w, versionId, { confirmedWarnings: [] });
    expect(r.status, r.text).toBe(422);
    expect(r.body.error.code).toBe('WEEK_RULE_VIOLATION');
    const rule = (r.body.error.details[0].violations as any[]).find((x) => x.rule === 'R04');
    expect(rule.detail).toMatchObject({ reason: 'intent' });
    expect((await stateOf(w, versionId)).state).toBe('draft');

    const rehab = await draftWeek(w, { start: '2028-10-02', intent: 'readaptacao', phase: 'readaptacao', items: [{ exerciseId: ex[2]! }, { exerciseId: ex[3]! }] });
    const ok = await approve(w, rehab.versionId, { confirmedWarnings: [], restrictionConfirmed: true });
    expect(ok.status, ok.text).toBe(200);
  });
});

describe('sem health', () => {
  it('a lesão não é lida: a mesma semana com o exercício do joelho aprova, mas exige a caixa; nenhum access.health_read novo', async () => {
    await w.admin.query("UPDATE injuries SET status = 'closed', closed_on = '2026-05-01' WHERE athlete_id = $1 AND status = 'active'", [w.A.athleteId]);
    await injure('knee');
    await health(w, w.A, 'revoked');
    const before = await healthReads();
    const { versionId } = await draftWeek(w, { start: '2028-11-06', items: [{ exerciseId: kneeEx }, { exerciseId: ex[0]! }] });
    const no = await approve(w, versionId, { confirmedWarnings: [] });
    expect(no.status).toBe(409);
    expect(no.body.error.code).toBe('RESTRICTION_CONFIRM_REQUIRED');
    const ok = await approve(w, versionId, { confirmedWarnings: [], restrictionConfirmed: true });
    expect(ok.status, ok.text).toBe(200);
    expect(await healthReads()).toBe(before);
  });
});
