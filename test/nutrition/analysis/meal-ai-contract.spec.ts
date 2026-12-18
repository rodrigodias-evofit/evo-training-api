/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de teste */
// HIST-ET-024, critério 8 (RNF-9): contrato do corpo da análise. O OpenRouterGateway real recebe um cliente HTTP espião (sem rede) e uma
// chave-sentinela; nenhuma chave real é lida. A parte de ponta a ponta usa o FakeAiGateway, que monta o mesmo corpo com buildMealBody.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildForbidden } from '../../../src/modules/ai/index.js';
import { HttpNetworkError, type HttpPost } from '../../../src/modules/ai/infra/openrouter.client.js';
import { OpenRouterGateway } from '../../../src/modules/ai/infra/openrouter.gateway.js';
import { assertMealBodyClean, buildMealBody, mealStrictSchema } from '../../../src/modules/ai/infra/openrouter.meal.js';
import { PiiLeakError } from '../../../src/modules/ai/infra/pii-guard.js';
import { gradientJpeg, jpegSegments, jpegWithExif } from '../../support/fake-image.js';
import { completion } from '../../ai/provider-server.js';
import { sentinelKey } from '../../ai/helpers.js';
import { analysisRows, analyze, buildAnalysisWorld, drainMeal, mealWithPhoto, setFlag, student, type AnalysisWorld } from './support.js';

const KEY = sentinelKey();
const MODEL = 'fornecedor/modelo-visao-exemplo';
const person = { name: 'Pessoa Exemplo Sentinela', email: 'pessoa.sentinela@exemplo.test', phone: null, birthDate: '1990-05-17' };
const DESCRIPTION = 'Marmita da tia Sentinela';
const forbidden = [...buildForbidden({ athlete: person, coach: { name: null, email: null, phone: null, birthDate: null } as never }), DESCRIPTION];
const ESTIMATE = {
  schemaVersion: 1, foods: [{ name: 'Arroz', portion: '4 colheres de sopa', kcal: 200 }], kcal: 200, proteinG: 4, carbsG: 44, fatG: 0.5, marginPct: 30,
};
const ctx = { requestId: 'r', tenantId: 't', timeoutMs: 5000, attempt: 1 as const, forbidden };

interface Sent { url: string; headers: Record<string, string>; body: string }
function spy(reply: (n: number) => Promise<{ status: number; text: string }> | { status: number; text: string } = () => ({ status: 200, text: JSON.stringify(completion(ESTIMATE)) })) {
  const sent: Sent[] = [];
  const post: HttpPost = async (url, init) => {
    sent.push({ url, headers: init.headers, body: init.body });
    const r = await reply(sent.length);
    return { status: r.status, retryAfter: null, text: r.text };
  };
  return { sent, post };
}
const gateway = (post: HttpPost, modelVision: string | null = MODEL) =>
  new OpenRouterGateway({ nodeEnv: 'test', baseUrl: 'http://127.0.0.1:9', modelWeek: 'fornecedor/modelo-exemplo', modelVision: modelVision ?? undefined, priceInMicroPerMtok: 0, priceOutMicroPerMtok: 0 }, KEY, post);

/** Captura stdout e stderr do processo enquanto `fn` roda (o Logger do Nest escreve ali). */
async function captureOutput(fn: () => Promise<unknown>): Promise<string> {
  const out: string[] = [];
  const o = process.stdout.write.bind(process.stdout);
  const e = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((c: any, ...rest: any[]) => { out.push(String(c)); return o(c, ...rest); }) as typeof process.stdout.write;
  process.stderr.write = ((c: any, ...rest: any[]) => { out.push(String(c)); return e(c, ...rest); }) as typeof process.stderr.write;
  try {
    await fn().catch((err: unknown) => out.push(String(err), JSON.stringify(err), (err as Error)?.stack ?? ''));
  } finally {
    process.stdout.write = o;
    process.stderr.write = e;
  }
  return out.join('\n');
}

describe('critério 8: corpo entregue ao gateway real', () => {
  it('chaves exatas de buildMealBody, privacidade, esquema estrito, uma imagem JPEG sem APP1 nem APP13 e nada do aluno', async () => {
    const jpeg = await gradientJpeg();
    const { sent, post } = spy();
    const r = await gateway(post).analyzeMeal({ imageJpegBase64: jpeg.toString('base64') }, ctx);
    expect(r.ok).toBe(true);
    expect(sent).toHaveLength(1);
    const s = sent[0]!;
    expect(s.url).toMatch(/\/chat\/completions$/);
    expect(s.headers.authorization).toBe(`Bearer ${KEY}`);
    const body = JSON.parse(s.body);
    expect(Object.keys(body).sort()).toEqual(Object.keys(buildMealBody(MODEL, 'x', mealStrictSchema())).sort());
    expect(body).toEqual(JSON.parse(JSON.stringify(buildMealBody(MODEL, jpeg.toString('base64'), mealStrictSchema()))));
    expect(body.provider).toEqual({ data_collection: 'deny', zdr: true, require_parameters: true, allow_fallbacks: false });
    expect(body.response_format.json_schema.strict).toBe(true);
    const images = (body.messages as any[]).flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((p: any) => p.type === 'image_url');
    expect(images).toHaveLength(1);
    const b64 = String(images[0].image_url.url).replace(/^data:image\/jpeg;base64,/, '');
    const bytes = Buffer.from(b64, 'base64');
    expect(bytes.subarray(0, 2).toString('hex')).toBe('ffd8');
    const segs = jpegSegments(bytes);
    expect(segs).not.toContain(0xe1);
    expect(segs).not.toContain(0xed);
    const text = s.body.toLowerCase();
    for (const f of [person.name, person.email, person.birthDate, '17/05/1990', DESCRIPTION]) expect(text).not.toContain(f.toLowerCase());
    expect(s.body).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i); // nenhum id
    expect(s.body).not.toContain(KEY);
  });

  it('nome do aluno ou descrição no corpo: PiiGuard lança PiiLeakError antes do envio; o cliente HTTP não é chamado', async () => {
    const b64 = (await gradientJpeg()).toString('base64');
    const named = buildMealBody(MODEL, b64, mealStrictSchema());
    (named.messages[1]!.content as any[])[0].text = `Refeição de ${person.name}`;
    expect(() => assertMealBodyClean(named, forbidden)).toThrow(PiiLeakError);
    const described = { ...buildMealBody(MODEL, b64, mealStrictSchema()), extra: DESCRIPTION };
    expect(() => assertMealBodyClean(described, forbidden)).toThrow(PiiLeakError);
  });

  it('sem AI_MODEL_VISION: AI_NO_PROVIDER sem chamada de rede', async () => {
    const { sent, post } = spy();
    const r = await gateway(post, null).analyzeMeal({ imageJpegBase64: (await gradientJpeg()).toString('base64') }, ctx);
    expect(r).toMatchObject({ ok: false, failure: { code: 'AI_NO_PROVIDER' } });
    expect(sent).toEqual([]);
  });

  it('a chave nunca aparece em registro, em resultado nem em erro (401, rede caída, resposta inválida)', async () => {
    const replies = [
      () => ({ status: 401, text: JSON.stringify({ error: { message: `chave ${KEY} inválida` } }) }),
      () => { throw new HttpNetworkError(); },
      () => ({ status: 200, text: `{"eco":"${KEY}"` }),
    ];
    for (const reply of replies) {
      const { post } = spy(reply);
      let result: unknown;
      const output = await captureOutput(async () => { result = await gateway(post).analyzeMeal({ imageJpegBase64: (await gradientJpeg()).toString('base64') }, ctx); });
      expect(output).not.toContain(KEY);
      expect(JSON.stringify(result, (_k, v) => (typeof v === 'bigint' ? String(v) : v))).not.toContain(KEY);
    }
  });
});

describe('critério 8: ponta a ponta pelo trabalho (FakeAiGateway)', () => {
  let w: AnalysisWorld;
  beforeAll(async () => {
    w = await buildAnalysisWorld('meal_ai_contract');
    await setFlag(w, true);
  }, 120_000);
  afterAll(async () => { await w?.close(); });

  it('o corpo que sai do trabalho não leva nome, e-mail, nascimento, descrição nem ids; a imagem segue sem APP1 nem APP13', async () => {
    const s = await student(w, { name: 'Aluna Sentinela Exemplo' });
    const { mealId, photoId } = await mealWithPhoto(w, s, { description: DESCRIPTION });
    w.fake.reset();
    const r = await analyze(w, s.token, mealId);
    expect(r.status).toBe(202);
    const seen: string[][] = [];
    const original = w.fake.analyzeMeal.bind(w.fake);
    w.fake.analyzeMeal = (req, c) => { seen.push([...c.forbidden]); return original(req, c); };
    try {
      await drainMeal(w);
    } finally {
      w.fake.analyzeMeal = original;
    }
    expect((await analysisRows(w, mealId))[0].status).toBe('ready');
    // a lista que o PiiGuard confere leva nome, e-mail, nascimento e descrição do aluno
    expect(seen).toHaveLength(1);
    expect(seen[0]).toEqual(expect.arrayContaining([s.name, s.email, '1990-05-17', DESCRIPTION]));
    expect(w.fake.sentBodies).toHaveLength(1);
    const text = w.fake.sentBodies[0]!;
    for (const f of [s.name, s.email, '1990-05-17', DESCRIPTION, s.id, mealId, photoId, r.body.analysisId, r.body.aiRequestId, w.A.tenantId]) {
      expect(text.toLowerCase(), f).not.toContain(f.toLowerCase());
    }
    const b64 = JSON.parse(text).messages[1].content[1].image_url.url.replace(/^data:image\/jpeg;base64,/, '');
    const segs = jpegSegments(Buffer.from(b64, 'base64'));
    expect(segs).not.toContain(0xe1);
    expect(segs).not.toContain(0xed);
  });

  it('nome do aluno no corpo pelo trabalho (cenário pii_leak): nada sai, análise failed com AI_BAD_REQUEST e pedido acertado', async () => {
    const s = await student(w, { name: 'Aluno Vazamento Exemplo' });
    const { mealId } = await mealWithPhoto(w, s);
    const r = await analyze(w, s.token, mealId);
    w.fake.reset();
    w.fake.forceScenario('pii_leak');
    try {
      await drainMeal(w);
    } finally {
      w.fake.forceScenario();
    }
    expect([w.fake.calls > 0, w.fake.sent, w.fake.sentBodies]).toEqual([true, 0, []]);
    expect((await analysisRows(w, mealId))[0]).toMatchObject({ status: 'failed', failure_code: 'AI_BAD_REQUEST', kcal_est: null });
    expect((await w.admin.query('SELECT status FROM ai_requests WHERE id = $1', [r.body.aiRequestId])).rows[0].status).toBe('failed');
  });

  it('imagem com EXIF que chegasse ao caso de uso: AI_BAD_REQUEST IMAGE_NOT_CLEAN_JPEG sem chamar o gateway', async () => {
    const { AnalyzeMealUseCase } = await import('../../../src/modules/ai/index.js');
    const { Db } = await import('../../../src/platform/db/index.js');
    const exif = await jpegWithExif();
    expect(jpegSegments(exif)).toContain(0xe1); // a imagem de prova tem mesmo o segmento
    w.fake.reset();
    const r = await w.app.get(Db).asTenant(w.A.tenantId, () =>
      w.app.get(AnalyzeMealUseCase).run({ imageJpeg: exif, forbidden: [], requestId: 'teste', tenantId: w.A.tenantId }));
    expect(r).toMatchObject({ ok: false, failure: { code: 'AI_BAD_REQUEST', reasons: ['IMAGE_NOT_CLEAN_JPEG'] } });
    expect(w.fake.calls).toBe(0);
  });
});
