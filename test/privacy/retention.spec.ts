/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Prazos de guarda aprovados pelo dono em 18/12/2026: trabalho diário `ops.retention` (IP 6 meses, auditoria 6 meses, conta parada
// 12 meses + 30 dias, prova de aceite 5 anos depois do fim da conta). Relógio controlado: TestClock (offsetMs) para os prazos do código;
// as linhas recuadas no banco (`now() - interval`) para os mínimos que o banco confere. Pessoas fictícias; IPs da faixa de documentação.
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { RetentionSweep } from '../../src/modules/privacy/app/retention.service.js';
import { Db } from '../../src/platform/db/index.js';
import { MAIL_SENDER, type MailMessage, type MailSender } from '../../src/platform/mail/index.js';
import { QUEUES, RetentionRegistry, SweepRunner } from '../../src/platform/queue/index.js';
import { api } from '../support/app.js';
import { asTenant, buildPrivacyWorld, person, TEST_PASSWORD, type PrivacyWorld } from './support.js';

const DAY = 24 * 3600_000;
let w: PrivacyWorld;
let retention: RetentionSweep;
let sent: MailMessage[];

const n = async (sql: string, args: unknown[] = []): Promise<number> => Number((await w.admin.query(sql, args)).rows[0].n);
const user = async (id: string) =>
  (await w.admin.query('SELECT status, last_active_at, inactivity_notice_at FROM users WHERE id = $1', [id])).rows[0] as { status: string; last_active_at: Date | null; inactivity_notice_at: Date | null };
const idle = (id: string, age = '13 months') => w.admin.query(`UPDATE users SET last_active_at = now() - $2::interval, last_login_at = NULL WHERE id = $1`, [id, age]);
const mailsTo = (email: string) => sent.filter((m) => m.to === email);
const inactive = (tenantId = w.A.tenantId) => asTenant(w, tenantId, () => retention.inactive());

/** Equipe só com contas da própria equipe (para o caso do último administrador). */
async function team(): Promise<{ tenantId: string }> {
  const tenantId = randomUUID();
  await w.admin.query(`INSERT INTO teams (id, name, name_key) VALUES ($1, $2, $3)`, [tenantId, `Equipe ${tenantId.slice(0, 8)}`, `equipe ${tenantId}`]);
  return { tenantId };
}
const teamSeed = (tenantId: string) => ({ ...w.A, tenantId });

beforeAll(async () => {
  w = await buildPrivacyWorld('retention');
  retention = w.app.get(RetentionSweep);
}, 120_000);
afterAll(async () => { await w?.close(); });
afterEach(() => { vi.restoreAllMocks(); w.clock.offsetMs = 0; });
const captureMail = () => {
  sent = [];
  vi.spyOn(w.app.get<MailSender>(MAIL_SENDER), 'send').mockImplementation(async (m) => { sent.push(m); });
};

describe('registro do trabalho diário', () => {
  it('a fila ops.retention existe e as quatro funções estão no RetentionRegistry (uma global)', () => {
    expect(QUEUES['ops.retention']).toMatchObject({ concurrency: 1, retryLimit: 0 });
    const reg = w.app.get(RetentionRegistry);
    expect(reg.entries().map(([name]) => name)).toEqual(['privacy.retention.access_audit', 'privacy.retention.inactive', 'privacy.retention.proofs']);
    expect(reg.globals().map(([name]) => name)).toEqual(['privacy.retention.audit_operator']);
  });
});

describe('IP e registro de acesso (6 meses)', () => {
  it('o login grava o IP; o uso da API autenticada grava outro, no máximo a cada 5 minutos', async () => {
    const p = await person(w);
    const r = await api<any>(w.app, 'POST', '/v1/auth/login', { body: { email: p.email, password: TEST_PASSWORD, client: 'web' }, ip: '192.0.2.21' });
    expect(r.status, r.text).toBe(200);
    expect((await w.admin.query('SELECT host(ip) AS ip FROM access_ip_log WHERE user_id = $1', [p.id])).rows).toEqual([{ ip: '192.0.2.21' }]);
    expect((await api(w.app, 'GET', '/v1/me', { token: p.token, ip: '192.0.2.22' })).status).toBe(200); // sessão nova: sem marca
    await w.admin.query(`UPDATE sessions SET last_used_at = now() - interval '6 minutes' WHERE id = $1`, [p.sessionId]);
    expect((await api(w.app, 'GET', '/v1/me', { token: p.token, ip: '2001:db8::7' })).status).toBe(200);
    expect((await w.admin.query('SELECT host(ip) AS ip FROM access_ip_log WHERE user_id = $1 ORDER BY occurred_at, id', [p.id])).rows.map((x) => x.ip)).toEqual(['192.0.2.21', '2001:db8::7']);
  });

  it('o IP com mais de 6 meses sai e o mais novo fica; a outra equipe não muda', async () => {
    const p = await person(w);
    const ins = async (age: string, tenantId = w.A.tenantId, userId = p.id) =>
      (await w.admin.query(`INSERT INTO access_ip_log (tenant_id, user_id, ip, occurred_at) VALUES ($1, $2, '192.0.2.30', now() - $3::interval) RETURNING id`, [tenantId, userId, age])).rows[0].id as string;
    const old = await ins('6 months 2 days');
    const young = await ins('5 months 25 days');
    const otherTeam = await ins('7 months', w.B.tenantId, w.B.adminId);
    await asTenant(w, w.A.tenantId, () => retention.accessAndAudit());
    expect(await n('SELECT count(*) AS n FROM access_ip_log WHERE id = $1', [old])).toBe(0);
    expect(await n('SELECT count(*) AS n FROM access_ip_log WHERE id = $1', [young])).toBe(1);
    expect(await n('SELECT count(*) AS n FROM access_ip_log WHERE id = $1', [otherTeam])).toBe(1);
    // Relógio do código 10 anos à frente: o banco ainda corta em 6 meses (mínimo legal), e a linha de 5 meses fica.
    w.clock.offsetMs = 3650 * DAY;
    await asTenant(w, w.A.tenantId, () => retention.accessAndAudit());
    expect(await n('SELECT count(*) AS n FROM access_ip_log WHERE id = $1', [young])).toBe(1);
  });

  it('o papel app não apaga nem altera o registro de acesso direto; o evo_migrator só apaga linha com mais de 6 meses', async () => {
    const id = (await w.admin.query(`INSERT INTO access_ip_log (tenant_id, user_id, ip, occurred_at) VALUES ($1, $2, '192.0.2.31', now() - interval '1 month') RETURNING id`, [w.A.tenantId, w.A.adminId])).rows[0].id;
    await expect(w.admin.query('DELETE FROM access_ip_log WHERE id = $1', [id])).rejects.toThrow(/só de acréscimo/);
    await expect(w.admin.query(`UPDATE access_ip_log SET ip = '192.0.2.32' WHERE id = $1`, [id])).rejects.toThrow(/só de acréscimo/);
    const db = w.app.get(Db);
    await expect(asTenant(w, w.A.tenantId, () => db.transaction(() => db.client().$executeRawUnsafe('DELETE FROM access_ip_log')))).rejects.toThrow(/permission denied|42501|só de acréscimo/);
    expect(await n('SELECT count(*) AS n FROM access_ip_log WHERE id = $1', [id])).toBe(1);
  });
});

describe('auditoria (6 meses)', () => {
  it('a linha com mais de 6 meses sai, a mais nova fica, e a ação audit.retention grava quantas saíram', async () => {
    const ins = async (age: string) =>
      (await w.admin.query(`INSERT INTO audit_log (tenant_id, occurred_at, actor_kind, action, meta) VALUES ($1, now() - $2::interval, 'system', 'auth.password_reset', '{"phase":"requested"}') RETURNING id`, [w.A.tenantId, age])).rows[0].id as string;
    const old = [await ins('6 months 3 days'), await ins('2 years')];
    const young = await ins('5 months 20 days');
    const operator = (await w.admin.query(`INSERT INTO audit_log (tenant_id, occurred_at, actor_kind, action, meta) VALUES (NULL, now() - interval '7 months', 'operator', 'audit.purge', '{"olderThanDays":1825,"deleted":0}') RETURNING id`)).rows[0].id;
    await asTenant(w, w.A.tenantId, () => retention.accessAndAudit());
    expect(await n('SELECT count(*) AS n FROM audit_log WHERE id = ANY($1::uuid[])', [old])).toBe(0);
    expect(await n('SELECT count(*) AS n FROM audit_log WHERE id = $1', [young])).toBe(1);
    const rec = (await w.admin.query(`SELECT actor_kind, meta FROM audit_log WHERE tenant_id = $1 AND action = 'audit.retention' ORDER BY occurred_at DESC LIMIT 1`, [w.A.tenantId])).rows[0];
    expect(rec).toEqual({ actor_kind: 'system', meta: { auditMonths: 6, auditDeleted: 2, accessMonths: 6, accessDeleted: 0 } });
    // A linha do operador (sem equipe) sai na função global.
    expect(await n('SELECT count(*) AS n FROM audit_log WHERE id = $1', [operator])).toBe(1);
    await retention.auditOperator();
    expect(await n('SELECT count(*) AS n FROM audit_log WHERE id = $1', [operator])).toBe(0);
  });
});

describe('conta parada (12 meses, aviso, 30 dias)', () => {
  it('o aviso sai uma vez só, em linguagem simples e sem dado de saúde; quem usou há 11 meses não recebe', async () => {
    captureMail();
    const p = await person(w, { consents: ['health'] });
    const recent = await person(w);
    await idle(p.id);
    await idle(recent.id, '11 months');
    await inactive();
    await inactive();
    expect(mailsTo(p.email)).toHaveLength(1);
    expect(mailsTo(recent.email)).toHaveLength(0);
    const m = mailsTo(p.email)[0]!;
    expect(m.subject).toBe('A sua conta no Evo-Training está parada');
    expect(m.text).toContain('há mais de 12 meses');
    expect(m.text).toMatch(/entre no aplicativo até \d{2}\/\d{2}\/\d{4}: http:\/\/web\.exemplo\.test\/login\./);
    expect(m.text).not.toMatch(/saúde|lesão|dor|refeição|medida|foto|Pessoa Exemplo/i);
    expect((await user(p.id)).inactivity_notice_at).not.toBeNull();
    expect((await user(recent.id)).inactivity_notice_at).toBeNull();
  });

  it('a conta é apagada só depois de 30 dias do aviso e só se continuar parada (mesmo caminho do pedido do titular)', async () => {
    captureMail();
    const p = await person(w);
    await idle(p.id);
    await inactive();
    expect(mailsTo(p.email)).toHaveLength(1);
    w.clock.offsetMs = 29 * DAY;
    await inactive();
    expect((await user(p.id)).status).toBe('active');
    expect(await n('SELECT count(*) AS n FROM deletion_requests WHERE user_id = $1', [p.id])).toBe(0);
    w.clock.offsetMs = 31 * DAY;
    await inactive();
    expect((await user(p.id)).status).toBe('erasing');
    expect(mailsTo(p.email)).toHaveLength(1); // o aviso não se repete
    const del = (await w.admin.query(`SELECT id, status FROM deletion_requests WHERE user_id = $1`, [p.id])).rows;
    expect(del).toEqual([{ id: expect.any(String), status: 'queued' }]);
    const a = (await w.admin.query(`SELECT actor_kind, meta, object_id FROM audit_log WHERE action = 'account.erase' AND subject_user_id = $1`, [p.id])).rows;
    expect(a).toEqual([{ actor_kind: 'system', meta: { reason: 'inactive' }, object_id: del[0].id }]);
    expect(await n(`SELECT count(*) AS n FROM sessions WHERE user_id = $1 AND revoked_at IS NULL`, [p.id])).toBe(0);
    await w.boss.drain('privacy.erase');
    expect((await user(p.id)).status).toBe('erased');
    expect((await w.admin.query(`SELECT status FROM deletion_requests WHERE id = $1`, [del[0].id])).rows[0].status).toBe('done');
  }, 60_000);

  it('uma atividade nova depois do aviso cancela o apagamento (uso da API autenticada) e grava o IP', async () => {
    captureMail();
    const p = await person(w);
    await idle(p.id);
    await w.admin.query(`UPDATE users SET inactivity_notice_at = now() - interval '31 days' WHERE id = $1`, [p.id]);
    await w.admin.query(`UPDATE sessions SET last_used_at = now() - interval '6 minutes' WHERE id = $1`, [p.sessionId]);
    expect((await api(w.app, 'GET', '/v1/me', { token: p.token, ip: '192.0.2.40' })).status).toBe(200);
    await inactive();
    const u = await user(p.id);
    expect(u.status).toBe('active');
    expect(u.inactivity_notice_at).toBeNull(); // um novo período de 12 meses começa
    expect(await n('SELECT count(*) AS n FROM deletion_requests WHERE user_id = $1', [p.id])).toBe(0);
    expect(await n(`SELECT count(*) AS n FROM access_ip_log WHERE user_id = $1 AND ip = '192.0.2.40'`, [p.id])).toBe(1);
    expect(mailsTo(p.email)).toHaveLength(0);
  });

  it('o login depois do aviso também cancela', async () => {
    const p = await person(w);
    await idle(p.id);
    await w.admin.query(`UPDATE users SET inactivity_notice_at = now() - interval '40 days' WHERE id = $1`, [p.id]);
    expect((await api(w.app, 'POST', '/v1/auth/login', { body: { email: p.email, password: TEST_PASSWORD, client: 'web' } })).status).toBe(200);
    captureMail();
    await inactive();
    expect(await user(p.id)).toMatchObject({ status: 'active', inactivity_notice_at: null });
  });

  it('o último administrador não recebe aviso nem é apagado; o operador recebe o alerta; o treinador parado segue a regra', async () => {
    captureMail();
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const { tenantId } = await team();
    const t = teamSeed(tenantId);
    const adm = await person(w, { t, role: 'admin' });
    const coach = await person(w, { t, role: 'coach' });
    await idle(adm.id, '2 years');
    await idle(coach.id);
    await inactive(tenantId);
    expect(mailsTo(adm.email)).toHaveLength(0);
    expect(mailsTo(coach.email)).toHaveLength(1);
    expect(warn.mock.calls.map((c) => String(c[0]))).toContain('RETENTION alert=LAST_ADMIN_INACTIVE count=1');
    // Mesmo com um aviso antigo gravado, o último administrador fica.
    await w.admin.query(`UPDATE users SET inactivity_notice_at = now() - interval '60 days' WHERE id = $1`, [adm.id]);
    w.clock.offsetMs = 31 * DAY;
    await inactive(tenantId);
    expect((await user(adm.id)).status).toBe('active');
    expect((await user(coach.id)).status).toBe('erasing');
    // Com outro administrador ativo, o parado deixa de ser o último e segue a regra.
    await person(w, { t, role: 'admin' });
    await inactive(tenantId);
    expect((await user(adm.id)).status).toBe('erasing');
  });

  it('equipe suspensa também é varrida (aviso e auditoria) pelo trabalho diário inteiro', async () => {
    captureMail();
    const p = await person(w, { t: w.B });
    await idle(p.id);
    const row = (await w.admin.query(`INSERT INTO audit_log (tenant_id, occurred_at, actor_kind, action, meta) VALUES ($1, now() - interval '8 months', 'system', 'auth.password_reset', '{"phase":"requested"}') RETURNING id`, [w.B.tenantId])).rows[0].id;
    await w.admin.query(`UPDATE teams SET status = 'suspended' WHERE id = $1`, [w.B.tenantId]);
    try {
      const r = await w.app.get(SweepRunner).runDaily();
      expect(r).toMatchObject({ skipped: false, failed: 0 });
      expect(mailsTo(p.email)).toHaveLength(1);
      expect(await n('SELECT count(*) AS n FROM audit_log WHERE id = $1', [row])).toBe(0);
    } finally {
      await w.admin.query(`UPDATE teams SET status = 'active' WHERE id = $1`, [w.B.tenantId]);
    }
  }, 60_000);
});

describe('prova de aceite (5 anos depois do fim da conta)', () => {
  /** Conta apagada (marcador) com aceites, uma autorização e o pedido de apagamento concluído há `age`. */
  async function erasedAccount(age: string): Promise<string> {
    const p = await person(w, { link: false });
    await w.admin.query(`INSERT INTO consents (tenant_id, athlete_id, kind, text_version, decision) VALUES ($1, $2, 'health', 1, 'granted')`, [p.t.tenantId, p.id]);
    await w.admin.query('DELETE FROM sessions WHERE user_id = $1', [p.id]);
    await w.admin.query(
      `UPDATE users SET status = 'erased', name = 'Usuário apagado', email = 'erased-' || id::text || '@invalid', password_hash = NULL, birth_date = NULL, last_active_at = NULL WHERE id = $1`,
      [p.id],
    );
    await w.admin.query(`INSERT INTO deletion_requests (tenant_id, user_id, status, completed_at) VALUES ($1, $2, 'done', now() - $3::interval)`, [p.t.tenantId, p.id, age]);
    return p.id;
  }
  const left = async (id: string) => [
    await n('SELECT count(*) AS n FROM consents WHERE athlete_id = $1', [id]),
    await n('SELECT count(*) AS n FROM terms_acceptances WHERE user_id = $1', [id]),
    await n('SELECT count(*) AS n FROM deletion_requests WHERE user_id = $1', [id]),
    await n('SELECT count(*) AS n FROM users WHERE id = $1', [id]),
  ];

  it('sai só depois de 5 anos: aceites, autorização, pedido e marcador; a de 4 anos e 11 meses fica, mesmo com o relógio do código à frente', async () => {
    const old = await erasedAccount('5 years 2 days');
    const young = await erasedAccount('4 years 11 months');
    await asTenant(w, w.A.tenantId, () => retention.proofs());
    expect(await left(old)).toEqual([0, 0, 0, 0]);
    expect(await left(young)).toEqual([1, 2, 1, 1]);
    w.clock.offsetMs = 3650 * DAY; // o código pede 10 anos à frente; o banco corta no mínimo de 5 anos
    await asTenant(w, w.A.tenantId, () => retention.proofs());
    expect(await left(young)).toEqual([1, 2, 1, 1]);
    // Direto no banco, nem o evo_migrator apaga a prova de conta apagada há menos de 5 anos, nem a de conta viva.
    await expect(w.admin.query('DELETE FROM consents WHERE athlete_id = $1', [young])).rejects.toThrow(/só de acréscimo/);
    await expect(w.admin.query('DELETE FROM terms_acceptances WHERE user_id = $1', [w.A.athleteId])).rejects.toThrow(/só de acréscimo/);
  });
});
