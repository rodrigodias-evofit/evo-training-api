// HIST-ET-027, critérios 6, 9, 10 e 12: pedido de apagamento (senha, sessão fechada na hora, tudo numa transação), saúde primeiro,
// repetição e recuperação pela limpeza (L-71), exportação no meio do apagamento e a rota 8.
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EraseOrchestrator } from '../../src/modules/privacy/app/erase-orchestrator.js';
import { PrivacySweep } from '../../src/modules/privacy/app/sweep.service.js';
import { PersonalDataRegistry } from '../../src/platform/privacy/index.js';
import { BossService } from '../../src/platform/queue/index.js';
import { OBJECT_STORE, type ObjectStore } from '../../src/platform/storage/index.js';
import { storedFiles } from '../body/album/support.js';
import { api } from '../support/app.js';
import {
  asTenant, buildPrivacyWorld, freePasswords, fullSubject, patchMe, person, requestDeletion, requestExport, session, TEST_PASSWORD, type PrivacyWorld,
} from './support.js';

let w: PrivacyWorld;
/** Participante falso, por último: lança na fase `rest` quando `failRest` está ligado. */
let failRest = false;

const userRow = async (id: string) => (await w.admin.query('SELECT status, email, name, birth_date::text AS birth_date FROM users WHERE id = $1', [id])).rows[0];
const openSessions = async (id: string): Promise<number> => Number((await w.admin.query('SELECT count(*) AS n FROM sessions WHERE user_id = $1 AND revoked_at IS NULL', [id])).rows[0].n);
const eraseJobs = async (deletionId: string): Promise<number> =>
  Number((await w.admin.query(`SELECT count(*) AS n FROM pgboss.job WHERE name = 'privacy.erase' AND data ->> 'objectId' = $1`, [deletionId])).rows[0].n);
const deletionOf = async (userId: string) => (await w.admin.query('SELECT * FROM deletion_requests WHERE user_id = $1 ORDER BY created_at DESC', [userId])).rows[0];

beforeAll(async () => {
  w = await buildPrivacyWorld('priveflow');
  w.app.get(PersonalDataRegistry).register({
    module: 'falha-de-teste', tables: [], keeps: [], order: 998,
    async *export() { /* nada */ },
    erase: async (_id, phase) => { if (phase === 'rest' && failRest) throw new Error('falha forçada no teste'); },
  });
}, 120_000);
afterAll(async () => { await w?.close(); });
beforeEach(async () => { await freePasswords(w); failRest = false; });
afterEach(() => { vi.restoreAllMocks(); });

describe('pedido de apagamento (critério 6)', () => {
  it('senha errada: 422 e nada muda; a 5ª errada e as seguintes: 429, mesmo com a senha certa', async () => {
    const p = await person(w);
    for (let i = 1; i <= 4; i += 1) {
      const r = await requestDeletion(w, p.token, `errada-${i}`);
      expect([r.status, r.body.error.code]).toEqual([422, 'PASSWORD_INVALID']);
    }
    expect(await userRow(p.id)).toMatchObject({ status: 'active' });
    expect(await openSessions(p.id)).toBe(1);
    expect((await requestDeletion(w, p.token, 'errada-5')).status).toBe(429);
    expect((await requestDeletion(w, p.token, TEST_PASSWORD)).status).toBe(429);
    expect(await deletionOf(p.id)).toBeUndefined();
    expect(await userRow(p.id)).toMatchObject({ status: 'active' });
  });

  it('treinador e administrador: 403; sem autenticação: 401; pedido aberto: 409', async () => {
    expect((await requestDeletion(w, w.A.tokens.coach)).status).toBe(403);
    expect((await requestDeletion(w, w.A.tokens.admin)).status).toBe(403);
    expect((await api(w.app, 'POST', '/v1/me/deletion', { body: { password: TEST_PASSWORD }, headers: { 'idempotency-key': randomUUID() } })).status).toBe(401);
    const p = await person(w);
    await w.admin.query(`INSERT INTO deletion_requests (tenant_id, user_id, status) VALUES ($1, $2, 'queued')`, [p.t.tenantId, p.id]);
    expect((await requestDeletion(w, p.token)).status).toBe(409);
    expect(await userRow(p.id)).toMatchObject({ status: 'active' });
  });

  it('senha certa: na mesma transação o usuário fica erasing, todas as sessões caem, o trabalho entra na fila e a auditoria só tem ids', async () => {
    const p = await person(w);
    const other = await session(w, p.t, p.id);
    const r = await requestDeletion(w, p.token);
    expect(r.status).toBe(202);
    const deletionId = r.body.deletionId as string;
    expect(await userRow(p.id)).toMatchObject({ status: 'erasing' });
    expect(await openSessions(p.id)).toBe(0);
    expect((await api(w.app, 'GET', '/v1/me', { token: p.token })).status).toBe(401);
    expect((await api(w.app, 'GET', '/v1/me', { token: other.token })).status).toBe(401);
    expect(await eraseJobs(deletionId)).toBe(1);
    const a = (await w.admin.query(`SELECT object_type, object_id, subject_user_id, actor_user_id, meta FROM audit_log WHERE action = 'account.erase' AND object_id = $1`, [deletionId])).rows;
    expect(a).toEqual([{ object_type: 'deletion_request', object_id: deletionId, subject_user_id: p.id, actor_user_id: p.id, meta: {} }]);
    expect((await deletionOf(p.id)).status).toBe('queued');
  });

  it('com ROLLBACK forçado depois do INSERT (fila falha), nada permanece: usuário active, sessões abertas, nenhum pedido nem trabalho', async () => {
    const p = await person(w);
    vi.spyOn(w.app.get(BossService), 'enqueue').mockRejectedValueOnce(new Error('fila indisponível no teste'));
    const r = await requestDeletion(w, p.token);
    expect(r.status).toBe(500);
    expect(await userRow(p.id)).toMatchObject({ status: 'active' });
    expect(await openSessions(p.id)).toBe(1);
    expect(await deletionOf(p.id)).toBeUndefined();
    expect(Number((await w.admin.query(`SELECT count(*) AS n FROM audit_log WHERE action = 'account.erase' AND subject_user_id = $1`, [p.id])).rows[0].n)).toBe(0);
    expect((await api(w.app, 'GET', '/v1/me', { token: p.token })).status).toBe(200);
  });
});

describe('saúde primeiro, repetição e recuperação (critério 9)', () => {
  it('falha na fase rest: health_purged_at preenchido, failed, cleanup guardado; a repetição termina e limpa os arquivos; rodar de novo não falha', async () => {
    const s = await fullSubject(w, w.A, { name: 'Aluno Repeticao', email: 'aluno.repeticao@exemplo.test' });
    failRest = true;
    const r = await requestDeletion(w, s.token);
    expect(r.status).toBe(202);
    const deletionId = r.body.deletionId as string;
    const orch = w.app.get(EraseOrchestrator);
    await expect(asTenant(w, s.t.tenantId, () => orch.run(deletionId))).rejects.toThrow('falha forçada no teste');
    const d = await deletionOf(s.id);
    expect(d.status).toBe('failed');
    expect(d.failure_code).toBe('rest');
    expect(d.health_purged_at).not.toBeNull();
    expect(d.cleanup.photos).toEqual(expect.arrayContaining([s.ids.mealPhotoId, s.ids.albumPhotoId]));
    for (const t of ['injuries', 'pain_alerts', 'meals', 'body_measurements']) {
      expect(Number((await w.admin.query(`SELECT count(*) AS n FROM ${t} WHERE athlete_id = $1`, [s.id])).rows[0].n), t).toBe(0);
    }
    expect(Number((await w.admin.query('SELECT count(*) AS n FROM weeks WHERE athlete_id = $1', [s.id])).rows[0].n)).toBe(2); // a fase rest voltou atrás
    failRest = false;
    await asTenant(w, s.t.tenantId, () => orch.run(deletionId));
    expect((await deletionOf(s.id)).status).toBe('done');
    expect(Number((await w.admin.query('SELECT count(*) AS n FROM weeks WHERE athlete_id = $1', [s.id])).rows[0].n)).toBe(0);
    const files = (await storedFiles(w.storageDir)).join('\n');
    for (const id of [s.ids.mealPhotoId, s.ids.albumPhotoId, ...s.ids.pdfIds]) expect(files).not.toContain(id);
    await asTenant(w, s.t.tenantId, () => orch.run(deletionId)); // segunda execução: nada a fazer, sem erro
    expect((await userRow(s.id)).status).toBe('erased');
    expect(Number((await w.admin.query('SELECT count(*) AS n FROM weeks WHERE athlete_id = $1', [w.A.athleteId])).rows[0].n)).toBe(1); // o outro aluno segue
  }, 60_000);

  it('L-71: failed há 61 minutos volta à fila (requeues = 1) e termina done; com requeues = 5 não volta e o registro traz erase_stuck=1', async () => {
    const p = await person(w);
    failRest = true;
    const deletionId = (await requestDeletion(w, p.token)).body.deletionId as string;
    await w.boss.drain('privacy.erase');
    expect((await deletionOf(p.id)).status).toBe('failed');
    failRest = false;
    await w.admin.query(`UPDATE deletion_requests SET updated_at = now() - interval '61 minutes' WHERE id = $1`, [deletionId]);
    await w.admin.query(`DELETE FROM pgboss.job WHERE name = 'privacy.erase'`);
    const sweep = w.app.get(PrivacySweep);
    await asTenant(w, p.t.tenantId, () => sweep.erasures());
    expect(await deletionOf(p.id)).toMatchObject({ status: 'queued', requeues: 1 });
    expect(await eraseJobs(deletionId)).toBe(1);
    await w.boss.drain('privacy.erase');
    expect(await deletionOf(p.id)).toMatchObject({ status: 'done' });
    expect((await userRow(p.id)).status).toBe('erased');

    const q = await person(w);
    failRest = true;
    const stuckId = (await requestDeletion(w, q.token)).body.deletionId as string;
    await w.boss.drain('privacy.erase');
    failRest = false;
    await w.admin.query(`UPDATE deletion_requests SET requeues = 5, updated_at = now() - interval '2 hours' WHERE id = $1`, [stuckId]);
    await w.admin.query(`DELETE FROM pgboss.job WHERE name = 'privacy.erase'`);
    const warn = vi.spyOn(Logger.prototype, 'warn');
    await asTenant(w, q.t.tenantId, () => sweep.erasures());
    expect(await deletionOf(q.id)).toMatchObject({ status: 'failed', requeues: 5 });
    expect(await eraseJobs(stuckId)).toBe(0);
    expect(warn.mock.calls.map((c) => String(c[0]))).toContain('ops.sweep privacy: erase_stuck=1');
    await w.admin.query(`UPDATE deletion_requests SET status = 'done' WHERE id = $1`, [stuckId]); // não atrapalha os outros casos
  }, 60_000);
});

describe('exportação no meio do apagamento (critério 10)', () => {
  it('exportação na fila quando o apagamento começa termina failed com ACCOUNT_ERASING', async () => {
    const p = await person(w, { consents: ['health_diary'] });
    const e = await requestExport(w, p.token);
    await w.admin.query(`UPDATE users SET status = 'erasing' WHERE id = $1`, [p.id]);
    await w.boss.drain('privacy.export');
    expect((await w.admin.query('SELECT status, failure_code FROM export_requests WHERE id = $1', [e.body.exportId])).rows[0]).toEqual({ status: 'failed', failure_code: 'ACCOUNT_ERASING' });
  });

  it('exportação running: o apagamento começa depois de o arquivo ser gravado; o objeto some e o pedido termina failed com ACCOUNT_ERASING', async () => {
    const p = await person(w, { consents: ['health_diary'] });
    const e = await requestExport(w, p.token);
    const store = w.app.get<ObjectStore>(OBJECT_STORE);
    const put = store.put.bind(store);
    vi.spyOn(store, 'put').mockImplementation(async (key, bytes, opts) => {
      await put(key, bytes, opts);
      if (key.includes('/exports/')) await w.admin.query(`UPDATE users SET status = 'erasing' WHERE id = $1`, [p.id]);
    });
    await w.boss.drain('privacy.export');
    expect((await w.admin.query('SELECT status, failure_code, storage_key FROM export_requests WHERE id = $1', [e.body.exportId])).rows[0]).toEqual({ status: 'failed', failure_code: 'ACCOUNT_ERASING', storage_key: null });
    expect(await store.exists(`${p.t.tenantId}/exports/${e.body.exportId}.bin`)).toBe(false);
  });
});

describe('rota 8 (critério 12)', () => {
  it('mudar só o nome funciona sem senha e responde como a rota 7; nenhuma linha nova de auditoria', async () => {
    const p = await person(w);
    const n0 = Number((await w.admin.query('SELECT count(*) AS n FROM audit_log WHERE actor_user_id = $1 OR subject_user_id = $1', [p.id])).rows[0].n);
    const r = await patchMe(w, p.token, { name: 'Nome Novo Exemplo' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ user: { id: p.id, name: 'Nome Novo Exemplo', email: p.email }, roles: { athlete: true }, team: { name: w.A.name } });
    expect(await userRow(p.id)).toMatchObject({ name: 'Nome Novo Exemplo' });
    const ok = await patchMe(w, p.token, { email: 'Troca.Exemplo@Exemplo.test', currentPassword: TEST_PASSWORD });
    expect(ok.status).toBe(200);
    const n1 = Number((await w.admin.query('SELECT count(*) AS n FROM audit_log WHERE actor_user_id = $1 OR subject_user_id = $1', [p.id])).rows[0].n);
    expect(n1).toBe(n0);
  });

  it('e-mail sem senha ou com senha errada: 422; de outro usuário da mesma equipe ou de outra: 409; formato inválido: 400 (contrato)', async () => {
    const p = await person(w);
    expect((await patchMe(w, p.token, { email: 'novo@exemplo.test' })).body.error.code).toBe('PASSWORD_INVALID');
    expect((await patchMe(w, p.token, { email: 'novo@exemplo.test', currentPassword: 'errada' })).status).toBe(422);
    for (const taken of [w.A.emails.coach, w.B.emails.athlete, w.B.emails.athlete.toUpperCase()]) {
      const r = await patchMe(w, p.token, { email: taken, currentPassword: TEST_PASSWORD });
      expect([r.status, r.body.error.code], taken).toEqual([409, 'EMAIL_IN_USE']);
    }
    expect((await patchMe(w, p.token, { email: 'sem-arroba', currentPassword: TEST_PASSWORD })).status).toBe(400);
    expect((await userRow(p.id)).email).toBe(p.email);
  });

  it('trocar o e-mail derruba as outras sessões e mantém a atual; grava em minúsculas', async () => {
    const p = await person(w);
    const other = await session(w, p.t, p.id);
    const r = await patchMe(w, p.token, { email: 'Outro.Email@Exemplo.test', currentPassword: TEST_PASSWORD });
    expect(r.status).toBe(200);
    expect((await userRow(p.id)).email).toBe('outro.email@exemplo.test');
    expect((await api(w.app, 'GET', '/v1/me', { token: p.token })).status).toBe(200);
    expect((await api(w.app, 'GET', '/v1/me', { token: other.token })).status).toBe(401);
  });

  it('data de nascimento: sem senha 422; menor de 18 anos 422 AGE_UNDER_18 e a data antiga fica; treinador manda birthDate: 422', async () => {
    const p = await person(w);
    expect((await patchMe(w, p.token, { birthDate: '1991-02-03' })).body.error.code).toBe('PASSWORD_INVALID');
    const young = `${new Date().getUTCFullYear() - 10}-01-01`;
    const r = await patchMe(w, p.token, { birthDate: young, name: 'Nao Grava', currentPassword: TEST_PASSWORD });
    expect([r.status, r.body.error.code]).toEqual([422, 'AGE_UNDER_18']);
    expect(await userRow(p.id)).toMatchObject({ birth_date: '1990-01-01', name: 'Pessoa Exemplo' });
    expect((await patchMe(w, p.token, { birthDate: '1991-02-03', currentPassword: TEST_PASSWORD })).status).toBe(200);
    expect((await userRow(p.id)).birth_date).toBe('1991-02-03');
    const c = await person(w, { role: 'coach' });
    const rc = await patchMe(w, c.token, { birthDate: '1991-02-03', currentPassword: TEST_PASSWORD });
    expect([rc.status, rc.body.error.code]).toEqual([422, 'VALIDATION_FAILED']);
  });
});
