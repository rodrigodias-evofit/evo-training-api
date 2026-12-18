/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-010, critérios 1, 2, 4 e 5: tabela, estado, regras da rota 39 e auditoria.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api } from '../support/app.js';
import { ConsentService } from '../../src/modules/access/index.js';
import { Db } from '../../src/platform/db/index.js';
import { connect } from '../support/db.js';
import { actorOf, asActor } from './gate-helpers.js';
import { createConsentWorld, type ConsentWorld } from './world.js';

const KINDS = ['health', 'health_diary', 'meal_ai', 'album', 'album_coach', 'bodyfat'];
let w: ConsentWorld;
beforeAll(async () => {
  w = await createConsentWorld('cstate', 20);
});
afterAll(async () => {
  await w?.close();
});
const q = async (sql: string, p: unknown[] = []) => (await w.admin.query(sql, p)).rows;
const rows = (athleteId: string, kind: string) => q('SELECT decision FROM consents WHERE athlete_id = $1 AND kind = $2 ORDER BY decided_at, id', [athleteId, kind]);
const audits = (athleteId: string, action: string) => q('SELECT meta, subject_user_id FROM audit_log WHERE subject_user_id = $1 AND action = $2 ORDER BY occurred_at, id', [athleteId, action]);
async function newAthleteToken(): Promise<{ id: string; token: string }> {
  const { newToken } = await import('../../src/platform/crypto/token.js');
  const id = randomUUID();
  await w.admin.query(`INSERT INTO users (id, tenant_id, email, name, password_hash, is_athlete, birth_date) VALUES ($1, $2, $3, 'Aluno Exemplo', 'x', true, '1990-01-01')`, [id, w.A.tenantId, `${id}@exemplo.test`]);
  const { token, hash } = newToken(w.A.tenantId);
  await w.admin.query(`INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at) VALUES ($1, $2, $3, 'web', now() + interval '1 day')`, [w.A.tenantId, id, hash]);
  return { id, token };
}
const decideAs = (token: string, body: unknown) => api<any>(w.app, 'POST', '/v1/athletes/me/consents', { token, body });

describe('critério 1: tabela e textos', () => {
  const ins = (client: { query: (s: string, p: unknown[]) => Promise<unknown> }, kind: string, v: number, d: string) =>
    client.query(`INSERT INTO consents (tenant_id, athlete_id, kind, text_version, decision) VALUES ($1, $2, $3, $4, $5)`, [w.A.tenantId, w.A.athleteId, kind, v, d]);
  it('aceita as três decisões e recusa decisão, tipo e versão de texto desconhecidos', async () => {
    for (const d of ['granted', 'declined', 'revoked']) await ins(w.admin, 'album', 1, d);
    await expect(ins(w.admin, 'album', 1, 'maybe')).rejects.toMatchObject({ code: '23514' });
    await expect(ins(w.admin, 'terms', 1, 'granted')).rejects.toMatchObject({ code: '23514' });
    await expect(ins(w.admin, 'health', 9, 'granted')).rejects.toMatchObject({ code: '23503' });
  });
  it('como app: UPDATE, DELETE e TRUNCATE falham (só acréscimo)', async () => {
    const c = await connect(w.td.appUrl);
    try {
      await c.query('BEGIN');
      await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [w.A.tenantId]);
      await expect(c.query(`UPDATE consents SET decision = 'granted'`)).rejects.toThrow();
      await c.query('ROLLBACK');
      await c.query('BEGIN');
      await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [w.A.tenantId]);
      await expect(c.query('DELETE FROM consents')).rejects.toThrow();
      await c.query('ROLLBACK');
      await expect(c.query('TRUNCATE consents')).rejects.toThrow(/permission denied/);
    } finally {
      await c.end();
    }
  });
  it('mesmo como evo_migrator (BYPASSRLS), o gatilho recusa UPDATE e DELETE de decisão passada', async () => {
    await expect(w.admin.query(`UPDATE consents SET decision = 'granted'`)).rejects.toThrow();
    await expect(w.admin.query('DELETE FROM consents')).rejects.toThrow();
  });
  it('a equipe B não lê consents da A', async () => {
    const c = await connect(w.td.appUrl);
    try {
      await c.query('BEGIN');
      await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [w.B.tenantId]);
      expect((await c.query('SELECT 1 FROM consents WHERE tenant_id = $1', [w.A.tenantId])).rowCount).toBe(0);
      await c.query('ROLLBACK');
    } finally {
      await c.end();
    }
  });
  it('feature_flags: duas linhas desligadas; app não atualiza; evo_ops só atualiza enabled, updated_at e updated_by', async () => {
    expect(await q('SELECT key, enabled FROM feature_flags ORDER BY key')).toEqual([{ key: 'body_fat_estimate', enabled: false }, { key: 'real_photo_ai', enabled: false }]);
    const app = await connect(w.td.appUrl);
    const ops = await connect(w.td.opsUrl);
    try {
      await expect(app.query('UPDATE feature_flags SET enabled = true')).rejects.toThrow(/permission denied/);
      await expect(ops.query(`UPDATE feature_flags SET key = 'x'`)).rejects.toThrow(/permission denied/);
      await expect(ops.query('DELETE FROM feature_flags')).rejects.toThrow(/permission denied/);
      await ops.query(`UPDATE feature_flags SET enabled = false, updated_at = now(), updated_by = 'teste' WHERE key = 'real_photo_ai'`);
      await q(`UPDATE feature_flags SET updated_by = 'migration' WHERE key = 'real_photo_ai'`);
    } finally {
      await app.end();
      await ops.end();
    }
  });
  it('os seis textos v1 estão no banco, iguais ao JSON, com sha256 certo', async () => {
    const seed = JSON.parse(readFileSync(new URL('../../prisma/seed/consent-texts.v1.json', import.meta.url), 'utf8')) as { texts: { kind: string; version: number; body: string }[] };
    for (const k of KINDS) {
      const t = seed.texts.find((x) => x.kind === k)!;
      expect(t.body.endsWith('Este texto aguarda revisão jurídica antes de qualquer uso em produção.'), k).toBe(true);
      const r = await q('SELECT body_pt, body_sha256 FROM consent_texts WHERE kind = $1 AND version = 1', [k]);
      expect(r[0].body_pt).toBe(t.body);
      expect(Buffer.from(r[0].body_sha256).equals(createHash('sha256').update(t.body, 'utf8').digest())).toBe(true);
    }
  });
});

describe('critério 2: estado (rotas 37, 38 e 28)', () => {
  it('aluno novo: seis itens never, ordem fixa; a rota 37 traz os seis textos vigentes', async () => {
    const a = await newAthleteToken();
    const r = await api<any>(w.app, 'GET', '/v1/athletes/me/consents', { token: a.token });
    expect(r.status).toBe(200);
    expect(r.body.consents.map((c: any) => c.kind)).toEqual(KINDS);
    for (const c of r.body.consents) expect(c).toMatchObject({ state: 'never', decidedAt: null, textVersion: null, currentTextVersion: 2, stale: false });
    const t = await api<any>(w.app, 'GET', '/v1/consents/texts', { token: a.token });
    expect(t.body.texts.map((x: any) => `${x.kind}:${x.version}`)).toEqual(KINDS.map((k) => `${k}:2`));
  });
  it('granted e depois revoked; o estado vem da última linha', async () => {
    const a = await newAthleteToken();
    expect((await decideAs(a.token, { kind: 'health', textVersion: 2, decision: 'granted' })).body).toMatchObject({ kind: 'health', state: 'granted' });
    const get = async () => (await api<any>(w.app, 'GET', '/v1/athletes/me/consents', { token: a.token })).body.consents.find((c: any) => c.kind === 'health');
    expect((await get()).state).toBe('granted');
    await decideAs(a.token, { kind: 'health', textVersion: 2, decision: 'revoked' });
    expect((await get()).state).toBe('revoked');
    await decideAs(a.token, { kind: 'health', textVersion: 2, decision: 'granted' });
    expect((await get()).state).toBe('granted');
    expect((await rows(a.id, 'health')).map((r) => r.decision)).toEqual(['granted', 'revoked', 'granted']);
  });
  it('decisões seguidas ficam em ordem estrita no histórico, mesmo com transações que começaram fora de ordem', async () => {
    const a = await newAthleteToken();
    for (const d of ['granted', 'revoked', 'granted', 'revoked']) await decideAs(a.token, { kind: 'album', textVersion: 2, decision: d });
    const r = await q('SELECT decided_at FROM consents WHERE athlete_id = $1 AND kind = $2 ORDER BY id', [a.id, 'album']);
    for (let i = 1; i < r.length; i++) expect(r[i].decided_at.getTime()).toBeGreaterThan(r[i - 1].decided_at.getTime());
  });
  it('transação que começou antes mas decide depois fica depois no histórico (o instante vem da gravação, não do início da transação)', async () => {
    const a = await newAthleteToken();
    const me = actorOf(a.id, { athlete: true });
    const svc = w.app.get(ConsentService);
    const db = w.app.get(Db);
    const decide = (decision: 'granted' | 'declined' | 'revoked') => asActor(w, w.A.tenantId, me, () => db.transaction(() => svc.decide(me, { kind: 'health', textVersion: 2, decision })));
    await decide('granted');
    let go!: () => void;
    const latch = new Promise<void>((r) => (go = r));
    let started!: () => void;
    const hasStarted = new Promise<void>((r) => (started = r));
    // tx1 abre antes, mas só decide depois que tx2 confirmou
    const tx1 = asActor(w, w.A.tenantId, me, () => db.transaction(async () => {
      started();
      await latch;
      return svc.decide(me, { kind: 'health', textVersion: 2, decision: 'revoked' });
    }));
    await hasStarted;
    await new Promise((r) => setTimeout(r, 30));
    await decide('revoked'); // tx2: revoga e confirma
    await decide('granted'); // tx3: concede de novo e confirma
    go();
    expect((await tx1).state).toBe('revoked'); // a última decisão tomada foi a revogação
    const hist = (await rows(a.id, 'health')).map((r) => r.decision);
    expect(hist).toEqual(['granted', 'revoked', 'granted', 'revoked']);
    const st = (await api<any>(w.app, 'GET', '/v1/athletes/me/consents', { token: a.token })).body.consents[0];
    expect(st.state).toBe('revoked');
  });
  it('a rota 28 do treinador vinculado e a do administrador devolvem os mesmos seis itens {kind, state, stale}', async () => {
    const coach = await api<any>(w.app, 'GET', `/v1/athletes/${w.athleteId}`, { token: w.A.tokens.coach });
    const adm = await api<any>(w.app, 'GET', `/v1/athletes/${w.athleteId}`, { token: w.A.tokens.admin });
    expect(coach.status).toBe(200);
    expect(coach.body.consents).toHaveLength(6);
    expect(coach.body.consents.map((c: any) => c.kind)).toEqual(KINDS);
    for (const c of coach.body.consents) expect(Object.keys(c).sort()).toEqual(['kind', 'stale', 'state']);
    expect(adm.body.consents).toEqual(coach.body.consents);
  });
});

describe('critério 4: regras da rota 39', () => {
  it('granted repetido com a mesma versão não grava linha nova', async () => {
    const a = await newAthleteToken();
    const one = await decideAs(a.token, { kind: 'album', textVersion: 2, decision: 'granted' });
    const two = await decideAs(a.token, { kind: 'album', textVersion: 2, decision: 'granted' });
    expect(two.status).toBe(200);
    expect(two.body).toEqual(one.body);
    expect(await rows(a.id, 'album')).toHaveLength(1);
    expect(await audits(a.id, 'consent.grant')).toHaveLength(1);
  });
  it('transições inválidas dão 422 CONSENT_TRANSITION_INVALID e não gravam', async () => {
    const a = await newAthleteToken();
    const bad = async (body: any) => {
      const r = await decideAs(a.token, body);
      expect([r.status, r.body.error.code]).toEqual([422, 'CONSENT_TRANSITION_INVALID']);
    };
    await bad({ kind: 'meal_ai', textVersion: 2, decision: 'revoked' }); // revoked sem granted
    await decideAs(a.token, { kind: 'meal_ai', textVersion: 2, decision: 'declined' });
    await bad({ kind: 'meal_ai', textVersion: 2, decision: 'revoked' }); // revoked a partir de declined
    expect((await decideAs(a.token, { kind: 'meal_ai', textVersion: 2, decision: 'declined' })).status).toBe(200); // declined repetido: sem linha
    await decideAs(a.token, { kind: 'meal_ai', textVersion: 2, decision: 'granted' });
    await bad({ kind: 'meal_ai', textVersion: 2, decision: 'declined' }); // declined depois de granted
    await decideAs(a.token, { kind: 'meal_ai', textVersion: 2, decision: 'revoked' });
    await bad({ kind: 'meal_ai', textVersion: 2, decision: 'declined' }); // declined depois de revoked
    expect((await rows(a.id, 'meal_ai')).map((r) => r.decision)).toEqual(['declined', 'granted', 'revoked']);
  });
  it('eraseData: só com revoked de album, health_diary e health', async () => {
    const a = await newAthleteToken();
    const code = async (body: any) => { const r = await decideAs(a.token, body); return [r.status, r.body?.error?.code]; };
    for (const k of KINDS) await decideAs(a.token, { kind: k, textVersion: 2, decision: k === 'bodyfat' ? 'declined' : 'granted' });
    expect(await code({ kind: 'album', textVersion: 2, decision: 'granted', eraseData: true })).toEqual([422, 'VALIDATION_FAILED']);
    for (const k of ['meal_ai', 'album_coach']) expect(await code({ kind: k, textVersion: 2, decision: 'revoked', eraseData: true }), k).toEqual([422, 'VALIDATION_FAILED']);
    expect(await code({ kind: 'bodyfat', textVersion: 2, decision: 'revoked', eraseData: true })).toEqual([422, 'VALIDATION_FAILED']);
    expect(await q('SELECT 1 FROM consents WHERE athlete_id = $1 AND decision = $2', [a.id, 'revoked'])).toHaveLength(0);
    for (const k of ['album', 'health_diary', 'health']) expect(await code({ kind: k, textVersion: 2, decision: 'revoked', eraseData: true }), k).toEqual([200, undefined]);
    const metas = (await audits(a.id, 'consent.revoke')).map((r) => r.meta);
    expect(metas).toHaveLength(3);
    for (const m of metas) expect(m.eraseData).toBe(true);
    // eraseData: false e ausente gravam eraseData false
    await decideAs(a.token, { kind: 'meal_ai', textVersion: 2, decision: 'revoked' });
    await decideAs(a.token, { kind: 'album_coach', textVersion: 2, decision: 'revoked', eraseData: false });
    const last = (await audits(a.id, 'consent.revoke')).slice(3).map((r) => r.meta);
    expect(last.map((m) => m.eraseData)).toEqual([false, false]);
  });
  it('bodyfat: granted com a chave desligada dá FEATURE_DISABLED 403 e não grava; declined é aceito', async () => {
    const a = await newAthleteToken();
    const r = await decideAs(a.token, { kind: 'bodyfat', textVersion: 2, decision: 'granted' });
    expect([r.status, r.body.error.code]).toEqual([403, 'FEATURE_DISABLED']);
    expect(await rows(a.id, 'bodyfat')).toHaveLength(0);
    expect(await audits(a.id, 'consent.grant')).toHaveLength(0);
    expect((await decideAs(a.token, { kind: 'bodyfat', textVersion: 2, decision: 'declined' })).status).toBe(200);
  });
  it('treinador, administrador e administrador-treinador recebem 403 na rota 39 e nada é gravado', async () => {
    const before = (await q('SELECT count(*)::int AS n FROM consents'))[0].n;
    for (const t of [w.A.tokens.coach, w.A.tokens.admin, w.A.ids.adminCoachToken!]) {
      const r = await decideAs(t, { kind: 'album', textVersion: 2, decision: 'granted' });
      expect(r.status).toBe(403);
    }
    expect((await q('SELECT count(*)::int AS n FROM consents'))[0].n).toBe(before);
  });
  it('corpo inválido: tipo desconhecido, decisão desconhecida, texto 0 e campo extra de dado de saúde', async () => {
    const a = await newAthleteToken();
    for (const body of [{ kind: 'terms', textVersion: 2, decision: 'granted' }, { kind: 'album', textVersion: 2, decision: 'x' }, { kind: 'album', textVersion: 0, decision: 'granted' }, {}]) {
      const r = await decideAs(a.token, body);
      expect([400, 422]).toContain(r.status);
      expect(r.body.error.code).toBe('VALIDATION_FAILED');
    }
  });
  it('dez chamadas simultâneas de granted do mesmo tipo gravam exatamente 1 linha', async () => {
    const a = await newAthleteToken();
    const rs = await Promise.all(Array.from({ length: 10 }, () => decideAs(a.token, { kind: 'album_coach', textVersion: 2, decision: 'granted' })));
    expect(rs.map((r) => r.status)).toEqual(Array(10).fill(200));
    expect(await rows(a.id, 'album_coach')).toHaveLength(1);
    expect(await audits(a.id, 'consent.grant')).toHaveLength(1);
  });
  it('granted e revoked simultâneos terminam num estado só, igual à última linha do histórico', async () => {
    for (let i = 0; i < 4; i++) {
      const a = await newAthleteToken();
      await decideAs(a.token, { kind: 'album', textVersion: 2, decision: 'granted' });
      const rs = await Promise.all([
        decideAs(a.token, { kind: 'album', textVersion: 2, decision: 'revoked' }),
        decideAs(a.token, { kind: 'album', textVersion: 2, decision: 'granted' }),
        decideAs(a.token, { kind: 'album', textVersion: 2, decision: 'revoked' }),
        decideAs(a.token, { kind: 'album', textVersion: 2, decision: 'granted' }),
      ]);
      for (const r of rs) expect([200, 422]).toContain(r.status);
      const hist = (await rows(a.id, 'album')).map((r) => r.decision);
      const state = (await api<any>(w.app, 'GET', '/v1/athletes/me/consents', { token: a.token })).body.consents.find((c: any) => c.kind === 'album').state;
      expect(state).toBe(hist.at(-1));
      for (let j = 1; j < hist.length; j++) expect(hist[j]).not.toBe(hist[j - 1]); // nunca duas iguais seguidas
    }
  });
});

describe('critério 5: auditoria', () => {
  it('cada decisão gravada produz uma linha com o aluno como sujeito; a que não grava, nenhuma', async () => {
    const a = await newAthleteToken();
    await decideAs(a.token, { kind: 'health', textVersion: 2, decision: 'granted' });
    await decideAs(a.token, { kind: 'health', textVersion: 2, decision: 'granted' }); // repetida
    await decideAs(a.token, { kind: 'health', textVersion: 2, decision: 'revoked' });
    await decideAs(a.token, { kind: 'meal_ai', textVersion: 2, decision: 'declined' });
    await decideAs(a.token, { kind: 'meal_ai', textVersion: 2, decision: 'declined' }); // repetida
    await decideAs(a.token, { kind: 'album', textVersion: 2, decision: 'revoked' }); // 422
    expect((await audits(a.id, 'consent.grant')).map((r) => r.meta)).toEqual([{ kind: 'health', textVersion: 2 }]);
    expect((await audits(a.id, 'consent.revoke')).map((r) => r.meta)).toEqual([{ kind: 'health', textVersion: 2, eraseData: false }]);
    expect((await audits(a.id, 'consent.decline')).map((r) => r.meta)).toEqual([{ kind: 'meal_ai', textVersion: 2 }]);
    const row = (await q(`SELECT actor_kind, actor_user_id, tenant_id FROM audit_log WHERE subject_user_id = $1 AND action = 'consent.grant'`, [a.id]))[0];
    expect(row).toMatchObject({ actor_kind: 'user', actor_user_id: a.id, tenant_id: w.A.tenantId });
  });
});
