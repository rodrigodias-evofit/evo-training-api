// HIST-ET-024, critério 13b (achado 10): análise parada é liberada pela varredura `nutrition.analysis` (registrada no SweepRegistry), uma vez só.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SweepRegistry, SweepRunner } from '../../../src/platform/queue/index.js';
import { aiRequest, analysisRows, analyze, budget, buildAnalysisWorld, code, drainMeal, mealJobs, mealWithPhoto, setFlag, student, type AnalysisWorld } from './support.js';

let w: AnalysisWorld;
beforeAll(async () => {
  w = await buildAnalysisWorld('meal_stuck');
  await setFlag(w, true);
}, 120_000);
afterAll(async () => { await w?.close(); });

/** O relógio do banco não anda no teste: a idade da análise é ajustada na própria linha. */
const age = (id: string, minutes: number) => w.admin.query(`UPDATE meal_analyses SET created_at = now() - make_interval(mins => $2) WHERE id = $1`, [id, minutes]);
const sweep = () => w.app.get(SweepRunner).runAll();

describe('critério 13b: análise parada', () => {
  it('a varredura está registrada com o nome nutrition.analysis', () => {
    expect(w.app.get(SweepRegistry).entries().map(([n]) => n)).toContain('nutrition.analysis');
  });

  it('trabalho perdido: pending e 409; aos 6 minutos a varredura dá failed AI_TIMEOUT e libera a reserva uma vez; nova chamada 202; pending de 4 minutos fica', async () => {
    const s = await student(w);
    const stuck = await mealWithPhoto(w, s);
    const young = await mealWithPhoto(w, s);
    const before = await budget(w);

    const r = await analyze(w, s.token, stuck.mealId);
    expect(r.status).toBe(202);
    const y = await analyze(w, s.token, young.mealId);
    expect(y.status).toBe(202);
    // simula a queda: os trabalhos somem da fila depois do 202
    await w.admin.query(`DELETE FROM pgboss.job WHERE name = 'ai.meal' AND data->>'objectId' = ANY($1::text[])`, [[r.body.analysisId, y.body.analysisId]]);
    expect(await mealJobs(w, r.body.analysisId)).toBe(0);
    expect((await analysisRows(w, stuck.mealId))[0].status).toBe('pending');
    expect(code(await analyze(w, s.token, stuck.mealId))).toEqual([409, 'CONFLICT']);
    expect(BigInt((await budget(w)).reserved) - BigInt(before.reserved)).toBe(60000n);

    await age(r.body.analysisId, 6);
    await age(y.body.analysisId, 4);
    await sweep();
    expect((await analysisRows(w, stuck.mealId))[0]).toMatchObject({ status: 'failed', failure_code: 'AI_TIMEOUT', kcal_est: null });
    expect(await aiRequest(w, r.body.aiRequestId)).toMatchObject({ status: 'failed', failure_code: 'AI_TIMEOUT', cost: '0' });
    expect((await analysisRows(w, young.mealId))[0].status).toBe('pending'); // 4 minutos: não é tocada
    expect((await aiRequest(w, y.body.aiRequestId)).status).toBe('queued');
    const once = await budget(w);
    expect(BigInt(once.reserved) - BigInt(before.reserved)).toBe(30000n); // só a reserva da análise jovem continua
    expect(once.spent).toBe(before.spent);

    await sweep(); // de novo: nada muda (não libera duas vezes)
    expect(await budget(w)).toEqual(once);

    const again = await analyze(w, s.token, stuck.mealId);
    expect(again.status).toBe(202);
    expect((await analysisRows(w, stuck.mealId)).map((a) => a.status)).toEqual(['discarded', 'pending']);
    await drainMeal(w);
    expect((await analysisRows(w, stuck.mealId)).map((a) => a.status)).toEqual(['discarded', 'ready']);
  });
});
