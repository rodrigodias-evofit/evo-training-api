// Critério 1: team:create grava equipe e convite, escreve o .eml e recusa nome repetido (com outra caixa e acento).
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { teamCreate } from '../../src/cli/team-create.js';
import { teamInviteAdmin } from '../../src/cli/team-invite-admin.js';
import { commands } from '../../src/cli/commands.js';
import { AppModule } from '../../src/app.module.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { TEST_AUTH_HMAC_KEY, TEST_WEB_SHARED_SECRET } from '../support/env.js';
import { InviteAcceptService } from '../../src/modules/identity/app/invite-accept.service.js';
import { MAIL_SENDER, type MailSender } from '../../src/platform/mail/index.js';
import { inviteTokenOf, mails, mailsTo, newMailDir } from '../support/team-flows.js';

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplicationContext;
const mailDir = newMailDir();

beforeAll(async () => {
  td = await createTestDatabase('tcreate');
  admin = await connect(td.adminUrl);
  Object.assign(process.env, {
    NODE_ENV: 'test', LOG_LEVEL: 'fatal', DATABASE_URL: td.appUrl, OPS_DATABASE_URL: td.opsUrl, AUTH_HMAC_KEY: TEST_AUTH_HMAC_KEY,
    WEB_SHARED_SECRET: TEST_WEB_SHARED_SECRET, MAIL_DRIVER: 'file', MAIL_DIR: mailDir, WEB_BASE_URL: 'http://web.exemplo.test', AI_PROVIDER: 'fake',
  });
  app = await NestFactory.createApplicationContext(AppModule, { logger: false });
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

async function run(args: string[], cmd = teamCreate) {
  const out: string[] = [];
  const err: string[] = [];
  const l = vi.spyOn(console, 'log').mockImplementation((m: string) => void out.push(String(m)));
  const e = vi.spyOn(console, 'error').mockImplementation((m: string) => void err.push(String(m)));
  try {
    return { code: await cmd.run(args, app), out, err };
  } finally {
    l.mockRestore();
    e.mockRestore();
  }
}

describe('team:create', () => {
  it('está na lista de comandos', () => expect(commands.map((c) => c.name)).toContain('team:create'));

  it('grava a equipe e um convite de administrador, escreve o .eml com o link e não imprime o token', async () => {
    const r = await run(['--name', 'Equipe Exemplo', '--admin-email', 'Admin@Exemplo.test']);
    expect(r.code).toBe(0);
    expect(r.out[0]).toBe('Equipe criada: Equipe Exemplo');
    const team = (await admin.query(`SELECT id, name_key FROM teams WHERE name = 'Equipe Exemplo'`)).rows[0];
    expect(team.name_key).toBe('equipe exemplo');
    const inv = (await admin.query(`SELECT email, is_admin, is_coach, is_athlete, created_by, used_at, revoked_at,
        extract(epoch FROM (expires_at - created_at)) AS ttl FROM invites WHERE tenant_id = $1`, [team.id])).rows;
    expect(inv).toHaveLength(1);
    expect(inv[0]).toMatchObject({ email: 'admin@exemplo.test', is_admin: true, is_coach: false, is_athlete: false, created_by: null, used_at: null, revoked_at: null });
    expect(Math.abs(Number(inv[0].ttl) - 72 * 3600)).toBeLessThan(60); // 72 h, mais ou menos 1 min
    const m = mails(mailDir);
    expect(m).toHaveLength(1);
    expect(m[0]!.body).toContain(`http://web.exemplo.test/invite/${team.id}.`);
    expect(m[0]!.raw).toContain('From: no-reply@evo-training.invalid');
    expect(r.out.join('\n') + r.err.join('\n')).not.toContain(inviteTokenOf(m[0]!)); // nunca imprime o token
    expect(r.out[1]).toBe(`Código da equipe: ${team.id}`);
    expect(r.out[2]).toContain('.eml');
    const aud = await admin.query(`SELECT actor_kind, meta FROM audit_log WHERE tenant_id = $1 AND action = 'invite.create'`, [team.id]);
    expect(aud.rows[0].actor_kind).toBe('operator');
    expect(JSON.stringify(aud.rows)).not.toContain(inviteTokenOf(m[0]!).split('.')[1]!);
  });

  it.each(['Equipe Exemplo', 'EQUIPE EXEMPLO', 'Equipé Exemplo', '  equipe   exemplo '])('nome repetido "%s" sai com código 1 sem criar nada', async (name) => {
    const teams = (await admin.query('SELECT count(*)::int AS n FROM teams')).rows[0].n;
    const invites = (await admin.query('SELECT count(*)::int AS n FROM invites')).rows[0].n;
    const mailsBefore = mails(mailDir).length;
    const r = await run(['--name', name, '--admin-email', 'outro@exemplo.test']);
    expect(r.code).toBe(1);
    expect(r.err).toEqual(['Nome de equipe já em uso.']);
    expect((await admin.query('SELECT count(*)::int AS n FROM teams')).rows[0].n).toBe(teams);
    expect((await admin.query('SELECT count(*)::int AS n FROM invites')).rows[0].n).toBe(invites);
    expect(mails(mailDir)).toHaveLength(mailsBefore);
  });

  it('sem opções devolve 2', async () => {
    expect((await run([])).code).toBe(2);
    expect((await run(['--name', 'X'])).code).toBe(2);
  });
});

describe('team:invite-admin', () => {
  const teamId = async (name: string): Promise<string> => (await admin.query('SELECT id FROM teams WHERE name = $1', [name])).rows[0].id;

  it('está na lista de comandos', () => expect(commands.map((c) => c.name)).toContain('team:invite-admin'));

  it('se o primeiro e-mail falha, a equipe fica gravada, o comando mostra o código dela e o novo convite funciona', async () => {
    const send = vi.spyOn(app.get<MailSender>(MAIL_SENDER), 'send').mockRejectedValueOnce(new Error('fora do ar'));
    const failed = await run(['--name', 'Equipe Presa', '--admin-email', 'presa@exemplo.test']);
    send.mockRestore();
    const id = await teamId('Equipe Presa');
    expect(failed.code).toBe(1);
    expect(failed.out).toContain(`Código da equipe: ${id}`);
    expect(failed.err[0]).toContain(`team:invite-admin --team ${id}`);
    expect(mailsTo(mailDir, 'presa@exemplo.test')).toHaveLength(0);

    const r = await run(['--team', id, '--admin-email', 'Presa@Exemplo.test'], teamInviteAdmin);
    expect(r.code).toBe(0);
    expect(r.out[0]).toBe('Convite enviado para a equipe: Equipe Presa');
    const token = inviteTokenOf(mailsTo(mailDir, 'presa@exemplo.test')[0]!);
    expect(r.out.join('\n') + r.err.join('\n')).not.toContain(token);
    await expect(app.get(InviteAcceptService).inspect(token)).resolves.toMatchObject({ teamName: 'Equipe Presa', roles: { admin: true, coach: false, athlete: false } });
    const open = await admin.query(`SELECT count(*)::int AS n FROM invites WHERE tenant_id = $1 AND used_at IS NULL AND revoked_at IS NULL`, [id]);
    expect(open.rows[0].n).toBe(1);
  });

  it('o convite vencido é trocado por um novo, e o código antigo não vale mais', async () => {
    await run(['--name', 'Equipe Vencida', '--admin-email', 'vencida@exemplo.test']);
    const id = await teamId('Equipe Vencida');
    const old = inviteTokenOf(mailsTo(mailDir, 'vencida@exemplo.test')[0]!);
    await admin.query(`UPDATE invites SET expires_at = now() - interval '1 second' WHERE tenant_id = $1`, [id]);
    await expect(app.get(InviteAcceptService).inspect(old)).rejects.toMatchObject({ code: 'TOKEN_INVALID' });
    expect((await run(['--team', id, '--admin-email', 'vencida@exemplo.test'], teamInviteAdmin)).code).toBe(0);
    const fresh = inviteTokenOf(mailsTo(mailDir, 'vencida@exemplo.test')[1]!);
    await expect(app.get(InviteAcceptService).inspect(fresh)).resolves.toMatchObject({ teamName: 'Equipe Vencida' });
    await expect(app.get(InviteAcceptService).inspect(old)).rejects.toMatchObject({ code: 'TOKEN_INVALID' });
  });

  it.each(['nao-e-codigo', '00000000-0000-4000-8000-000000000000'])('equipe que não existe (%s) sai com código 1 sem criar nada', async (team) => {
    const before = (await admin.query('SELECT count(*)::int AS n FROM invites')).rows[0].n;
    const r = await run(['--team', team, '--admin-email', 'x@exemplo.test'], teamInviteAdmin);
    expect(r).toMatchObject({ code: 1, err: ['Equipe não encontrada.'] });
    expect((await admin.query('SELECT count(*)::int AS n FROM invites')).rows[0].n).toBe(before);
  });

  it('sem opções devolve 2', async () => expect((await run([], teamInviteAdmin)).code).toBe(2));
});

describe('nome da equipe', () => {
  it('quebra de linha vira espaço, e o e-mail sai', async () => {
    const r = await run(['--name', ' Equipe\r\nDuas  Linhas ', '--admin-email', 'linhas@exemplo.test']);
    expect(r.code).toBe(0);
    expect(r.out[0]).toBe('Equipe criada: Equipe Duas Linhas');
    expect(mailsTo(mailDir, 'linhas@exemplo.test')).toHaveLength(1);
  });
});
