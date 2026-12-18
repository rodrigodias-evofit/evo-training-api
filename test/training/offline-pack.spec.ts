/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-018, critério 12: pacote sem internet (rota 63): conteúdo, o que ele NÃO leva, estados das autorizações, ETag e 304.
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { athleteWeekSchema } from '../../src/modules/weeks/api/approve.dto.js';
import { PACK_CONSENT_KINDS, makeOfflinePackSchema } from '../../src/modules/training/api/pack.dto.js';
import { canonicalJson } from '../../src/platform/idempotency/index.js';
import { OfflinePackRegistry, RESERVED_PACK_KEYS } from '../../src/platform/sync/index.js';
import { api } from '../support/app.js';
import { grantConsent } from '../support/seed-full.js';
import { buildTrainingWorld, decideHealth, newAthlete, one, op, painData, publishedWeekFor, sessionData, setData, type TrainingWorld } from './harness.js';

let w: TrainingWorld;
beforeAll(async () => { w = await buildTrainingWorld('offpack'); });
afterAll(async () => { await w?.close(); });

const packSchema = makeOfflinePackSchema(athleteWeekSchema);
const get = (token: string, headers: Record<string, string> = {}) => api<any>(w.app, 'GET', '/v1/athletes/me/offline-pack', { token, headers });
const sha = (body: any): string => createHash('sha256').update(canonicalJson({ ...body, generatedAt: undefined })).digest('hex'); // canonicalJson ignora chave undefined
const day = async (offset: number): Promise<string> => (await w.admin.query(`SELECT ((now() AT TIME ZONE 'America/Sao_Paulo')::date + $1::int)::text AS d`, [offset])).rows[0].d;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Aluno novo com semanas: duas passadas (vale a de maior data até hoje), um rascunho amanhã, e duas futuras (vale a mais próxima). */
async function withWeeks() {
  const a = await newAthlete(w);
  const old = await publishedWeekFor(w, a.id, w.A, await day(-10));
  const cur = await publishedWeekFor(w, a.id, w.A, await day(-3));
  const week = (await w.admin.query('INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, $4) RETURNING id', [w.A.tenantId, a.id, w.A.coachId, await day(1)])).rows[0].id;
  await w.admin.query(
    `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by) VALUES ($1, $2, 1, 'draft', 'progredir', 'base', 'manual', 'empty', 'method-v1', $3)`,
    [w.A.tenantId, week, w.A.coachId]);
  const next = await publishedWeekFor(w, a.id, w.A, await day(4));
  const far = await publishedWeekFor(w, a.id, w.A, await day(11));
  return { ...a, old, cur, next, far };
}

describe('conteúdo', () => {
  it('leva semana atual e próxima (a publicada mais recente até hoje e a mais próxima depois de hoje; rascunho não conta), exercícios, perfil, equipe, autorizações e sessões', async () => {
    const a = await withWeeks();
    const r = await get(a.token);
    expect(r.status).toBe(200);
    const pack = packSchema.parse(r.body);
    expect(Object.keys(r.body).sort()).toEqual([...RESERVED_PACK_KEYS, 'wods'].sort()); // `wods` entra pelo registro (HIST-ET-022)
    expect(pack.schemaVersion).toBe(1);
    expect((pack.weeks.current as any).versionId).toBe(a.cur.versionId);
    expect((pack.weeks.next as any).versionId).toBe(a.next.versionId);
    expect((pack.weeks.current as any).view).toBe('athlete');
    expect(pack.exercises).toEqual([{ id: w.A.ids.exerciseId, name: 'Agachamento Exemplo A', videoQuery: 'agachamento exemplo a execucao' }]);
    expect(pack.team).toEqual({ name: 'Equipe Exemplo A', accentHex: '#1A73E8', timezone: 'America/Sao_Paulo' });
    expect(pack.athlete).toEqual({ id: a.id, name: 'Aluno Exemplo Novo' });
    expect(pack.profile).toEqual({ goal: null, level: null, daysPerWeek: null, minutesPerSession: null });
    expect(pack.consents).toEqual({ health: 'none', health_diary: 'none', meal_ai: 'none', album: 'none', album_coach: 'none', bodyfat: 'none' });
    expect(pack.recentSessions).toEqual([]);
    expect(Math.abs(new Date(pack.generatedAt).getTime() - Date.now())).toBeLessThan(30_000);
  });

  it('aluno sem semana publicada: weeks com null e exercises vazio; perfil e autorizações do aluno da equipe A (fixture)', async () => {
    const lone = await newAthlete(w);
    const r = await get(lone.token);
    expect(r.body.weeks).toEqual({ current: null, next: null });
    expect(r.body.exercises).toEqual([]);
    const fx = await get(w.A.tokens.athlete);
    expect(fx.body.profile).toEqual({ goal: 'general', level: 'beginner', daysPerWeek: 3, minutesPerSession: 60 });
    expect(fx.body.consents.health_diary).toBe('granted');
    expect(fx.body.weeks.current).toBeNull();
    expect(fx.body.weeks.next.startDate).toBe('2027-03-01'); // só a semana da fixture, no futuro
  });

  it('não leva lesão, medida, refeição, foto, nota de sessão nem nota de dor (a equipe A tem lesão, nota de sessão e alerta de dor na fixture)', async () => {
    expect((await w.admin.query('SELECT 1 FROM injuries WHERE athlete_id = $1', [w.A.athleteId])).rowCount).toBe(1);
    await decideHealth(w, w.A.tokens.athlete, 'granted');
    const r = await get(w.A.tokens.athlete);
    expect(r.body.recentSessions).toHaveLength(1);
    const withoutConsents = JSON.stringify({ ...r.body, consents: undefined }); // os nomes das autorizações (meal_ai, bodyfat) são estados, não dado
    expect(withoutConsents).not.toMatch(/shoulder|ombro|injur|les[aã]o|Anotação de exemplo|Dor ao (descer|subir)|photo|foto|meal|refei|measure|medida/i);
    const keys: string[] = [];
    const walk = (n: any, path: string): void => {
      if (Array.isArray(n)) n.forEach((x) => walk(x, path));
      else if (n && typeof n === 'object') for (const [k, v] of Object.entries(n)) { keys.push(`${path}.${k}`); walk(v, `${path}.${k}`); }
    };
    walk(r.body.recentSessions, 'recentSessions');
    expect(keys.filter((k) => /note|pain|injur/i.test(k))).toEqual([]);
  });

  it('as 5 últimas sessões por received_at, sem as apagadas, cada uma com as suas séries (sem as apagadas)', async () => {
    const a = await newAthlete(w);
    const v = await publishedWeekFor(w, a.id, w.A, await day(-1));
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) {
      const id = randomUUID();
      ids.push(id);
      await one(w, op('session', sessionData(w.A, { weekVersionId: v.versionId }), { id }), a.token);
    }
    const gone = ids[6]!;
    await one(w, op('session', sessionData(w.A, { weekVersionId: v.versionId }), { id: gone, rev: 2, deleted: true }), a.token);
    const alive = ids[5]!;
    const keep = randomUUID();
    await one(w, op('set', setData(w.A, alive, { weekItemId: v.itemId, setNo: 1 }), { id: keep }), a.token);
    const drop = randomUUID();
    await one(w, op('set', setData(w.A, alive, { weekItemId: v.itemId, setNo: 2 }), { id: drop }), a.token);
    await one(w, op('set', setData(w.A, alive, { weekItemId: v.itemId, setNo: 2 }), { id: drop, rev: 2, deleted: true }), a.token);
    const r = await get(a.token);
    expect(r.body.recentSessions.map((s: any) => s.id)).toEqual([alive, ids[4], ids[3], ids[2], ids[1]]);
    expect(r.body.recentSessions[0].sets.map((s: any) => s.id)).toEqual([keep]);
  });
});

describe('estados das autorizações', () => {
  const states = async (token: string) => (await get(token)).body.consents.health;
  it('none, granted, declined, revoked', async () => {
    const a = await newAthlete(w);
    expect(await states(a.token)).toBe('none');
    await grantConsent(w.admin, w.A.tenantId, a.id, 'health', 'declined');
    expect(await states(a.token)).toBe('declined');
    await grantConsent(w.admin, w.A.tenantId, a.id, 'health', 'granted');
    expect(await states(a.token)).toBe('granted');
    await grantConsent(w.admin, w.A.tenantId, a.id, 'health', 'revoked');
    expect(await states(a.token)).toBe('revoked');
  });
});

describe('ETag e 304', () => {
  it('cabeçalhos; o ETag é o SHA-256 do JSON canônico SEM generatedAt; duas chamadas seguidas dão o mesmo ETag mesmo com generatedAt diferente', async () => {
    const a = await newAthlete(w);
    const first = await get(a.token);
    expect(first.headers.get('cache-control')).toBe('private, no-cache');
    expect(first.headers.get('etag')).toBe(`"${sha(first.body)}"`);
    expect(first.headers.get('etag')).toMatch(/^"[0-9a-f]{64}"$/);
    await sleep(25);
    const second = await get(a.token);
    expect(second.body.generatedAt).not.toBe(first.body.generatedAt);
    expect(second.headers.get('etag')).toBe(first.headers.get('etag'));
  });

  it('If-None-Match igual devolve 304 sem corpo (também no formato fraco e numa lista); diferente devolve 200', async () => {
    const a = await newAthlete(w);
    const etag = (await get(a.token)).headers.get('etag')!;
    for (const header of [etag, `W/${etag}`, `"outro", ${etag}`, '*']) {
      const r = await get(a.token, { 'if-none-match': header });
      expect([r.status, r.text, r.headers.get('etag')], header).toEqual([304, '', etag]);
    }
    const other = await get(a.token, { 'if-none-match': '"0000"' });
    expect(other.status).toBe(200);
  });

  it('o ETag muda quando uma série nova é gravada e quando um estado de autorização muda', async () => {
    const a = await newAthlete(w);
    const v = await publishedWeekFor(w, a.id, w.A, await day(-1));
    const s = randomUUID();
    await one(w, op('session', sessionData(w.A, { weekVersionId: v.versionId }), { id: s }), a.token);
    const e0 = (await get(a.token)).headers.get('etag');
    await one(w, op('set', setData(w.A, s, { weekItemId: v.itemId }), {}), a.token);
    const e1 = (await get(a.token)).headers.get('etag');
    expect(e1).not.toBe(e0);
    expect((await get(a.token, { 'if-none-match': e0! })).status).toBe(200);
    await decideHealth(w, a.token, 'granted');
    const e2 = (await get(a.token)).headers.get('etag');
    expect(e2).not.toBe(e1);
    // nota de dor gravada depois da autorização não entra no pacote e não muda o ETag
    await one(w, op('pain_alert', painData(w.A, s, { note: 'nota que fica fora' })), a.token);
    const r = await get(a.token);
    expect(r.headers.get('etag')).toBe(e2);
    expect(r.text).not.toContain('nota que fica fora');
  });
});

describe('papéis', () => {
  it('treinador e administrador: 403; sem token: 401', async () => {
    expect((await get(w.A.tokens.coach)).status).toBe(403);
    expect((await get(w.A.tokens.admin)).status).toBe(403);
    expect((await get('')).status).toBe(401);
  });
});

describe('seções de outros módulos (registro)', () => {
  it('uma seção registrada entra como pack[key] e muda o ETag; chave reservada ou repetida é recusada', async () => {
    const a = await newAthlete(w);
    const before = await get(a.token);
    const reg = w.app.get(OfflinePackRegistry);
    expect(() => reg.register({ key: 'weeks', build: async () => ({}) })).toThrow(/reservada/);
    for (const key of RESERVED_PACK_KEYS) expect(() => reg.register({ key, build: async () => ({}) }), key).toThrow();
    // `wods` já é a seção real do módulo wods (HIST-ET-022): repetir a chave é recusado. O teste usa uma chave própria.
    expect(() => reg.register({ key: 'wods', build: async () => [] })).toThrow(/duplicada/);
    reg.register({ key: 'secaoTeste', build: async (athleteId) => [{ forAthlete: athleteId, title: 'Seção de teste' }] });
    expect(() => reg.register({ key: 'secaoTeste', build: async () => [] })).toThrow(/duplicada/);
    const after = await get(a.token);
    expect(after.body.secaoTeste).toEqual([{ forAthlete: a.id, title: 'Seção de teste' }]);
    expect(after.headers.get('etag')).not.toBe(before.headers.get('etag'));
    expect(packSchema.safeParse(after.body).success).toBe(true);
    expect(Object.keys(after.body).filter((k) => !(RESERVED_PACK_KEYS as readonly string[]).includes(k)).sort()).toEqual(['secaoTeste', 'wods']);
    expect(PACK_CONSENT_KINDS).toHaveLength(6);
  });
});

// Por último: o texto 2 vale para o banco inteiro e muda o estado de todos os que concederam o texto 1.
describe('texto antigo (stale)', () => {
  const states = async (token: string) => (await get(token)).body.consents.health;
  it('stale (texto antigo) nunca vira granted; depois do novo aceite volta a granted', async () => {
    const a = await newAthlete(w, w.A, { health: true });
    expect(await states(a.token)).toBe('granted');
    await w.admin.query(`INSERT INTO consent_texts (kind, version, body_pt, body_sha256) VALUES ('health', 3, 'Texto novo', sha256(convert_to('Texto novo', 'UTF8')))`);
    expect(await states(a.token)).toBe('stale');
    expect((await get(a.token)).body.consents).toMatchObject({ health: 'stale' });
    expect((await decideHealth(w, a.token, 'granted', { textVersion: 3 })).status).toBe(200);
    expect(await states(a.token)).toBe('granted');
  });
});
