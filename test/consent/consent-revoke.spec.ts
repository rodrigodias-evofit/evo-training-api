/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-010, critérios 9 e 10: a revogação vale na requisição seguinte, vale também para a leitura que corre junto, e os tratadores.
import { DiscoveryService, MetadataScanner, ModulesContainer, Reflector } from '@nestjs/core';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { RequestMethod } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConsentRevokedRegistry, HEALTH_ROUTE_KEY, NO_HEALTH_KEY, type ConsentRevokedEvent } from '../../src/modules/access/index.js';
import { api } from '../support/app.js';
import { newLinkedAthlete } from './gate-helpers.js';
import { healthRoutes, omittingHealthRoutes, pendingHealthRoutes } from './health-routes.js';
import { createConsentWorld, hold, type ConsentWorld } from './world.js';

let w: ConsentWorld;
const events: ConsentRevokedEvent[] = [];
const control = { failKind: null as string | null, slow: null as Promise<void> | null, slowEntered: null as (() => void) | null };
beforeAll(async () => {
  w = await createConsentWorld('crevoke', 20);
  // HIST-ET-024: a chave `real_photo_ai` nasce desligada; ligada aqui (como evo_migrator) para que a varredura das rotas 86 e 87 veja a autorização decidir.
  await w.admin.query(`UPDATE feature_flags SET enabled = true WHERE key = 'real_photo_ai'`);
  const reg = w.app.get(ConsentRevokedRegistry);
  reg.register({
    kinds: ['album', 'health', 'health_diary', 'album_coach'],
    async onRevoked(e) {
      events.push(e);
      if (control.failKind === e.kind) throw new Error('TRATADOR_FALHOU');
      if (e.kind === 'health' && control.slow) {
        control.slowEntered?.();
        await control.slow;
      }
    },
  });
});
afterAll(async () => {
  await w?.close();
});
const q = async (sql: string, p: unknown[] = []) => (await w.admin.query(sql, p)).rows;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Aluno novo com sessão própria, vinculado ao treinador principal. */
async function student() {
  const { newToken } = await import('../../src/platform/crypto/token.js');
  const id = await newLinkedAthlete(w);
  const { token, hash } = newToken(w.A.tenantId);
  await w.admin.query(`INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at) VALUES ($1, $2, $3, 'web', now() + interval '1 day')`, [w.A.tenantId, id, hash]);
  const decide = (kind: string, decision: string, extra: object = {}) => api<any>(w.app, 'POST', '/v1/athletes/me/consents', { token, body: { kind, textVersion: 2, decision, ...extra } });
  return { id, token, decide };
}

describe('critério 9: a revogação vale já', () => {
  it('concede: 200; revoga: a requisição seguinte do treinador dá 403 CONSENT_REQUIRED; concede de novo: 200', async () => {
    const s = await student();
    const read = () => api<any>(w.app, 'GET', `/_sonda/saude/${s.id}`, { token: w.coachToken });
    expect((await read()).status).toBe(403);
    await s.decide('health', 'granted');
    expect((await read()).status).toBe(200);
    expect((await s.decide('health', 'revoked')).status).toBe(200);
    const r = await read();
    expect([r.status, r.body.error.code, r.body.error.details]).toEqual([403, 'CONSENT_REQUIRED', [{ kinds: ['health'] }]]);
    await s.decide('health', 'granted');
    expect((await read()).status).toBe(200);
  });

  it('leitura em andamento e revogação simultânea: a revogação espera a leitura terminar; depois dela, a leitura seguinte é negada', async () => {
    const s = await student();
    await s.decide('health', 'granted');
    let releaseFn!: () => void;
    hold.release = new Promise<void>((r) => (releaseFn = r));
    const entered = new Promise<void>((r) => (hold.entered = r));
    hold.enabled = true;
    try {
      const reading = api<any>(w.app, 'GET', `/_sonda/saude/${s.id}`, { token: w.coachToken });
      await entered; // a leitura passou pelo gate e segura a transação
      let revoked = false;
      const revoking = s.decide('health', 'revoked').then((r) => ((revoked = true), r));
      await sleep(400);
      expect(revoked, 'a revogação não pode terminar antes de a leitura em andamento acabar').toBe(false);
      expect(await q(`SELECT 1 FROM consents WHERE athlete_id = $1 AND decision = 'revoked'`, [s.id])).toHaveLength(0);
      hold.enabled = false;
      releaseFn();
      expect((await reading).status).toBe(200);
      expect((await revoking).status).toBe(200);
      expect((await api<any>(w.app, 'GET', `/_sonda/saude/${s.id}`, { token: w.coachToken })).status).toBe(403);
    } finally {
      hold.enabled = false;
      releaseFn();
    }
  });

  it('revogação em andamento e leitura que chega: a leitura espera e já enxerga a revogação (nunca entrega dado)', async () => {
    const s = await student();
    await s.decide('health', 'granted');
    let releaseFn!: () => void;
    control.slow = new Promise<void>((r) => (releaseFn = r));
    const entered = new Promise<void>((r) => (control.slowEntered = r));
    try {
      const revoking = s.decide('health', 'revoked');
      await entered; // a revogação segura a trava e ainda não confirmou
      let done = false;
      const reading = api<any>(w.app, 'GET', `/_sonda/saude/${s.id}`, { token: w.coachToken }).then((r) => ((done = true), r));
      await sleep(400);
      expect(done).toBe(false);
      control.slow = null;
      releaseFn();
      expect((await revoking).status).toBe(200);
      const r = await reading;
      expect([r.status, r.body.error.code]).toEqual([403, 'CONSENT_REQUIRED']);
    } finally {
      control.slow = null;
      releaseFn();
    }
  });

  it('rota de saúde sem teste, ou sem marca, reprova; cada rota de saúde nega depois da revogação (varredura de todas as rotas)', async () => {
    const container = w.app.get(ModulesContainer);
    const reflector = w.app.get(Reflector);
    void DiscoveryService;
    void MetadataScanner;
    const found: { key: string; kinds: string[] | undefined; noHealth: boolean | undefined }[] = [];
    for (const m of container.values()) {
      for (const wrapper of m.controllers.values()) {
        const C = wrapper.metatype as (new (...a: never[]) => unknown) | null;
        if (!C) continue;
        const base = Reflect.getMetadata(PATH_METADATA, C) as string | string[] | undefined;
        const prefix = (Array.isArray(base) ? base[0] : base) ?? '';
        for (const name of Object.getOwnPropertyNames(C.prototype)) {
          const handler = Object.getOwnPropertyDescriptor(C.prototype, name)?.value as unknown;
          if (typeof handler !== 'function' || name === 'constructor') continue;
          const method = Reflect.getMetadata(METHOD_METADATA, handler) as number | undefined;
          if (method === undefined) continue;
          const sub = Reflect.getMetadata(PATH_METADATA, handler) as string;
          const path = `/${[prefix, sub === '/' ? '' : sub].map((p) => p.replace(/^\/|\/$/g, '')).filter(Boolean).join('/')}`;
          found.push({
            key: `${RequestMethod[method]} ${path}`,
            kinds: reflector.getAllAndOverride<string[] | undefined>(HEALTH_ROUTE_KEY, [handler as never, C]),
            noHealth: reflector.getAllAndOverride<boolean | undefined>(NO_HEALTH_KEY, [handler as never, C]),
          });
        }
      }
    }
    expect(found.length).toBeGreaterThan(40);
    const unmarked = found.filter((r) => !r.kinds && !r.noHealth).map((r) => `rota sem @HealthRoute nem @NoHealth: ${r.key}`);
    expect(unmarked).toEqual([]);
    const both = found.filter((r) => r.kinds && r.noHealth).map((r) => `rota com as duas marcas: ${r.key}`);
    expect(both).toEqual([]);

    const marked = found.filter((r) => r.kinds);
    const missingTest = marked.filter((r) => !(r.key in healthRoutes) && !(r.key in pendingHealthRoutes) && !(r.key in omittingHealthRoutes)).map((r) => `rota de saúde sem teste: ${r.key}`);
    expect(missingTest).toEqual([]);
    // entrada de teste sem rota marcada também é erro (entrada velha)
    expect(Object.keys({ ...healthRoutes, ...pendingHealthRoutes, ...omittingHealthRoutes }).filter((k) => !marked.some((r) => r.key === k))).toEqual([]);
    expect(marked.length).toBeGreaterThan(0);

    for (const r of marked) {
      const pending = r.key in pendingHealthRoutes;
      if (pending) {
        const spec = pendingHealthRoutes[r.key]!(w);
        const res = await api<any>(w.app, spec.method, spec.path, { token: spec.as === 'athlete' ? w.athleteToken : w.coachToken, body: spec.body, headers: spec.headers });
        expect([res.status, res.body.error.code], `${r.key} deixou de responder 501: mova a entrada para healthRoutes`).toEqual([501, 'NOT_IMPLEMENTED']);
        continue;
      }
      const listed = omittingHealthRoutes[r.key];
      if (listed) {
        // Rota de lista: a revogação tira o aluno da lista (200), nunca dá 403.
        const lspec = listed.spec(w);
        const lcall = () => api<any>(w.app, lspec.method, lspec.path, { token: w.coachToken });
        await w.decideAll(r.kinds!);
        const granted = await lcall();
        expect([granted.status, listed.visible(granted.body, w)], `${r.key} com tudo concedido`).toEqual([200, true]);
        for (const kind of r.kinds!) {
          await w.decide(kind, 'revoked');
          const hidden = await lcall();
          expect([hidden.status, listed.visible(hidden.body, w)], `${r.key} depois de revogar ${kind}`).toEqual([200, false]);
          await w.decide(kind, 'granted');
        }
        continue;
      }
      const spec = healthRoutes[r.key]!(w);
      const call = () => api<any>(w.app, spec.method, spec.path, { token: spec.as === 'athlete' ? w.athleteToken : w.coachToken, body: spec.body, headers: spec.headers });
      const kinds = spec.kinds ?? r.kinds!;
      await w.decideAll(kinds);
      for (const kind of kinds) {
        expect((await call()).status, `${r.key} com tudo concedido`).not.toBe(403);
        await w.decide(kind, 'revoked');
        const denied = await call();
        expect([denied.status, denied.body.error.code], `${r.key} depois de revogar ${kind}`).toEqual([403, 'CONSENT_REQUIRED']);
        await w.decide(kind, 'granted');
      }
    }
  });
});

describe('critério 10: tratadores de revogação', () => {
  it('album com eraseData true: o tratador recebe o evento; tratador de health_diary não é chamado na revogação de album', async () => {
    const s = await student();
    await s.decide('album', 'granted');
    events.length = 0;
    expect((await s.decide('album', 'revoked', { eraseData: true })).body.state).toBe('revoked');
    expect(events).toEqual([{ tenantId: w.A.tenantId, athleteId: s.id, kind: 'album', textVersion: 2, eraseData: true }]);
    events.length = 0;
    await s.decide('meal_ai', 'granted');
    await s.decide('meal_ai', 'revoked'); // o tratador deste teste não ouve meal_ai (o da análise, HIST-ET-024, não grava em `events`)
    expect(events).toEqual([]);
  });
  it('health recebe eraseData true com a escolha de apagar e false sem ela; a rota devolve revoked nos dois casos', async () => {
    const s = await student();
    events.length = 0;
    await s.decide('health', 'granted');
    expect((await s.decide('health', 'revoked', { eraseData: true })).body.state).toBe('revoked');
    await s.decide('health', 'granted');
    expect((await s.decide('health', 'revoked')).body.state).toBe('revoked');
    expect(events.map((e) => [e.kind, e.eraseData])).toEqual([['health', true], ['health', false]]);
  });
  it('quem revogou mantendo o guardado pode pedir o apagamento depois; repetir a revogação sem apagar não grava nem chama ninguém', async () => {
    const s = await student();
    await s.decide('health', 'granted');
    await s.decide('health', 'revoked');
    events.length = 0;
    expect((await s.decide('health', 'revoked')).status).toBe(200);
    expect(events).toEqual([]);
    const r = await s.decide('health', 'revoked', { eraseData: true });
    expect([r.status, r.body.state]).toEqual([200, 'revoked']);
    expect(events.map((e) => [e.athleteId, e.kind, e.eraseData])).toEqual([[s.id, 'health', true]]);
    expect(await q(`SELECT 1 FROM consents WHERE athlete_id = $1 AND decision = 'revoked'`, [s.id])).toHaveLength(2);
    expect((await q(`SELECT meta FROM audit_log WHERE action = 'consent.revoke' AND subject_user_id = $1 ORDER BY occurred_at, id`, [s.id])).map((x: any) => x.meta.eraseData)).toEqual([false, true]);
  });
  it('auditoria final: repetir 10 vezes a revogação com apagamento grava no máximo 1 linha em consents e 1 em audit_log', async () => {
    const s = await student();
    const counts = async () => [
      (await q(`SELECT count(*)::int AS n FROM consents WHERE athlete_id = $1 AND kind = 'album'`, [s.id]))[0].n as number,
      (await q(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'consent.revoke' AND subject_user_id = $1`, [s.id]))[0].n as number,
    ];
    // (1) revogou já apagando: repetir não grava nada
    await s.decide('album', 'granted');
    await s.decide('album', 'revoked', { eraseData: true });
    events.length = 0;
    const before = await counts();
    for (let i = 0; i < 10; i++) {
      const r = await s.decide('album', 'revoked', { eraseData: true });
      expect([r.status, r.body.state]).toEqual([200, 'revoked']);
    }
    expect(await counts()).toEqual(before);
    expect(events).toEqual([]);
    // (2) revogou mantendo o guardado: o primeiro pedido de apagamento grava e apaga; os 9 seguintes não gravam
    await s.decide('album', 'granted');
    await s.decide('album', 'revoked');
    events.length = 0;
    const kept = await counts();
    for (let i = 0; i < 10; i++) expect((await s.decide('album', 'revoked', { eraseData: true })).status).toBe(200);
    expect(await counts()).toEqual([kept[0]! + 1, kept[1]! + 1]);
    expect(events.map((e) => [e.kind, e.eraseData])).toEqual([['album', true]]);
  });
  it('tratador que lança erro desfaz a revogação: estado anterior, nenhuma linha nova, nenhuma auditoria', async () => {
    const s = await student();
    await s.decide('album_coach', 'granted');
    const rowsBefore = (await q('SELECT count(*)::int AS n FROM consents WHERE athlete_id = $1', [s.id]))[0].n;
    const auditBefore = (await q(`SELECT count(*)::int AS n FROM audit_log WHERE subject_user_id = $1`, [s.id]))[0].n;
    control.failKind = 'album_coach';
    try {
      const r = await s.decide('album_coach', 'revoked');
      expect(r.status).toBe(500);
    } finally {
      control.failKind = null;
    }
    expect((await q('SELECT count(*)::int AS n FROM consents WHERE athlete_id = $1', [s.id]))[0].n).toBe(rowsBefore);
    expect((await q(`SELECT count(*)::int AS n FROM audit_log WHERE subject_user_id = $1`, [s.id]))[0].n).toBe(auditBefore);
    const st = (await api<any>(w.app, 'GET', '/v1/athletes/me/consents', { token: s.token })).body.consents.find((c: any) => c.kind === 'album_coach');
    expect(st.state).toBe('granted');
  });
});

// ---- HIST-ET-023: a operação `meal` da sincronização (rota 64 é @NoHealth; quem decide é o tratador) ----
describe('HIST-ET-023: operação meal depois da revogação de health_diary', () => {
  it('com (f): applied; revogada: rejected CONSENT_REQUIRED e nada gravado; apagar continua; concedida de novo: applied', async () => {
    const { randomUUID } = await import('node:crypto');
    const data = { eatenAt: '2027-01-04T12:00:00.000Z', kind: 'lunch', description: 'Refeição de exemplo', kcal: 500, proteinG: 20, carbsG: 60, fatG: 15, photoId: null };
    const send = (id: string, over: Record<string, unknown> = {}) =>
      api<any>(w.app, 'POST', '/v1/sync/batch', { token: w.athleteToken, body: { ops: [{ seq: 1, entity: 'meal', id, rev: 1, deleted: false, data, ...over }] } });
    await w.decide('health_diary', 'granted');
    const kept = randomUUID();
    expect((await send(kept)).body.results[0]).toMatchObject({ result: 'applied' });
    await w.decide('health_diary', 'revoked');
    const id = randomUUID();
    expect((await send(id)).body.results[0]).toMatchObject({ result: 'rejected', code: 'CONSENT_REQUIRED' });
    expect(await q('SELECT 1 FROM meals WHERE id = $1', [id])).toHaveLength(0);
    expect((await send(kept, { rev: 2, deleted: true, data: {} })).body.results[0]).toMatchObject({ result: 'applied', serverRev: 2 });
    await w.decide('health_diary', 'granted');
    expect((await send(id)).body.results[0]).toMatchObject({ result: 'applied' });
  });
});

// ---- HIST-ET-025: a operação `measurement` da sincronização (rota 64 é @NoHealth; quem decide é o tratador) ----
describe('HIST-ET-025: operação measurement depois da revogação de health_diary', () => {
  it('com (f): applied; revogada: rejected CONSENT_REQUIRED e nada gravado; apagar continua; concedida de novo: applied', async () => {
    const { randomUUID } = await import('node:crypto');
    const data = { measuredOn: '2026-11-08', weightKg: 78.9, waistCm: 82, hipCm: null, chestCm: null, armCm: null, thighCm: null };
    const send = (id: string, over: Record<string, unknown> = {}) =>
      api<any>(w.app, 'POST', '/v1/sync/batch', { token: w.athleteToken, body: { ops: [{ seq: 1, entity: 'measurement', id, rev: 1, deleted: false, data, ...over }] } });
    await w.decide('health_diary', 'granted');
    const kept = randomUUID();
    expect((await send(kept)).body.results[0]).toMatchObject({ result: 'applied' });
    await w.decide('health_diary', 'revoked');
    const id = randomUUID();
    expect((await send(id)).body.results[0]).toMatchObject({ result: 'rejected', code: 'CONSENT_REQUIRED' });
    expect(await q('SELECT 1 FROM body_measurements WHERE id = $1', [id])).toHaveLength(0);
    expect((await send(kept, { rev: 2, deleted: true, data: {} })).body.results[0]).toMatchObject({ result: 'applied', serverRev: 2 });
    expect(await q('SELECT 1 FROM body_measurements WHERE id = $1', [kept])).toHaveLength(0);
    await w.decide('health_diary', 'granted');
    expect((await send(id)).body.results[0]).toMatchObject({ result: 'applied' });
  });
});

// ---- HIST-ET-026: rotas 88, 89 e 90 com foto de álbum, e a 95 (apagar, @NoHealth) depois da revogação de (c) ----
describe('HIST-ET-026: foto de álbum depois da revogação de album ou album_coach', () => {
  it('com (c) e (d): 88 (sem arquivo) 400, 89 200, 90 passa da autorização, 93 200, 94 404; revogada: todas CONSENT_REQUIRED; a 95 continua apagando', async () => {
    const { randomUUID } = await import('node:crypto');
    const { signLink } = await import('../../src/platform/http/signed-link.js');
    const s = await student();
    const photoId = randomUUID();
    await w.admin.query(
      `INSERT INTO photos (id, tenant_id, athlete_id, purpose, angle, taken_on, storage_key, bytes, width, height, sha256, dek_wrapped, nonce, key_version, status)
       VALUES ($1, $2, $3, 'album', 'front', '2026-11-04', $4, 1000, 100, 80, $5, $6, $7, 1, 'active')`,
      [photoId, w.A.tenantId, s.id, `${w.A.tenantId}/photos/${photoId}.bin`, Buffer.alloc(32, 1), Buffer.alloc(60, 2), Buffer.alloc(12, 3)],
    );
    const content = () => {
      const exp = Math.floor(Date.now() / 1000) + 300;
      const sig = signLink(process.env.PHOTO_LINK_SECRET!, 'photo', ['photo', photoId, w.A.tenantId, w.A.coachId], exp);
      return api<any>(w.app, 'GET', `/v1/photos/${photoId}/content?exp=${exp}&u=${w.A.tenantId}.${w.A.coachId}&sig=${sig}`);
    };
    const calls = {
      upload88: () => api<any>(w.app, 'POST', '/v1/athletes/me/photos', { token: s.token, body: { purpose: 'album', angle: 'front', takenOn: '2026-11-04' } }),
      link89: () => api<any>(w.app, 'GET', `/v1/photos/${photoId}/link`, { token: w.coachToken }),
      ownLink89: () => api<any>(w.app, 'GET', `/v1/photos/${photoId}/link`, { token: s.token }),
      content90: content,
      list93: () => api<any>(w.app, 'GET', `/v1/athletes/${s.id}/album`, { token: w.coachToken }),
      compare94: () => api<any>(w.app, 'GET', `/v1/athletes/me/album/compare?a=${photoId}&b=${randomUUID()}`, { token: s.token }),
    };
    const code = (r: { status: number; body: any }) => [r.status, r.body?.error?.code];
    await s.decide('album', 'granted');
    await s.decide('album_coach', 'granted');
    expect(code(await calls.upload88())).toEqual([400, 'VALIDATION_FAILED']); // sem arquivo, depois da autorização
    expect((await calls.link89()).status).toBe(200);
    expect((await calls.ownLink89()).status).toBe(200);
    expect(code(await calls.content90())).toEqual([404, 'NOT_FOUND']); // o objeto não existe: a autorização passou
    expect((await calls.list93()).status).toBe(200);
    expect((await calls.compare94()).status).toBe(404);

    await s.decide('album_coach', 'revoked');
    for (const k of ['link89', 'content90', 'list93'] as const) expect(code(await calls[k]()), `${k} sem (d)`).toEqual([403, 'CONSENT_REQUIRED']);
    expect((await calls.ownLink89()).status).toBe(200);
    await s.decide('album_coach', 'granted');

    await s.decide('album', 'revoked');
    for (const k of Object.keys(calls) as Array<keyof typeof calls>) expect(code(await calls[k]()), `${k} sem (c)`).toEqual([403, 'CONSENT_REQUIRED']);
    const del = await api<any>(w.app, 'DELETE', `/v1/athletes/me/album?ids=${photoId}`, { token: s.token });
    expect([del.status, del.body]).toEqual([202, { deleted: 1 }]);
    expect((await q('SELECT status FROM photos WHERE id = $1', [photoId]))[0].status).toBe('deleting');
  });
});
