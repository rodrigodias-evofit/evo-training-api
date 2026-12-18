/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste */
// HIST-ET-024, critérios 4, 5, 6, 7, 9, 12, 13 e 13c: autorizações (b) e (f), caminho feliz, falhas da IA, limites, idempotência, foto de álbum,
// isolamento, registro sem dado e fila na mesma transação. A IA é sempre o FakeAiGateway; nenhuma chamada sai da máquina.
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { openHealth } from '../../support/health-text.js';
import { PhotoService } from '../../../src/modules/media/index.js';
import { Db } from '../../../src/platform/db/index.js';
import { api } from '../../support/app.js';
import { grantConsent } from '../../support/seed-full.js';
import { insertPhoto } from '../../media/support.js';
import {
  aiRequest, analysisRows, analyze, budget, buildAnalysisWorld, code, confirm, consentErr, drainMeal, mealJobs, mealWithPhoto, readMeal, setFlag, student,
  type AnalysisWorld,
} from './support.js';

let w: AnalysisWorld;
const S_DESC = 'SENTINELA-DESC-prato secreto de exemplo';
const S_FOOD = 'SENTINELA-ALIMENTO-quiche';
beforeAll(async () => {
  w = await buildAnalysisWorld('meal_ai', { captureLogs: true });
  await setFlag(w, true);
}, 120_000);
afterAll(async () => { await w?.close(); });
afterEach(() => { w.fake.forceScenario(); });

const photoRow = async (id: string) => (await w.admin.query('SELECT status, storage_key FROM photos WHERE id = $1', [id])).rows[0];
const mealRow = async (id: string) => {
  const { tenant_id, description_enc, ...r } = (await w.admin.query(
    'SELECT tenant_id, description_enc, kcal, protein_g::text AS p, confirmed, source, client_rev, photo_id, deleted_at FROM meals WHERE id = $1', [id],
  )).rows[0];
  return { description: openHealth('meals', tenant_id, id, description_enc) ?? '', ...r }; // a descrição fica cifrada (migração 031)
};

describe('critério 4: autorizações (b) e (f)', () => {
  it('sem (b): 403 CONSENT_REQUIRED meal_ai; sem (f): CONSENT_REQUIRED health_diary; nada criado', async () => {
    const noB = await student(w, { consents: ['health_diary'] });
    const m1 = await mealWithPhoto(w, noB);
    expect(consentErr(await analyze(w, noB.token, m1.mealId))).toEqual([403, 'CONSENT_REQUIRED', ['meal_ai']]);
    const noF = await student(w);
    const m2 = await mealWithPhoto(w, noF);
    await grantConsent(w.admin, w.A.tenantId, noF.id, 'health_diary', 'revoked');
    expect(consentErr(await analyze(w, noF.token, m2.mealId))).toEqual([403, 'CONSENT_REQUIRED', ['health_diary']]);
    expect((await w.admin.query('SELECT count(*)::int AS n FROM ai_requests WHERE requested_by = ANY($1::uuid[])', [[noB.id, noF.id]])).rows[0].n).toBe(0);
    expect([...(await analysisRows(w, m1.mealId)), ...(await analysisRows(w, m2.mealId))]).toEqual([]);
  });

  it('(b) revogada pela rota 39 entre o pedido e o trabalho: análise discarded com CONSENT_REVOKED, sem estimativa e sem chamada à IA', async () => {
    const s = await student(w);
    const { mealId } = await mealWithPhoto(w, s);
    const r = await analyze(w, s.token, mealId);
    expect(r.status).toBe(202);
    expect((await api<any>(w.app, 'POST', '/v1/athletes/me/consents', { token: s.token, body: { kind: 'meal_ai', textVersion: 1, decision: 'revoked' } })).status).toBe(200);
    w.fake.reset();
    await drainMeal(w);
    expect(w.fake.sent).toBe(0);
    const [a] = await analysisRows(w, mealId);
    expect(a).toMatchObject({ status: 'discarded', failure_code: 'CONSENT_REVOKED', kcal_est: null, foods: null, margin_pct: null });
    expect(await aiRequest(w, r.body.aiRequestId)).toMatchObject({ status: 'failed', cost: '0' });
  });

  it('(b) sem vigor no trabalho (linha revogada sem tratador): o trabalho usa forSystem e a análise termina failed com CONSENT_REVOKED', async () => {
    const s = await student(w);
    const { mealId } = await mealWithPhoto(w, s);
    const r = await analyze(w, s.token, mealId);
    expect(r.status).toBe(202);
    await grantConsent(w.admin, w.A.tenantId, s.id, 'meal_ai', 'revoked'); // direto no banco: só a conferência do trabalho pode barrar
    w.fake.reset();
    await drainMeal(w);
    expect(w.fake.sent).toBe(0);
    expect((await analysisRows(w, mealId))[0]).toMatchObject({ status: 'failed', failure_code: 'CONSENT_REVOKED', kcal_est: null, foods: null });
    expect(await aiRequest(w, r.body.aiRequestId)).toMatchObject({ status: 'failed', cost: '0' });
  });

  it('(b) revogada durante a chamada à IA: a segunda conferência descarta o resultado; nada da estimativa é gravado', async () => {
    const s = await student(w);
    const { mealId } = await mealWithPhoto(w, s);
    const r = await analyze(w, s.token, mealId);
    const original = w.fake.analyzeMeal.bind(w.fake);
    w.fake.analyzeMeal = async (req, ctx) => {
      await grantConsent(w.admin, w.A.tenantId, s.id, 'meal_ai', 'revoked');
      return original(req, ctx);
    };
    try {
      await drainMeal(w);
    } finally {
      w.fake.analyzeMeal = original;
    }
    expect((await analysisRows(w, mealId))[0]).toMatchObject({ status: 'discarded', failure_code: 'CONSENT_REVOKED', kcal_est: null, foods: null, disclaimer_code: null });
    expect((await aiRequest(w, r.body.aiRequestId)).status).toBe('failed');
  });

  it('(b) revogada depois de ready: a análise vira discarded sem estimativa e a rota 87 responde CONSENT_REQUIRED', async () => {
    const s = await student(w);
    const { mealId } = await mealWithPhoto(w, s);
    expect((await analyze(w, s.token, mealId)).status).toBe(202);
    await drainMeal(w);
    expect((await analysisRows(w, mealId))[0].status).toBe('ready');
    expect((await api<any>(w.app, 'POST', '/v1/athletes/me/consents', { token: s.token, body: { kind: 'meal_ai', textVersion: 1, decision: 'revoked' } })).status).toBe(200);
    expect((await analysisRows(w, mealId))[0]).toMatchObject({ status: 'discarded', kcal_est: null, foods: null, margin_pct: null, protein_est: null });
    expect(consentErr(await confirm(w, s.token, mealId, { kcal: 465, proteinG: 38, carbsG: 52, fatG: 9 }))).toEqual([403, 'CONSENT_REQUIRED', ['meal_ai']]);
  });
});

describe('critério 5: caminho feliz', () => {
  it('202; o trabalho grava ready com os valores do fake; o pedido fecha succeeded com custo; reserva volta e gasto sobe; aluno vê analysis, treinador não', async () => {
    const s = await student(w);
    await grantConsent(w.admin, w.A.tenantId, s.id, 'health'); // (a) para o treinador ler
    const { mealId } = await mealWithPhoto(w, s);
    const before = await budget(w);
    const r = await analyze(w, s.token, mealId);
    expect(r.status).toBe(202);
    expect(Object.keys(r.body).sort()).toEqual(['aiRequestId', 'analysisId']);
    expect(await mealJobs(w, r.body.analysisId)).toBe(1);
    (w.fake as any).opts.costMicro = 1234n; // custo informado pelo "fornecedor"
    try {
      await drainMeal(w);
    } finally {
      (w.fake as any).opts.costMicro = undefined;
    }
    const [a] = await analysisRows(w, mealId);
    expect(a).toMatchObject({ id: r.body.analysisId, status: 'ready', kcal_est: 465, margin_pct: 25, disclaimer_code: 'ESTIMATE_CHECK_BEFORE_SAVE', protein_est: '38.0' });
    expect(a.foods).toEqual([
      { name: 'Arroz', portion: '4 colheres de sopa', kcal: 200 }, { name: 'Feijão', portion: '1 concha', kcal: 100 }, { name: 'Frango grelhado', portion: '1 filé', kcal: 165 },
    ]);
    expect(await aiRequest(w, r.body.aiRequestId)).toMatchObject({ status: 'succeeded', cost: '1234', kind: 'meal' });
    const after = await budget(w);
    expect(after.reserved).toBe(before.reserved);
    expect(BigInt(after.spent) - BigInt(before.spent)).toBe(1234n);

    const mine = await readMeal(w, s.token, mealId);
    expect(mine.status).toBe(200);
    expect(mine.body.items[0].analysis).toEqual({
      id: r.body.analysisId, status: 'ready', foods: a.foods, kcalEst: 465, proteinEst: 38, carbsEst: 52, fatEst: 9, marginPct: 25,
      disclaimerCode: 'ESTIMATE_CHECK_BEFORE_SAVE', failureCode: null,
    });
    const coach = await readMeal(w, w.A.tokens.coach, mealId, s.id);
    expect(coach.status).toBe(200);
    expect(coach.body.items[0].id).toBe(mealId);
    expect(coach.body.items[0].analysis).toBeNull();
    const day = await api<any>(w.app, 'GET', `/v1/athletes/${s.id}/meals/summary?date=2026-11-04`, { token: w.A.tokens.coach });
    expect(day.body.items.every((i: any) => i.analysis === null)).toBe(true);
    expect(JSON.stringify(coach.body)).not.toMatch(/Frango grelhado|ESTIMATE_CHECK/);
  });
});

describe('critério 6: falhas da IA', () => {
  const cases = [
    ['timeout', 'AI_TIMEOUT'],
    ['http_402', 'AI_PROVIDER_CREDIT'],
    ['http_429', 'AI_RATE_LIMITED'],
    ['http_503', 'AI_NO_PROVIDER'],
    ['invalid_json', 'AI_INVALID_OUTPUT'],
  ] as const;
  for (const [scenario, failure] of cases) {
    it(`${scenario}: análise failed com ${failure}; reserva liberada; refeição e foto iguais; nova chamada funciona`, async () => {
      const s = await student(w);
      const { mealId, photoId } = await mealWithPhoto(w, s);
      const mealBefore = await mealRow(mealId);
      const photoBefore = await photoRow(photoId);
      const before = await budget(w);
      const r = await analyze(w, s.token, mealId);
      expect(r.status).toBe(202);
      w.fake.forceScenario(scenario);
      await drainMeal(w);
      const [a] = await analysisRows(w, mealId);
      expect(a).toMatchObject({ status: 'failed', failure_code: failure, kcal_est: null, foods: null });
      const after = await budget(w);
      expect(after.reserved).toBe(before.reserved);
      // L-102: tempo esgotado é pedido que saiu sem custo conhecido, e cobra a reserva. As outras falhas do fake custam 0.
      expect(BigInt(after.spent) - BigInt(before.spent)).toBe(scenario === 'timeout' ? 30000n : 0n);
      expect(await aiRequest(w, r.body.aiRequestId)).toMatchObject({ status: 'failed', failure_code: failure });
      expect(await mealRow(mealId)).toEqual(mealBefore);
      expect(await photoRow(photoId)).toEqual(photoBefore);
      expect(await w.store.exists(photoBefore.storage_key)).toBe(true);

      w.fake.forceScenario();
      const again = await analyze(w, s.token, mealId);
      expect(again.status).toBe(202);
      expect((await analysisRows(w, mealId)).map((x) => x.status)).toEqual(['discarded', 'pending']);
      await drainMeal(w);
      expect((await analysisRows(w, mealId)).map((x) => x.status)).toEqual(['discarded', 'ready']);
    });
  }
});

describe('critério 7: limites e idempotência', () => {
  it('saldo para uma análise e 10 pedidos simultâneos: um passa, os outros recebem AI_BUDGET_EXCEEDED (402)', async () => {
    const s = await student(w, { t: w.B });
    const meals = [];
    for (let i = 0; i < 10; i++) meals.push((await mealWithPhoto(w, s)).mealId);
    const limit = (await w.admin.query('SELECT ai_limit_micro::text AS l FROM teams WHERE id = $1', [w.B.tenantId])).rows[0].l;
    await w.admin.query("DELETE FROM ai_budget_periods WHERE tenant_id = $1 AND period <> '2000-01'", [w.B.tenantId]);
    await w.admin.query('UPDATE teams SET ai_limit_micro = 30000 WHERE id = $1', [w.B.tenantId]);
    try {
      const res = await Promise.all(meals.map((m) => analyze(w, s.token, m)));
      expect(res.filter((r) => r.status === 202)).toHaveLength(1);
      expect(res.filter((r) => r.status !== 202).map(code)).toEqual(Array(9).fill([402, 'AI_BUDGET_EXCEEDED']));
      expect((await w.admin.query('SELECT count(*)::int AS n FROM meal_analyses WHERE meal_id = ANY($1::uuid[])', [meals])).rows[0].n).toBe(1);

      // critério 13c: com o ROLLBACK da rota (a reserva não cabe), nenhum trabalho ai.meal e nenhuma linha de análise ficam
      const extra = await mealWithPhoto(w, s);
      const jobsBefore = await mealJobs(w);
      expect(code(await analyze(w, s.token, extra.mealId))).toEqual([402, 'AI_BUDGET_EXCEEDED']);
      expect(await mealJobs(w)).toBe(jobsBefore);
      expect(await analysisRows(w, extra.mealId)).toEqual([]);
    } finally {
      await w.admin.query('UPDATE teams SET ai_limit_micro = $2::bigint WHERE id = $1', [w.B.tenantId, limit]);
      await drainMeal(w);
    }
  });

  it('o 21º pedido do aluno no dia responde 429 AI_USER_LIMIT com Retry-After', async () => {
    const s = await student(w);
    const { mealId } = await mealWithPhoto(w, s);
    for (let i = 0; i < 20; i++) {
      await w.admin.query(
        `INSERT INTO ai_requests (tenant_id, kind, requested_by, athlete_id, status, reserved_micro, cost_micro, period, finished_at)
         VALUES ($1, 'meal', $2, $2, 'failed', 30000, 0, '2000-01', now())`, [w.A.tenantId, s.id],
      );
    }
    const r = await analyze(w, s.token, mealId);
    expect(code(r)).toEqual([429, 'AI_USER_LIMIT']);
    expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await analysisRows(w, mealId)).toEqual([]);
  });

  it('a mesma Idempotency-Key duas vezes cria uma análise; com análise pending aberta, outra chave responde 409 CONFLICT', async () => {
    const s = await student(w);
    const { mealId } = await mealWithPhoto(w, s);
    const key = randomUUID();
    const r1 = await analyze(w, s.token, mealId, key);
    const r2 = await analyze(w, s.token, mealId, key);
    expect([r1.status, r2.status]).toEqual([202, 202]);
    expect(r2.body).toEqual(r1.body);
    expect(await analysisRows(w, mealId)).toHaveLength(1);
    expect(code(await analyze(w, s.token, mealId))).toEqual([409, 'CONFLICT']);
    expect(await analysisRows(w, mealId)).toHaveLength(1);
    await drainMeal(w);
  });
});

describe('critério 9: foto de álbum nunca sai', () => {
  it('refeição com foto de álbum: 422 VALIDATION_FAILED; sem foto: 422; readMealPhotoBytes de foto de álbum lança ALBUM_NEVER_LEAVES', async () => {
    const s = await student(w);
    const album = await insertPhoto(w, { status: 'active', purpose: 'album', athleteId: s.id, withObject: true });
    const ins = (photoId: string | null) => w.admin.query(
      `INSERT INTO meals (tenant_id, athlete_id, eaten_at, kind, photo_id) VALUES ($1, $2, '2026-11-04T12:00:00Z', 'lunch', $3) RETURNING id`, // descrição cifrada vazia: o teste não a lê
      [w.A.tenantId, s.id, photoId],
    );
    const withAlbum = (await ins(album.id)).rows[0].id;
    const noPhoto = (await ins(null)).rows[0].id;
    w.fake.reset();
    expect(code(await analyze(w, s.token, withAlbum))).toEqual([422, 'VALIDATION_FAILED']);
    expect(code(await analyze(w, s.token, noPhoto))).toEqual([422, 'VALIDATION_FAILED']);
    expect(w.fake.calls).toBe(0);
    const photos = w.app.get(PhotoService);
    await expect(w.app.get(Db).asTenant(w.A.tenantId, () => photos.readMealPhotoBytes(album.id))).rejects.toThrow('ALBUM_NEVER_LEAVES');
  });
});

describe('critério 12: isolamento e papéis', () => {
  it('análise da equipe A: usuário da B recebe 404 em 86 e 87 e não vê a linha; sem token 401; treinador 403', async () => {
    const s = await student(w);
    const { mealId } = await mealWithPhoto(w, s);
    expect((await analyze(w, s.token, mealId)).status).toBe(202);
    await drainMeal(w);
    const other = await student(w, { t: w.B });
    expect(code(await analyze(w, other.token, mealId))).toEqual([404, 'NOT_FOUND']);
    expect(code(await confirm(w, other.token, mealId, { kcal: 1, proteinG: 1, carbsG: 1, fatG: 1 }))).toEqual([404, 'NOT_FOUND']);
    const seen = await w.app.get(Db).asTenant(w.B.tenantId, () =>
      w.app.get(Db).transaction(() => w.app.get(Db).client().$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM meal_analyses WHERE meal_id = ${mealId}::uuid`));
    expect(Number(seen[0]!.n)).toBe(0);
    expect((await api<any>(w.app, 'POST', `/v1/athletes/me/meals/${mealId}/analysis`, { headers: { 'idempotency-key': randomUUID() } })).status).toBe(401);
    expect((await api<any>(w.app, 'POST', `/v1/athletes/me/meals/${mealId}/analysis/confirm`, { body: { kcal: 1, proteinG: 1, carbsG: 1, fatG: 1 } })).status).toBe(401);
    expect(code(await analyze(w, w.A.tokens.coach, mealId))).toEqual([403, 'FORBIDDEN']);
    expect(code(await confirm(w, w.A.tokens.coach, mealId, { kcal: 1, proteinG: 1, carbsG: 1, fatG: 1 }))).toEqual([403, 'FORBIDDEN']);
  });
});

describe('critério 13: registro sem dado da refeição', () => {
  it('frase-sentinela da descrição e valor-sentinela da estimativa não aparecem no registro nem em audit_log.meta', async () => {
    const s = await student(w);
    const { mealId } = await mealWithPhoto(w, s, { description: S_DESC });
    const original = w.fake.analyzeMeal.bind(w.fake);
    w.fake.analyzeMeal = async (req, ctx) => {
      const r = await original(req, ctx);
      if (r.ok) r.data.foods[0]!.name = S_FOOD;
      return r;
    };
    w.logs.length = 0;
    try {
      expect((await analyze(w, s.token, mealId)).status).toBe(202);
      await drainMeal(w);
      expect((await readMeal(w, s.token, mealId)).body.items[0].analysis.foods[0].name).toBe(S_FOOD);
      expect((await confirm(w, s.token, mealId, { kcal: 470, proteinG: 38, carbsG: 52, fatG: 9, description: `${S_DESC} editada` })).status).toBe(200);
      w.fake.forceScenario('invalid_json');
      const m2 = await mealWithPhoto(w, s, { description: S_DESC });
      await analyze(w, s.token, m2.mealId);
      await drainMeal(w);
    } finally {
      w.fake.analyzeMeal = original;
    }
    expect(w.logs.length).toBeGreaterThan(0);
    const all = w.logs.join('\n');
    for (const sentinel of [S_DESC, S_FOOD, 'SENTINELA', 'data:image/jpeg', '/9j/']) expect(all, sentinel).not.toContain(sentinel);
    const meta = (await w.admin.query('SELECT meta::text AS m FROM audit_log')).rows.map((r) => r.m).join('\n');
    expect(meta).not.toContain('SENTINELA');
  });
});
