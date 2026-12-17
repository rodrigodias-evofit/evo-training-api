/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-014, critério 7: a regra de lesão só roda com a autorização `health` em vigor (texto antigo conta como faltando), é decidida por região,
// nunca cita lesão na resposta e grava `access.health_read` uma vez por chamada, pelo AccessGate.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { grantConsent } from '../../support/seed-full.js';
import { count } from '../harness.js';
import { addExercise, bodyBlock, bodyDay, bodyItem, buildWeeksWorld, decide, diff, newAthlete, newCase, put, seedTree, validate, type WeeksWorld } from './world.js';

let w: WeeksWorld;
let knee: string;
let hip: string;
beforeAll(async () => {
  w = await buildWeeksWorld('rvhealth');
  knee = await addExercise(w, { regions: ['knee'] });
  hip = await addExercise(w, { regions: ['hip'] });
});
afterAll(async () => { await w?.close(); });

const kneeBody = () => ({ days: [bodyDay(1, [bodyBlock('strength', [bodyItem(knee)])])] });
const reads = (athleteId: string) => count(w, "SELECT count(*) AS n FROM audit_log WHERE action = 'access.health_read' AND subject_user_id = $1", [athleteId]);
const noInjuryTalk = (text: string) => expect(text).not.toMatch(/injur|lesao|lesão|joelho|knee|INJURY_CONFLICT|R03/i);

describe('sem autorização health em vigor', () => {
  it('a lesão gravada não vira R03, a resposta não a cita e nenhuma leitura de saúde é registrada', async () => {
    const c = await newCase(w, { injuryRegion: 'knee' }); // lesão existe; o aluno não autorizou
    const r = await validate(w, c.versionId, kneeBody());
    expect(r.status).toBe(200);
    expect(r.body.errors.map((e: any) => e.rule)).not.toContain('R03');
    expect(r.body.restrictionConfirmRequired).toBe(true);
    noInjuryTalk(r.text);
    expect(await reads(c.athleteId)).toBe(0);
  });
  it('autorização revogada: a regra deixa de rodar', async () => {
    const c = await newCase(w, { health: true, injuryRegion: 'knee' });
    expect((await validate(w, c.versionId, kneeBody())).body.errors.map((e: any) => e.rule)).toContain('R03');
    await grantConsent(w.admin, w.A.tenantId, c.athleteId, 'health', 'revoked');
    const r = await validate(w, c.versionId, kneeBody());
    expect(r.body.errors.map((e: any) => e.rule)).not.toContain('R03');
    expect(r.body.restrictionConfirmRequired).toBe(true);
  });
});

describe('com autorização health em vigor', () => {
  it('exercício que carrega a região da lesão (knee) vira R03 em errors, sem região na resposta; o de outra região não', async () => {
    const c = await newCase(w, { health: true, injuryRegion: 'knee' });
    const r = await validate(w, c.versionId, { days: [bodyDay(1, [bodyBlock('strength', [bodyItem(knee), bodyItem(hip)])])] });
    const r03 = r.body.errors.filter((e: any) => e.rule === 'R03');
    expect(r03).toHaveLength(1); // só o do joelho: o filtro é por região, não por padrão ou por tudo
    expect(r03[0]).toMatchObject({ code: 'INJURY_CONFLICT', detail: { reason: 'region' } });
    expect(Object.keys(r03[0].detail).sort()).toEqual(['exerciseCode', 'reason']);
    expect(r.text).not.toMatch(/injuryRegion|"knee"|joelho/i);
    expect(r.body.restrictionConfirmRequired).toBe(false);
  });
  it('a leitura grava access.health_read uma vez por chamada, nas rotas 51, 52 e 54', async () => {
    const c = await newCase(w, { health: true, injuryRegion: 'knee' });
    expect(await reads(c.athleteId)).toBe(0);
    await validate(w, c.versionId, kneeBody());
    expect(await reads(c.athleteId)).toBe(1);
    await validate(w, c.versionId);
    expect(await reads(c.athleteId)).toBe(2);
    expect((await put(w, c.versionId, 1, kneeBody())).status).toBe(200);
    expect(await reads(c.athleteId)).toBe(3);
    const [a] = await seedTree(w, c.versionId, [{ dayIndex: 2, blocks: [{ kind: 'strength', items: [{ exerciseId: hip, loadKind: 'rpe', loadValue: 8, origin: 'ai', change: { field: 'rpe', from: 7, to: 8, state: 'pending' } }] }] }]);
    expect((await decide(w, c.versionId, [{ itemId: a, decision: 'confirm' }])).status).toBe(200);
    expect(await reads(c.athleteId)).toBe(4);
    const row = (await w.admin.query("SELECT meta FROM audit_log WHERE action = 'access.health_read' AND subject_user_id = $1 LIMIT 1", [c.athleteId])).rows[0];
    expect(row.meta).toMatchObject({ reason: 'week.validate' });
  });
  it('a rota 53 (diferença) não lê saúde e nunca cita lesão', async () => {
    const c = await newCase(w, { health: true, injuryRegion: 'knee' });
    await seedTree(w, c.versionId, [{ dayIndex: 1, blocks: [{ kind: 'strength', items: [{ exerciseId: knee }] }] }]);
    const r = await diff(w, c.versionId);
    expect(r.status).toBe(200);
    expect(await reads(c.athleteId)).toBe(0);
    noInjuryTalk(r.text);
  });
});

describe('texto de autorização antigo conta como faltando (L-41)', () => {
  it('com a versão 2 do texto em vigor, a concessão da versão 1 não vale: sem R03 e sem leitura de saúde', async () => {
    const athleteId = await newAthlete(w, { health: true, injuryRegion: 'knee' });
    const c = await newCase(w, { athleteId });
    expect((await validate(w, c.versionId, kneeBody())).body.errors.map((e: any) => e.rule)).toContain('R03');
    await w.admin.query(`INSERT INTO consent_texts (kind, version, body_pt, body_sha256) VALUES ('health', 2, 'Texto novo', sha256(convert_to('Texto novo', 'UTF8')))`);
    const before = await reads(athleteId);
    const r = await validate(w, c.versionId, kneeBody());
    expect(r.body.errors.map((e: any) => e.rule)).not.toContain('R03');
    expect(r.body.restrictionConfirmRequired).toBe(true);
    noInjuryTalk(r.text);
    expect(await reads(athleteId)).toBe(before);
  });
});
