// HIST-ET-015, critério 4: sem a autorização `health` (a) vigente, a aprovação exige a caixa de restrições (L-2, L-17, L-41).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildWeeksWorld, health, type WeeksWorld } from '../harness.js';
import { approve, draftWeek, freeExercises, stateOf } from './support.js';

let w: WeeksWorld;
let ex: string[];
beforeAll(async () => {
  w = await buildWeeksWorld('approverestr');
  ex = await freeExercises(w);
  // A ficha de teste tem uma lesão ativa. Com `health` vigente ela entraria no motor e exigiria readaptação; fecha-se aqui para isolar a caixa.
  await w.admin.query("UPDATE injuries SET status = 'closed', closed_on = '2026-02-01' WHERE athlete_id = $1", [w.A.athleteId]);
});
afterAll(async () => { await w?.close(); });

const draft = (start: string) => draftWeek(w, { start, items: [{ exerciseId: ex[0]! }] });

describe('caixa de restrições na aprovação', () => {
  it('sem health e sem a caixa: 409 RESTRICTION_CONFIRM_REQUIRED, versão intacta', async () => {
    const { versionId } = await draft('2028-03-06');
    const r = await approve(w, versionId, { confirmedWarnings: [] });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('RESTRICTION_CONFIRM_REQUIRED');
    expect(await stateOf(w, versionId)).toMatchObject({ state: 'draft', restriction_confirmed_at: null });
    const no = await approve(w, versionId, { confirmedWarnings: [], restrictionConfirmed: false });
    expect(no.status).toBe(409);
  });

  it('com a caixa marcada: aprova e grava restriction_confirmed_by e restriction_confirmed_at', async () => {
    const { versionId } = await draft('2028-04-03');
    const r = await approve(w, versionId, { confirmedWarnings: [], restrictionConfirmed: true });
    expect(r.status, r.text).toBe(200);
    const s = await stateOf(w, versionId);
    expect(s.restriction_confirmed_by).toBe(w.A.coachId);
    expect(s.restriction_confirmed_at).not.toBeNull();
  });

  it('a caixa já gravada na versão (rascunho criado com ela) dispensa marcar de novo', async () => {
    const { versionId } = await draft('2028-05-01');
    await w.admin.query('UPDATE week_versions SET restriction_confirmed_by = $2, restriction_confirmed_at = now() WHERE id = $1', [versionId, w.A.coachId]);
    const r = await approve(w, versionId, { confirmedWarnings: [] });
    expect(r.status, r.text).toBe(200);
  });

  it('com health vigente: aprova sem a caixa e não grava confirmação', async () => {
    await health(w);
    const { versionId } = await draft('2028-06-05');
    const r = await approve(w, versionId, { confirmedWarnings: [] });
    expect(r.status, r.text).toBe(200);
    expect(await stateOf(w, versionId)).toMatchObject({ restriction_confirmed_by: null, restriction_confirmed_at: null });
  });

  it('autorização dada num texto antigo (stale): volta a exigir a caixa', async () => {
    await w.admin.query(`INSERT INTO consent_texts (kind, version, body_pt, body_sha256) VALUES ('health', 2, 'Texto novo', sha256(convert_to('Texto novo', 'UTF8')))`);
    const { versionId } = await draft('2028-07-03');
    const r = await approve(w, versionId, { confirmedWarnings: [] });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('RESTRICTION_CONFIRM_REQUIRED');
    expect((await approve(w, versionId, { confirmedWarnings: [], restrictionConfirmed: true })).status).toBe(200);
  });
});
