/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-015, critério 3: a aprovação revalida no servidor, mesmo que a tela tenha dito que estava tudo certo.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildWeeksWorld, type WeeksWorld } from '../harness.js';
import { approve, draftWeek, freeExercises, putTree, stateOf } from './support.js';

let w: WeeksWorld;
let ex: string[];
beforeAll(async () => {
  w = await buildWeeksWorld('approvereval');
  ex = await freeExercises(w);
});
afterAll(async () => { await w?.close(); });

describe('revalidação na aprovação', () => {
  it('árvore alterada por SQL depois da última validação: WEEK_RULE_VIOLATION, e nada é publicado', async () => {
    const { versionId } = await draftWeek(w, { start: '2027-09-06', items: [{ exerciseId: ex[0]! }, { exerciseId: ex[1]! }], state: 'in_review' });
    // A árvore estava limpa. Agora entra um percentual sem marca de 1RM (R08) sem passar pela API.
    await putTree(w, w.A, versionId, [{ exerciseId: ex[0]! }, { exerciseId: ex[1]!, loadKind: 'pct_1rm', loadValue: 80 }]);
    const r = await approve(w, versionId);
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('WEEK_RULE_VIOLATION');
    expect(r.body.error.details[0].violations.map((v: any) => v.rule)).toEqual(['R08']);
    expect((await stateOf(w, versionId)).state).toBe('in_review');
  });

  it('corrigida a árvore, a mesma versão passa (o resultado anterior não fica em cache)', async () => {
    const { versionId } = await draftWeek(w, { start: '2027-10-04', items: [{ exerciseId: ex[0]!, loadKind: 'pct_1rm', loadValue: 80 }] });
    expect((await approve(w, versionId)).status).toBe(422);
    await putTree(w, w.A, versionId, [{ exerciseId: ex[0]! }]);
    const ok = await approve(w, versionId);
    expect(ok.status, ok.text).toBe(200);
  });
});
