// Critério 11: CatalogReader.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { filterExercises } from '../../src/method/index.js';
import { CatalogReader } from '../../src/modules/catalog/index.js';
import { Db } from '../../src/platform/db/index.js';
import { newExercise, setup, type Env } from './support.js';

let env: Env;
let reader: CatalogReader;
let db: Db;
const inTeam = <T>(team: Env['A'], fn: () => Promise<T>) => db.asTenant(team.tenantId, () => db.transaction(fn));

beforeAll(async () => {
  env = await setup('catreader');
  reader = env.app.get(CatalogReader);
  db = env.app.get(Db);
});
afterAll(async () => { await env?.close(); });

describe('CatalogReader', () => {
  it('visible() devolve base e equipe, sem arquivados; byIds com includeArchived devolve o arquivado', async () => {
    const id = (await env.send('POST', '/v1/catalog/exercises', env.as('coach'), newExercise({ namePt: 'Vai Arquivar' }))).body.id as string;
    expect((await inTeam(env.A, () => reader.visible())).map((r) => r.id)).toContain(id);
    await env.send('DELETE', `/v1/catalog/exercises/${id}`, env.as('coach'));
    const visible = await inTeam(env.A, () => reader.visible());
    expect(visible).toHaveLength(122); // 120 base + 2 da equipe A do cenário
    expect(visible.map((r) => r.id)).not.toContain(id);
    expect(await inTeam(env.A, () => reader.byIds([id]))).toEqual([]);
    const arch = await inTeam(env.A, () => reader.byIds([id], { includeArchived: true }));
    expect(arch.map((r) => [r.id, r.archived])).toEqual([[id, true]]);
  });
  it('ids de outra equipe não voltam', async () => {
    expect(await inTeam(env.A, () => reader.byIds([env.B.ids.exerciseId, env.B.ids.exerciseFreeId], { includeArchived: true }))).toEqual([]);
    expect(await inTeam(env.A, () => reader.refs({ ids: [env.B.ids.exerciseId] }))).toEqual([]);
    expect((await inTeam(env.A, () => reader.visible())).some((r) => r.tenantId === env.B.tenantId)).toBe(false);
  });
  it('refs() devolve ExerciseRef com code = id, visible, equipment e substitutes, e o filtro do motor aceita', async () => {
    const refs = await inTeam(env.A, () => reader.refs({ includeArchived: true }));
    const back = refs.find((r) => r.namePt === 'Agachamento costas')!;
    const goblet = refs.find((r) => r.namePt === 'Agachamento goblet')!;
    expect(back.equipment).toEqual(['barbell', 'rack']);
    expect(back.substitutes).toEqual({ barbell: goblet.code });
    expect(back.pattern).toBe('squat');
    expect(back.stressRegions).toContain('knee');
    expect(back.visible).toBe(true);
    expect(refs.find((r) => r.namePt === 'Vai Arquivar')!.visible).toBe(false);
    const own = refs.find((r) => r.code === env.A.ids.exerciseId)!;
    expect(own.substitutes).toEqual({ barbell: env.A.ids.exerciseFreeId });
    const r = filterExercises(refs, { intent: 'progredir', injuries: [{ region: 'knee', pattern: null, active: true }], equipment: ['barbell', 'rack', 'dumbbell'] });
    expect(r.removed.find((x) => x.code === back.code)?.reason).toBe('injured_region');
    expect(r.removed.find((x) => x.code === refs.find((e) => e.namePt === 'Vai Arquivar')!.code)?.reason).toBe('not_visible');
  });
  it('um substituto arquivado sai do mapa de substitutos', async () => {
    await env.send('DELETE', `/v1/catalog/exercises/${env.A.ids.exerciseFreeId}`, env.as('coach'));
    const [row] = await inTeam(env.A, () => reader.byIds([env.A.ids.exerciseId]));
    expect(row!.substitutes).toEqual({});
  });
});
