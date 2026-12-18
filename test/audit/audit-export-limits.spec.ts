/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Auditoria final (abuso): rota 26 com um arquivo por equipe de cada vez (trava consultiva, 409 AUDIT_EXPORT_BUSY)
// e até 10 arquivos por administrador por hora (429 RATE_LIMITED). O pedido recusado não grava audit.export.
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuditExportService, DEFAULT_AUDIT_EXPORT_LIMITS } from '../../src/modules/audit/app/audit-export.service.js';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';
import { createAdminWithSession } from '../support/users.js';
import { newMailDir } from '../support/team-flows.js';

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
let B: TeamSeed;

beforeAll(async () => {
  td = await createTestDatabase('auditexplim');
  admin = await connect(td.adminUrl);
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl, mailDir: newMailDir() });
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});
afterEach(() => {
  vi.restoreAllMocks();
});

const get = (token: string, qs = '?from=2032-01-01&to=2032-01-31') => api<any>(app, 'GET', `/v1/audit/export.csv${qs}`, { token });
const exportsOf = async (userId: string): Promise<number> =>
  (await admin.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'audit.export' AND actor_user_id = $1`, [userId])).rows[0].n;

/** Segura o primeiro lote do arquivo até `release()`: a exportação fica em andamento, com a trava da equipe. */
function holdFirstChunk() {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let entered!: () => void;
  const started = new Promise<void>((r) => (entered = r));
  const real = AuditExportService.prototype.chunks;
  let first = true;
  vi.spyOn(AuditExportService.prototype, 'chunks').mockImplementation(async function* (this: AuditExportService, plan) {
    if (first) {
      first = false;
      entered();
      await gate;
    }
    yield* real.call(this, plan);
  });
  return { started, release };
}

describe('um arquivo por equipe de cada vez', () => {
  it('o segundo pedido simultâneo da mesma equipe recebe 409 AUDIT_EXPORT_BUSY; outra equipe não espera; depois do primeiro, volta a funcionar', async () => {
    const before = await exportsOf(A.adminId);
    const h = holdFirstChunk();
    const first = get(A.tokens.admin);
    await h.started; // o primeiro já passou do prepare e segura a trava
    const second = await get(A.tokens.admin);
    expect([second.status, second.body?.error?.code]).toEqual([409, 'AUDIT_EXPORT_BUSY']);
    // outro administrador da mesma equipe também espera: a trava é da equipe
    const other = await createAdminWithSession(admin, A, 'adm-csv@exemplo.test');
    expect((await get(other.token)).status).toBe(409);
    // a equipe B não divide a trava da A
    expect((await get(B.tokens.admin)).status).toBe(200);
    h.release();
    expect((await first).status).toBe(200);
    expect(await exportsOf(A.adminId)).toBe(before + 1); // o pedido recusado não gravou audit.export
    const third = await get(A.tokens.admin);
    expect(third.status, third.text).toBe(200);
  });

  it('um arquivo que falha no meio (conexão cortada) solta a trava', async () => {
    vi.spyOn(AuditExportService.prototype, 'chunks').mockImplementation(async function* () {
      yield* [];
      throw new Error('falha de leitura');
    });
    await get(A.tokens.admin).catch(() => undefined); // a conexão é cortada no meio
    vi.restoreAllMocks();
    expect((await get(A.tokens.admin)).status).toBe(200);
  });
});

describe('limite por administrador por hora', () => {
  it('o padrão é 10; o 11º arquivo na hora recebe 429 RATE_LIMITED com Retry-After e não grava audit.export; outro administrador segue livre', async () => {
    expect(DEFAULT_AUDIT_EXPORT_LIMITS.perAdminPerHour).toBe(10);
    const adm = await createAdminWithSession(admin, B, 'adm-hora@exemplo.test');
    for (let i = 0; i < 10; i++) expect((await get(adm.token)).status, `pedido ${i + 1}`).toBe(200);
    const over = await get(adm.token);
    expect([over.status, over.body?.error?.code]).toEqual([429, 'RATE_LIMITED']);
    const retry = Number(over.headers.get('retry-after'));
    expect(retry).toBeGreaterThan(3000);
    expect(retry).toBeLessThanOrEqual(3600);
    expect(await exportsOf(adm.id)).toBe(10);
    // a recusa por limite solta a trava da equipe: o outro administrador da B baixa na hora
    expect((await get(B.tokens.admin)).status).toBe(200);
  });

  it('o arquivo que saiu há mais de uma hora não conta', async () => {
    const adm = await createAdminWithSession(admin, A, 'adm-antigo@exemplo.test');
    await admin.query(
      `INSERT INTO audit_log (tenant_id, occurred_at, actor_kind, actor_user_id, actor_roles, action, meta)
       SELECT $1, now() - interval '61 minutes', 'user', $2, 'admin', 'audit.export', '{"from":"2032-01-01","to":"2032-01-31"}' FROM generate_series(1, 10)`,
      [A.tenantId, adm.id],
    );
    expect((await get(adm.token)).status).toBe(200);
  });
});
