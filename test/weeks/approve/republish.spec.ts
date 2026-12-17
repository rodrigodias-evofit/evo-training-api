// HIST-ET-015, critérios 4d e 8 (M9): a nova versão copia a árvore sem marcas e sem a confirmação de restrições.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { METHOD_VERSION } from '../../../src/method/index.js';
import { newVersionResponseSchema } from '../../../src/modules/weeks/api/approve.dto.js';
import { buildWeeksWorld, type WeeksWorld } from '../harness.js';
import { approve, currentWeek, draftWeek, freeExercises, newVersion, stateOf } from './support.js';

let w: WeeksWorld;
let ex: string[];
beforeAll(async () => {
  w = await buildWeeksWorld('approverepub');
  ex = await freeExercises(w);
});
afterAll(async () => { await w?.close(); });

const today = (): string => new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);

describe('rota 57: nova versão', () => {
  it('cria o rascunho copiado: source copy, versionNo 2, revision 1, restrição nula, itens do treinador sem marca; segunda chamada dá WEEK_OPEN_VERSION_EXISTS; rascunho dá WEEK_NOT_PUBLISHED', async () => {
    const draft = await draftWeek(w, { start: '2027-04-05', source: 'ai', items: [{ exerciseId: ex[0]!, origin: 'ai', loadKind: 'rpe', loadValue: 7, change: { field: 'rpe', from: 6, to: 7, state: 'confirmed' } }, { exerciseId: ex[1]! }] });
    expect((await approve(w, draft.versionId)).status).toBe(200);
    expect((await stateOf(w, draft.versionId)).restriction_confirmed_at).not.toBeNull(); // a versão publicada tem a confirmação

    const nv = await newVersion(w, draft.versionId);
    expect(nv.status, nv.text).toBe(201);
    expect(() => newVersionResponseSchema.parse(nv.body)).not.toThrow();
    expect(nv.body).toMatchObject({ weekId: draft.weekId, versionNo: 2, revision: 1, state: 'draft' });

    const row = (await w.admin.query('SELECT state, source, started_from, intent, phase, method_version, revision, restriction_confirmed_by, restriction_confirmed_at, created_by, approved_by FROM week_versions WHERE id = $1', [nv.body.versionId])).rows[0];
    expect(row).toMatchObject({ state: 'draft', source: 'copy', started_from: 'previous', intent: 'progredir', phase: 'base', method_version: METHOD_VERSION, revision: 1, restriction_confirmed_by: null, restriction_confirmed_at: null, created_by: w.A.coachId, approved_by: null });

    const items = (await w.admin.query(
      `SELECT i.origin, i.change_state, i.change_field, i.load_value::float8 AS v FROM week_items i JOIN week_blocks b ON b.id = i.block_id JOIN week_days d ON d.id = b.day_id
       WHERE d.version_id = $1 ORDER BY d.day_index`, [nv.body.versionId])).rows;
    expect(items).toEqual([{ origin: 'coach', change_state: null, change_field: null, v: 7 }, { origin: 'coach', change_state: null, change_field: null, v: null }]);

    const again = await newVersion(w, draft.versionId);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('WEEK_OPEN_VERSION_EXISTS');
    const onDraft = await newVersion(w, nv.body.versionId);
    expect(onDraft.status).toBe(409);
    expect(onDraft.body.error.code).toBe('WEEK_NOT_PUBLISHED');
    expect((await w.admin.query('SELECT count(*)::int AS n FROM week_versions WHERE week_id = $1', [draft.weekId])).rows[0].n).toBe(2);
  });

  it('aprovar a cópia sem health e sem a caixa dá RESTRICTION_CONFIRM_REQUIRED (a confirmação nunca é herdada); com a caixa aprova', async () => {
    const draft = await draftWeek(w, { start: '2027-04-26', items: [{ exerciseId: ex[0]! }] });
    expect((await approve(w, draft.versionId)).status).toBe(200);
    const nv = await newVersion(w, draft.versionId);
    const no = await approve(w, nv.body.versionId, { confirmedWarnings: [] });
    expect(no.status).toBe(409);
    expect(no.body.error.code).toBe('RESTRICTION_CONFIRM_REQUIRED');
    expect((await approve(w, nv.body.versionId, { confirmedWarnings: [], restrictionConfirmed: true })).status).toBe(200);
  });

  it('versão arquivada: WEEK_NOT_PUBLISHED', async () => {
    const draft = await draftWeek(w, { start: '2027-05-17', items: [{ exerciseId: ex[0]! }] });
    expect((await approve(w, draft.versionId)).status).toBe(200);
    const nv = await newVersion(w, draft.versionId);
    expect((await approve(w, nv.body.versionId)).status).toBe(200); // a primeira vira archived
    const r = await newVersion(w, draft.versionId);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('WEEK_NOT_PUBLISHED');
  });
});

describe('republicação e semana do aluno', () => {
  it('aprovar a nova versão arquiva a antiga e o aluno só vê a nova; republished é true', async () => {
    const draft = await draftWeek(w, { start: today(), items: [{ exerciseId: ex[0]! }] });
    expect((await approve(w, draft.versionId)).status).toBe(200);
    const first = await currentWeek(w);
    expect(first.body.current).toMatchObject({ versionId: draft.versionId, versionNo: 1 });
    expect(first.body.republished).toBe(false);

    const nv = await newVersion(w, draft.versionId);
    // enquanto a cópia é rascunho, o aluno continua vendo a publicada
    expect((await currentWeek(w)).body.current.versionId).toBe(draft.versionId);
    expect((await approve(w, nv.body.versionId)).status).toBe(200);
    const after = await currentWeek(w);
    expect(after.body.current).toMatchObject({ versionId: nv.body.versionId, versionNo: 2 });
    expect(after.body.republished).toBe(true);
    expect((await stateOf(w, draft.versionId)).state).toBe('archived');
    expect((await w.admin.query("SELECT count(*)::int AS n FROM week_versions WHERE week_id = $1 AND state = 'published'", [draft.weekId])).rows[0].n).toBe(1);
  });
});
