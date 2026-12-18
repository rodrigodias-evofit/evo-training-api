/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-028, critério 3: quem baixa o CSV da auditoria (rota 26), a janela de datas, os filtros e a linha `audit.export`.
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AUDIT_EXPORT_LIMITS } from '../../src/modules/audit/app/audit-export.service.js';
import { AuditExportRepository } from '../../src/modules/audit/infra/audit-export.repository.js';
import { LOG_STREAM } from '../../src/platform/logging/index.js';
import { api, baseUrl, createTestApp, uniqueIp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';
import { newMailDir } from '../support/team-flows.js';

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
let B: TeamSeed;
const logs: string[] = [];
const capture = { write: (chunk: string) => void logs.push(...String(chunk).split('\n').filter((l) => l.trim() !== '')) };

beforeAll(async () => {
  td = await createTestDatabase('auditexp');
  admin = await connect(td.adminUrl);
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
  // Este arquivo baixa mais de 10 CSVs com o mesmo administrador: o limite por hora tem teste próprio (audit-export-limits.spec.ts).
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl, mailDir: newMailDir(), logLevel: 'info', overrides: [[LOG_STREAM, capture], [AUDIT_EXPORT_LIMITS, { perAdminPerHour: 1000 }]] });
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});
afterEach(() => {
  vi.restoreAllMocks();
});

const get = (token: string | undefined, qs: string) => api<any>(app, 'GET', `/v1/audit/export.csv${qs}`, { token });
/** Linhas de dados (sem o BOM e sem o cabeçalho), já separadas em células. */
const rowsOf = (text: string) => text.replace(/^\uFEFF/, '').split('\r\n').slice(1, -1).map((l) => l.split(';'));
async function put(t: TeamSeed, at: string, o: { action?: string; actor?: string | null; subject?: string | null; req?: string } = {}): Promise<string> {
  const r = await admin.query(
    `INSERT INTO audit_log (tenant_id, occurred_at, actor_kind, actor_user_id, action, subject_user_id, request_id, meta)
     VALUES ($1, $2, 'user', $3, $4, $5, $6, '{"fields":[]}') RETURNING id`,
    [t.tenantId, at, o.actor === undefined ? t.adminId : o.actor, o.action ?? 'team.update', o.subject ?? null, o.req ?? `req-${randomUUID()}`],
  );
  return r.rows[0].id;
}

describe('papéis (critério 3)', () => {
  it('sem token 401; treinador e aluno 403; administrador 200 com os cabeçalhos do contrato', async () => {
    expect((await get(undefined, '?from=2032-01-01&to=2032-01-31')).status).toBe(401);
    for (const tok of [A.tokens.coach, A.tokens.athlete]) {
      const r = await get(tok, '?from=2032-01-01&to=2032-01-31');
      expect([r.status, r.body?.error?.code]).toEqual([403, 'FORBIDDEN']);
    }
    const ok = await get(A.tokens.admin, '?from=2032-01-01&to=2032-01-31');
    expect(ok.status, ok.text).toBe(200);
    expect(ok.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(ok.headers.get('content-disposition')).toBe('attachment; filename="auditoria-2032-01-01-2032-01-31.csv"');
    expect(ok.headers.get('cache-control')).toBe('private, no-store');
  });

  it('treinador recusado não grava audit.export', async () => {
    const n = async () => (await admin.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'audit.export'`)).rows[0].n as number;
    const before = await n();
    expect((await get(A.tokens.coach, '?from=2032-01-01&to=2032-01-31')).status).toBe(403);
    expect(await n()).toBe(before);
  });
});

describe('equipes separadas (critério 3)', () => {
  it('logado na B, o arquivo tem só linhas da B (0 da A), e vice-versa', async () => {
    const a = await put(A, '2032-02-10T15:00:00Z', { req: 'req-da-equipe-a' });
    const b = await put(B, '2032-02-10T15:00:01Z', { req: 'req-da-equipe-b' });
    const rb = await get(B.tokens.admin, '?from=2032-02-10&to=2032-02-10');
    expect(rb.status).toBe(200);
    expect(rb.text).not.toContain('req-da-equipe-a');
    expect(rb.text).not.toContain(A.adminId);
    expect(rowsOf(rb.text).map((c) => c[7])).toEqual(['req-da-equipe-b']);
    const ra = await get(A.tokens.admin, '?from=2032-02-10&to=2032-02-10');
    expect(rowsOf(ra.text).map((c) => c[7])).toEqual(['req-da-equipe-a']);
    expect(a).not.toBe(b);
  });

  it('linha sem equipe (operador) nunca sai', async () => {
    await admin.query(`INSERT INTO audit_log (tenant_id, occurred_at, actor_kind, action, request_id, meta) VALUES (NULL, '2032-02-11T15:00:00Z', 'operator', 'flag.change', 'req-sem-equipe', '{"key":"real_photo_ai","enabled":true}')`);
    const r = await get(A.tokens.admin, '?from=2032-02-11&to=2032-02-11');
    expect(r.text).not.toContain('req-sem-equipe');
  });
});

describe('janela (L-89 e L-130: formato 400, regra 422)', () => {
  it('367 dias e to antes de from: 422; 366 dias: 200', async () => {
    for (const qs of ['?from=2032-01-01&to=2033-01-02', '?from=2032-03-02&to=2032-03-01']) {
      const r = await get(A.tokens.admin, qs);
      expect([qs, r.status, r.body?.error?.code]).toEqual([qs, 422, 'VALIDATION_FAILED']);
    }
    // 2032 é bissexto: de 01/01/2032 a 31/12/2032 são 366 dias
    expect((await get(A.tokens.admin, '?from=2032-01-01&to=2032-12-31')).status).toBe(200);
    expect((await get(A.tokens.admin, '?from=2031-01-01&to=2032-01-01')).status).toBe(200); // 366 dias
    expect((await get(A.tokens.admin, '?from=2031-01-01&to=2032-01-02')).status).toBe(422); // 367 dias
  });

  it('from ou to ausente, data malformada ou inexistente, id ou ação fora do formato: 400', async () => {
    for (const qs of ['', '?from=2032-01-01', '?to=2032-01-01', '?from=01/01/2032&to=2032-01-31', '?from=2032-02-30&to=2032-03-01',
      '?from=2032-01-01&to=2032-01-31&actorId=x', '?from=2032-01-01&to=2032-01-31&subjectId=x', '?from=2032-01-01&to=2032-01-31&action=nao.existe']) {
      const r = await get(A.tokens.admin, qs);
      expect([qs, r.status, r.body?.error?.code]).toEqual([qs, 400, 'VALIDATION_FAILED']);
    }
  });

  it('erro de janela não grava audit.export e não começa o arquivo', async () => {
    const n = async () => (await admin.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'audit.export'`)).rows[0].n as number;
    const before = await n();
    const r = await get(A.tokens.admin, '?from=2032-03-02&to=2032-03-01');
    expect(r.status).toBe(422);
    expect(r.headers.get('content-type')).toContain('application/json');
    expect(await n()).toBe(before);
  });

  it('from igual a to devolve o dia inteiro no fuso da equipe (00:00 a 23:59:59.999 local)', async () => {
    // America/Sao_Paulo é UTC-3: o dia 15/04/2032 local vai de 03:00Z do dia 15 a 03:00Z do dia 16
    const inside = [await put(A, '2032-04-15T03:00:00.000Z', { req: 'req-inicio' }), await put(A, '2032-04-16T02:59:59.999Z', { req: 'req-fim' })];
    await put(A, '2032-04-15T02:59:59.999Z', { req: 'req-antes' });
    await put(A, '2032-04-16T03:00:00.000Z', { req: 'req-depois' });
    const r = await get(A.tokens.admin, '?from=2032-04-15&to=2032-04-15');
    const rows = rowsOf(r.text);
    expect(rows.map((c) => c[7])).toEqual(['req-inicio', 'req-fim']);
    expect(rows.map((c) => c[0])).toEqual(['2032-04-15 00:00:00', '2032-04-15 23:59:59']);
    expect(inside).toHaveLength(2);
  });
});

describe('filtros (critério 3)', () => {
  it('subjectId, actorId e action, sozinhos e juntos', async () => {
    const day = '2032-05-20';
    await put(A, `${day}T15:00:00Z`, { action: 'user.disable', actor: A.adminId, subject: A.coachId, req: 'req-f1' });
    await put(A, `${day}T15:00:01Z`, { action: 'team.update', actor: A.adminId, subject: null, req: 'req-f2' });
    await put(A, `${day}T15:00:02Z`, { action: 'access.health_read', actor: A.coachId, subject: A.athleteId, req: 'req-f3' });
    const reqs = async (extra: string) => rowsOf((await get(A.tokens.admin, `?from=${day}&to=${day}${extra}`)).text).map((c) => c[7]);
    expect(await reqs('')).toEqual(['req-f1', 'req-f2', 'req-f3']);
    expect(await reqs(`&subjectId=${A.athleteId}`)).toEqual(['req-f3']);
    expect(await reqs(`&actorId=${A.adminId}`)).toEqual(['req-f1', 'req-f2']);
    expect(await reqs('&action=team.update')).toEqual(['req-f2']);
    expect(await reqs(`&actorId=${A.adminId}&subjectId=${A.coachId}`)).toEqual(['req-f1']);
    expect(await reqs(`&subjectId=${randomUUID()}`)).toEqual([]);
  });
});

describe('a exportação grava audit.export (critério 3)', () => {
  it('uma linha por download, com o administrador como ator e só os filtros no meta', async () => {
    const t0 = (await admin.query('SELECT clock_timestamp() AS t')).rows[0].t as Date;
    const r = await get(A.tokens.admin, `?from=2032-06-01&to=2032-06-30&subjectId=${A.athleteId}&action=access.health_read`);
    expect(r.status).toBe(200);
    const rows = (await admin.query(
      `SELECT tenant_id, actor_user_id, actor_roles, object_type, object_id, subject_user_id, meta FROM audit_log WHERE action = 'audit.export' AND occurred_at >= $1`,
      [t0],
    )).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ tenant_id: A.tenantId, actor_user_id: A.adminId, actor_roles: 'admin', object_type: null, object_id: null, subject_user_id: null });
    expect(rows[0].meta).toEqual({ from: '2032-06-01', to: '2032-06-30', subjectId: A.athleteId, action: 'access.health_read' });
  });
});

describe('erro depois do início do arquivo', () => {
  it('corta o fluxo e registra audit.export.failed só com o requestId', async () => {
    await admin.query(
      `INSERT INTO audit_log (tenant_id, occurred_at, actor_kind, actor_user_id, action, request_id, meta)
       SELECT $1, '2032-07-01T15:00:00Z'::timestamptz + g * interval '1 millisecond', 'user', $2, 'team.update', 'req-corte-' || g, '{"fields":[]}'
         FROM generate_series(0, 1000) AS g`,
      [A.tenantId, A.adminId],
    );
    const repo = app.get(AuditExportRepository);
    const real = repo.batch.bind(repo);
    let calls = 0;
    vi.spyOn(repo, 'batch').mockImplementation(async (f, after) => {
      calls += 1;
      if (calls === 2) throw new Error('falha-sentinela-banco SELECT segredo');
      return real(f, after);
    });
    logs.length = 0;
    const res = await fetch(`${baseUrl(app)}/v1/audit/export.csv?from=2032-07-01&to=2032-07-01`, {
      headers: { authorization: `Bearer ${A.tokens.admin}`, 'x-forwarded-for': uniqueIp() },
    });
    expect(res.status).toBe(200); // o cabeçalho já tinha saído
    let text = '';
    let cut = false;
    try {
      text = await res.text();
    } catch {
      cut = true;
    }
    expect(cut || !text.includes('req-corte-1000')).toBe(true);
    expect(cut, 'o corpo terminou como se estivesse completo').toBe(true);
    const failed = logs.filter((l) => l.includes('audit.export.failed'));
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatch(/requestId=[0-9a-f-]{36}/);
    expect(logs.join('\n')).not.toContain('falha-sentinela-banco');
    expect(logs.join('\n')).not.toContain('req-corte-');
  });
});
