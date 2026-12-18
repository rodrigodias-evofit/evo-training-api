/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste */
// HIST-ET-024, critérios 1, 2 e 3: a chave `real_photo_ai` nasce desligada e barra a análise em duas camadas (rota e caso de uso);
// nenhuma imagem de teste é arquivo: toda imagem é gerada por código (test/support/fake-image.ts).
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AnalyzeMealUseCase } from '../../../src/modules/ai/index.js';
import { Db } from '../../../src/platform/db/index.js';
import { api } from '../../support/app.js';
import { connect } from '../../support/db.js';
import { gradientJpeg } from '../../support/fake-image.js';
import { analyze, buildAnalysisWorld, code, mealWithPhoto, setFlag, student, type AnalysisWorld } from './support.js';

let w: AnalysisWorld;
beforeAll(async () => { w = await buildAnalysisWorld('ai_flag_off'); }, 120_000);
afterAll(async () => { await w?.close(); });

const root = new URL('../../../', import.meta.url).pathname;
const budgetRows = async () => (await w.admin.query('SELECT tenant_id, period, limit_micro::text, reserved_micro::text, spent_micro::text FROM ai_budget_periods ORDER BY 1, 2')).rows;

describe('critério 1: chave desligada por padrão', () => {
  it('banco recém-migrado: real_photo_ai desligada e GET /v1/features devolve realPhotoAi false', async () => {
    expect((await w.admin.query(`SELECT enabled FROM feature_flags WHERE key = 'real_photo_ai'`)).rows).toEqual([{ enabled: false }]);
    const r = await api<any>(w.app, 'GET', '/v1/features', { token: w.A.tokens.athlete });
    expect([r.status, r.body.realPhotoAi]).toEqual([200, false]);
  });

  it('rota 86 com (b) e (f): 403 FEATURE_DISABLED; nada em ai_requests nem em meal_analyses; gateway sem chamada; orçamento igual', async () => {
    const s = await student(w);
    const { mealId } = await mealWithPhoto(w, s);
    w.fake.reset();
    const before = await budgetRows();
    const r = await analyze(w, s.token, mealId);
    expect(code(r)).toEqual([403, 'FEATURE_DISABLED']);
    expect((await w.admin.query('SELECT count(*)::int AS n FROM ai_requests WHERE requested_by = $1', [s.id])).rows[0].n).toBe(0);
    expect((await w.admin.query('SELECT count(*)::int AS n FROM meal_analyses WHERE meal_id = $1', [mealId])).rows[0].n).toBe(0);
    expect((await w.admin.query(`SELECT count(*)::int AS n FROM pgboss.job WHERE name = 'ai.meal'`)).rows[0].n).toBe(0);
    await w.boss.drain('ai.meal');
    expect([w.fake.calls, w.fake.sent]).toEqual([0, 0]);
    expect(await budgetRows()).toEqual(before);
  });
});

describe('critério 2: segunda barreira no caso de uso', () => {
  it('desligada: AnalyzeMealUseCase.run devolve FEATURE_DISABLED sem chamar o gateway (AI_PROVIDER=fake); ligada por SQL como evo_ops: a chamada passa', async () => {
    const uc = w.app.get(AnalyzeMealUseCase);
    const db = w.app.get(Db);
    const input = { imageJpeg: await gradientJpeg(), forbidden: ['Aluno Exemplo Novo'], requestId: 'teste-flag', tenantId: w.A.tenantId };
    w.fake.reset();
    const off = await db.asTenant(w.A.tenantId, () => uc.run(input));
    expect(off).toEqual({ ok: false, failure: { code: 'FEATURE_DISABLED' } });
    expect(w.fake.calls).toBe(0);

    const ops = await connect(w.td.opsUrl);
    try {
      await ops.query(`UPDATE feature_flags SET enabled = true, updated_at = now(), updated_by = 'teste' WHERE key = 'real_photo_ai'`);
    } finally {
      await ops.end();
    }
    const on = await db.asTenant(w.A.tenantId, () => uc.run(input));
    expect(on.ok).toBe(true);
    expect([w.fake.calls, w.fake.sent]).toEqual([1, 1]);
    await setFlag(w, false);
  });
});

describe('critério 3: nenhuma imagem real no repositório', () => {
  it('não há .jpg, .jpeg, .png, .webp, .heic nem .gif em test/, prisma/seed/ e contract/', () => {
    const found: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(jpe?g|png|webp|heic|gif)$/i.test(name)) found.push(p.slice(root.length));
      }
    };
    for (const d of ['test', 'prisma/seed', 'contract']) walk(join(root, d));
    expect(found).toEqual([]);
  });
});
