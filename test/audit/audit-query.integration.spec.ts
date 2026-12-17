/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-007, rota 25: consulta da auditoria pelo administrador.
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, createTestApp } from '../support/app.js';
import { AuditQueryService } from '../../src/modules/audit/app/audit-query.service.js';
import { AuditRepository } from '../../src/modules/audit/infra/audit.repository.js';
import { makeDb } from '../support/tenant-db.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';
import { newMailDir } from '../support/team-flows.js';

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
let B: TeamSeed;
const DAY = 86_400_000;

beforeAll(async () => {
  td = await createTestDatabase('auditq');
  admin = await connect(td.adminUrl);
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl, mailDir: newMailDir() });
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

const get = (token: string | undefined, qs = '') => api<any>(app, 'GET', `/v1/team/audit${qs}`, { token });
const q = async (sql: string, p: unknown[] = []) => (await admin.query(sql, p)).rows;
const iso = (ms: number) => new Date(ms).toISOString();
async function put(t: TeamSeed, at: string, over: { action?: string; actor?: string | null; subject?: string | null; meta?: object } = {}): Promise<string> {
  const r = await admin.query(
    `INSERT INTO audit_log (tenant_id, occurred_at, actor_kind, actor_user_id, action, subject_user_id, meta) VALUES ($1, $2, 'user', $3, $4, $5, $6) RETURNING id`,
    [t.tenantId, at, over.actor === undefined ? t.adminId : over.actor, over.action ?? 'auth.logout', over.subject ?? null, JSON.stringify(over.meta ?? { sessionId: randomUUID() })],
  );
  return r.rows[0].id;
}

describe('papéis e formato', () => {
  it('sem token 401; treinador e aluno 403; administrador 200 com a forma do contrato', async () => {
    expect((await get(undefined)).status).toBe(401);
    expect((await get(A.tokens.coach)).status).toBe(403);
    expect((await get(A.tokens.athlete)).status).toBe(403);
    const r = await get(A.tokens.admin);
    expect(r.status, r.text).toBe(200);
    expect(Object.keys(r.body).sort()).toEqual(['items', 'nextCursor']);
    expect(Object.keys(r.body.items[0]).sort()).toEqual([
      'action', 'actorName', 'actorUserId', 'id', 'meta', 'objectId', 'objectType', 'occurredAt', 'subjectName', 'subjectUserId',
    ]);
  });

  it('ordem decrescente por data e id; a equipe B não vê nenhuma linha da A, e linha sem equipe não aparece', async () => {
    const mine = await put(A, iso(Date.now() + 3 * DAY), { action: 'team.update', meta: { fields: ['name'] } });
    await admin.query(`INSERT INTO audit_log (tenant_id, actor_kind, action, meta) VALUES (NULL, 'operator', 'flag.change', '{"key":"real_photo_ai","enabled":true}')`);
    const a = await get(A.tokens.admin, '?limit=100');
    expect(a.body.items[0].id).toBe(mine);
    const times = a.body.items.map((x: any) => x.occurredAt);
    expect([...times].sort().reverse()).toEqual(times);
    const bRows = new Set((await q('SELECT id FROM audit_log WHERE tenant_id = $1', [B.tenantId])).map((x) => x.id));
    const b = await get(B.tokens.admin, '?limit=100');
    expect(b.body.items.length).toBeGreaterThan(0);
    for (const it of b.body.items) expect(bRows.has(it.id)).toBe(true);
    expect([...a.body.items, ...b.body.items].some((x: any) => x.action === 'flag.change')).toBe(false);
  });

  it('a consulta não grava auditoria', async () => {
    const n = async () => (await q('SELECT count(*)::int AS n FROM audit_log'))[0].n as number;
    const before = await n();
    await get(A.tokens.admin);
    await get(A.tokens.admin, '?action=team.update');
    expect(await n()).toBe(before);
  });

  it('o meta sai como foi gravado', async () => {
    const meta = { fields: ['name', 'accentHex'] };
    const id = await put(A, iso(Date.now() + 4 * DAY), { action: 'team.update', meta });
    const r = await get(A.tokens.admin, '?limit=1');
    expect(r.body.items[0]).toMatchObject({ id, meta });
  });
});

describe('filtros e nomes', () => {
  it('ação, pessoa que agiu e pessoa afetada', async () => {
    const tag = iso(Date.now() + 5 * DAY);
    const x = await put(A, tag, { action: 'user.disable', actor: A.adminId, subject: A.coachId, meta: { to: 'disabled' } });
    const byAction = await get(A.tokens.admin, '?action=user.disable&limit=100');
    expect(byAction.body.items.every((i: any) => i.action === 'user.disable')).toBe(true);
    expect(byAction.body.items.map((i: any) => i.id)).toContain(x);
    const byActor = await get(A.tokens.admin, `?actorId=${A.adminId}&limit=100`);
    expect(byActor.body.items.every((i: any) => i.actorUserId === A.adminId)).toBe(true);
    const bySubject = await get(A.tokens.admin, `?subjectId=${A.coachId}&limit=100`);
    expect(bySubject.body.items.length).toBeGreaterThan(0);
    expect(bySubject.body.items.every((i: any) => i.subjectUserId === A.coachId)).toBe(true);
    const none = await get(A.tokens.admin, `?subjectId=${randomUUID()}`);
    expect(none.body).toEqual({ items: [], nextCursor: null });
  });

  it('actorName e subjectName vêm da mesma consulta; usuário apagado, removido ou sem ator devolvem nulo', async () => {
    const victim = randomUUID();
    await admin.query(`INSERT INTO users (id, tenant_id, email, name, password_hash, is_coach) VALUES ($1, $2, $3, 'Nome Que Some', 'x', true)`, [victim, A.tenantId, `${victim}@exemplo.test`]);
    const when = Date.now() + 6 * DAY;
    const ok = await put(A, iso(when), { action: 'user.disable', actor: A.adminId, subject: victim, meta: { to: 'disabled' } });
    const sys = await put(A, iso(when - 1), { action: 'auth.login_failed', actor: null, subject: victim, meta: { client: 'web', locked: false } });
    const row = async (id: string) => (await get(A.tokens.admin, '?limit=100')).body.items.find((i: any) => i.id === id);
    expect(await row(ok)).toMatchObject({ actorName: expect.any(String), subjectName: 'Nome Que Some' });
    expect((await row(sys)).actorName).toBeNull();
    await admin.query(`UPDATE users SET status = 'erased' WHERE id = $1`, [victim]);
    expect((await row(ok)).subjectName).toBeNull();
    expect((await row(ok)).subjectUserId).toBe(victim);
  });
});

describe('período (L-89: formato 400, regra 422)', () => {
  it('from e to separam as linhas; to é exclusivo', async () => {
    const base = Date.now() + 10 * DAY;
    const inside = await put(A, iso(base + 1000), { action: 'team.update', meta: { fields: [] } });
    const edge = await put(A, iso(base + 5000), { action: 'team.update', meta: { fields: [] } });
    const r = await get(A.tokens.admin, `?action=team.update&from=${encodeURIComponent(iso(base))}&to=${encodeURIComponent(iso(base + 5000))}`);
    const ids = r.body.items.map((i: any) => i.id);
    expect(ids).toContain(inside);
    expect(ids).not.toContain(edge);
  });

  it('formato errado dá 400 (ação, uuid, data, cursor, limite)', async () => {
    for (const qs of ['?action=nao.existe', '?actorId=x', '?subjectId=x', '?from=ontem', '?to=2026-01-01', '?cursor=lixo', '?limit=0', '?limit=101']) {
      const r = await get(A.tokens.admin, qs);
      expect([qs, r.status, r.body.error?.code]).toEqual([qs, 400, 'VALIDATION_FAILED']);
    }
  });

  it('regra quebrada dá 422: from depois de to e intervalo de 367 dias', async () => {
    const t = Date.now();
    const e = encodeURIComponent;
    for (const qs of [
      `?from=${e(iso(t))}&to=${e(iso(t - DAY))}`,
      `?from=${e(iso(t - 367 * DAY))}&to=${e(iso(t))}`,
    ]) {
      const r = await get(A.tokens.admin, qs);
      expect([r.status, r.body.error?.code]).toEqual([422, 'VALIDATION_FAILED']);
    }
    expect((await get(A.tokens.admin, `?from=${e(iso(t - 366 * DAY))}&to=${e(iso(t))}`)).status).toBe(200);
  });

  it('só from: vale até agora e passa de 366 dias dá 422; só to: olha os 366 dias antes dele, sem varrer tudo', async () => {
    const t = Date.now();
    const e = encodeURIComponent;
    expect((await get(A.tokens.admin, `?from=${e(iso(t - 400 * DAY))}`)).status).toBe(422);
    expect((await get(A.tokens.admin, `?from=${e(iso(t - 300 * DAY))}`)).status).toBe(200);
    const far = await put(A, iso(t - 500 * DAY), { action: 'team.update', meta: { fields: [] } });
    const near = await put(A, iso(t - 100 * DAY), { action: 'team.update', meta: { fields: [] } });
    const r = await get(A.tokens.admin, `?to=${e(iso(t))}&action=team.update&limit=100`);
    expect(r.status).toBe(200);
    const ids = r.body.items.map((i: any) => i.id);
    expect(ids).toContain(near);
    expect(ids).not.toContain(far);
  });
});

describe('paginação por data e id', () => {
  it('120 linhas, limit=50, 30 no mesmo milissegundo: três páginas sem repetir nem pular', async () => {
    const top = Date.now() + 30 * DAY;
    const ids: string[] = [];
    for (let i = 0; i < 40; i += 1) ids.push(await put(A, iso(top - i * 1000), { action: 'auth.password_reset', meta: { phase: 'requested' } }));
    const tie = iso(top - 100_000);
    for (let i = 0; i < 30; i += 1) ids.push(await put(A, tie, { action: 'auth.password_reset', meta: { phase: 'requested' } }));
    for (let i = 0; i < 50; i += 1) ids.push(await put(A, iso(top - 200_000 - i * 1000), { action: 'auth.password_reset', meta: { phase: 'requested' } }));
    const expected = (await q(`SELECT id FROM audit_log WHERE tenant_id = $1 AND action = 'auth.password_reset' AND occurred_at > now() + interval '29 days' ORDER BY occurred_at DESC, id DESC`, [A.tenantId])).map((x) => x.id);
    expect(expected).toHaveLength(120);
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const r: any = await get(A.tokens.admin, `?action=auth.password_reset&limit=50${cursor ? `&cursor=${cursor}` : ''}`);
      expect(r.status, r.text).toBe(200);
      seen.push(...r.body.items.map((i: any) => i.id));
      cursor = r.body.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(seen).toEqual(expected);
    expect(new Set(seen).size).toBe(120);
  });

  it('o cursor guarda só data e id (nenhum nome)', async () => {
    const r = await get(A.tokens.admin, '?limit=1');
    const open = JSON.parse(Buffer.from(r.body.nextCursor, 'base64url').toString('utf8'));
    expect(Object.keys(open).sort()).toEqual(['at', 'id']);
  });
});

describe('filtro de equipe da própria consulta (segunda barreira, além da RLS)', () => {
  it('como evo_migrator (sem RLS), com a equipe A no contexto, nenhuma linha da B aparece', async () => {
    await put(B, iso(Date.now() + 90 * DAY), { action: 'team.update', meta: { fields: [] } }); // a mais nova de todas, da equipe B
    const ctx = makeDb(td.adminUrl, 2);
    try {
      const svc = new AuditQueryService(ctx.db, new AuditRepository(ctx.db));
      const r = await ctx.db.asTenant(A.tenantId, () => svc.list({ limit: 100 }));
      const bIds = new Set((await q('SELECT id FROM audit_log WHERE tenant_id = $1', [B.tenantId])).map((x) => x.id));
      expect(bIds.size).toBeGreaterThan(0);
      expect(r.items.length).toBeGreaterThan(0);
      for (const it of r.items) expect(bIds.has(it.id)).toBe(false);
      expect(r.items.some((i) => i.action === 'flag.change')).toBe(false); // sem equipe também fica de fora
    } finally {
      await ctx.prisma.onModuleDestroy();
    }
  });
});
