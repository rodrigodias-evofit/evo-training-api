// HIST-ET-015, critério 5: a IA propõe, o treinador aprova. Nenhum ator que não seja treinador vinculado publica.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildWeeksWorld, type WeeksWorld } from '../harness.js';
import { approve, draftWeek, freeExercises, stateOf } from './support.js';

let w: WeeksWorld;
let ex: string[];
beforeAll(async () => {
  w = await buildWeeksWorld('approveia');
  ex = await freeExercises(w);
});
afterAll(async () => { await w?.close(); });

describe('versão da IA', () => {
  it('com itens da IA pendentes não publica; depois da decisão publica, e approved_by é o treinador (usuário humano)', async () => {
    const { versionId } = await draftWeek(w, {
      start: '2029-01-01', source: 'ai', state: 'in_review',
      items: [
        { exerciseId: ex[0]!, origin: 'ai', loadKind: 'rpe', loadValue: 7, change: { field: 'rpe', from: 6, to: 7, state: 'pending' } },
        { exerciseId: ex[1]!, origin: 'ai' },
      ],
    });
    const pend = await approve(w, versionId);
    expect(pend.status).toBe(422);
    expect(pend.body.error.code).toBe('WEEK_PENDING_CHANGES');
    expect((await stateOf(w, versionId)).state).toBe('in_review');

    await w.admin.query("UPDATE week_items SET change_state = 'confirmed' WHERE change_state = 'pending'");
    const ok = await approve(w, versionId);
    expect(ok.status, ok.text).toBe(200);
    const s = await stateOf(w, versionId);
    expect(s.approved_by).toBe(w.A.coachId);
    const who = (await w.admin.query('SELECT is_coach, is_athlete FROM users WHERE id = $1', [s.approved_by])).rows[0];
    expect(who).toMatchObject({ is_coach: true, is_athlete: false });
    const actor = (await w.admin.query("SELECT actor_kind, actor_user_id FROM audit_log WHERE action = 'week.approve' AND object_id = $1", [versionId])).rows[0];
    expect(actor).toEqual({ actor_kind: 'user', actor_user_id: w.A.coachId });
  });

  it('aluno e administrador (sem papel de treinador) recebem 403 e nada é publicado; o banco recusa publicar sem aprovador', async () => {
    const { versionId } = await draftWeek(w, { start: '2029-02-05', source: 'ai', items: [{ exerciseId: ex[0]!, origin: 'ai' }] });
    const asAthlete = await approve(w, versionId, undefined, { token: w.A.tokens.athlete });
    const asAdmin = await approve(w, versionId, undefined, { token: w.A.tokens.admin });
    expect([asAthlete.status, asAdmin.status]).toEqual([403, 403]);
    expect((await stateOf(w, versionId)).state).toBe('draft');
    // Sem ator humano não há approved_by: o CHECK da 0013 recusa published sem aprovador (aprovação automática é impossível).
    await expect(w.admin.query("UPDATE week_versions SET state = 'published' WHERE id = $1", [versionId])).rejects.toMatchObject({ code: '23514' });
  });
});
