/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-006: vínculo aluno-treinador (rota 23), lista de alunos (rota 27) e resumo (rota 28).
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InviteAcceptedBus } from '../../src/platform/events/index.js';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';
import { acceptBody, ATHLETE_ROLES, brasiliaDate, createInvite, inviteTokenOf, mailsTo, newMailDir } from '../support/team-flows.js';

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
let B: TeamSeed;
const mailDir = newMailDir();

beforeAll(async () => {
  td = await createTestDatabase('athlink');
  admin = await connect(td.adminUrl);
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl, mailDir, poolMax: 12 });
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

const put = (token: string, athleteId: string, coachId: unknown) => api<any>(app, 'PUT', `/v1/team/athletes/${athleteId}/coach`, { token, body: { coachId } });
const list = (token: string, qs = '') => api<any>(app, 'GET', `/v1/athletes${qs}`, { token });
const summary = (token: string, id: string) => api<any>(app, 'GET', `/v1/athletes/${id}`, { token });
const q = async (sql: string, p: unknown[] = []) => (await admin.query(sql, p)).rows;
const activeLinks = (athleteId: string) => q('SELECT coach_id FROM athlete_links WHERE athlete_id = $1 AND ended_at IS NULL', [athleteId]);

async function newAthlete(t: TeamSeed, name: string, coachId: string | null = null, status = 'active'): Promise<string> {
  const id = randomUUID();
  await admin.query(
    `INSERT INTO users (id, tenant_id, email, name, password_hash, is_athlete, birth_date, status) VALUES ($1, $2, $3, $4, 'x', true, '1990-01-01', $5)`,
    [id, t.tenantId, `${id}@exemplo.test`, name, status],
  );
  if (coachId) await admin.query('INSERT INTO athlete_links (tenant_id, athlete_id, coach_id, created_by) VALUES ($1, $2, $3, $4)', [t.tenantId, id, coachId, t.adminId]);
  return id;
}
async function newCoach(t: TeamSeed, name = 'Treinador Exemplo Tres'): Promise<string> {
  const id = randomUUID();
  await admin.query(`INSERT INTO users (id, tenant_id, email, name, password_hash, is_coach) VALUES ($1, $2, $3, $4, 'x', true)`, [id, t.tenantId, `${id}@exemplo.test`, name]);
  return id;
}

describe('banco: índice parcial e CHECK', () => {
  it('um segundo vínculo ativo do mesmo aluno é recusado pelo índice; vínculo encerrado não conta', async () => {
    const a = await newAthlete(A, 'Aluno Indice', A.coachId);
    await expect(admin.query('INSERT INTO athlete_links (tenant_id, athlete_id, coach_id, created_by) VALUES ($1, $2, $3, $4)', [A.tenantId, a, A.ids.otherCoachId, A.adminId])).rejects.toMatchObject({
      code: '23505', constraint: 'athlete_links_one_active_uq',
    });
    await admin.query('UPDATE athlete_links SET ended_at = now() WHERE athlete_id = $1', [a]);
    await admin.query('INSERT INTO athlete_links (tenant_id, athlete_id, coach_id, created_by) VALUES ($1, $2, $3, $4)', [A.tenantId, a, A.ids.otherCoachId, A.adminId]);
    expect(await activeLinks(a)).toHaveLength(1);
  });
  it('athlete_id igual a coach_id é recusado pelo CHECK', async () => {
    const a = await newAthlete(A, 'Aluno Check');
    await expect(admin.query('INSERT INTO athlete_links (tenant_id, athlete_id, coach_id, created_by) VALUES ($1, $2, $2, $3)', [A.tenantId, a, A.adminId])).rejects.toMatchObject({
      code: '23514', constraint: 'athlete_links_distinct_chk',
    });
  });
  // HIST-ET-027 (L-64): a migração 0027 devolve DELETE ao papel `app` só para o apagamento de conta; nenhuma rota apaga vínculo
  // (a troca de treinador encerra com `ended_at`, ver rota 23 abaixo). O `down.sql` da 0027 volta ao REVOKE da HIST-ET-006.
  it('o papel app apaga vínculo só depois da migração 0027 (apagamento de conta)', async () => {
    const r = await q(`SELECT has_table_privilege('app', 'athlete_links', 'DELETE') AS d`);
    expect(r[0].d).toBe(true);
  });
});

describe('rota 23: trocar o treinador', () => {
  it('troca, encerra o vínculo antigo, audita e vale na requisição seguinte (o treinador antigo perde o acesso)', async () => {
    const a = await newAthlete(A, 'Aluno Troca', A.coachId);
    expect((await summary(A.tokens.coach, a)).status).toBe(200); // antes: o treinador antigo vê
    expect((await summary(A.ids.otherCoachToken!, a)).status).toBe(403);
    const r = await put(A.tokens.admin, a, A.ids.otherCoachId);
    expect(r.status, r.text).toBe(200);
    expect(r.body).toMatchObject({ athleteId: a, coachId: A.ids.otherCoachId, endedAt: null });
    expect(Object.keys(r.body).sort()).toEqual(['athleteId', 'coachId', 'endedAt', 'id', 'startedAt']);
    // imediatamente depois
    expect((await summary(A.tokens.coach, a)).status).toBe(403);
    expect((await summary(A.ids.otherCoachToken!, a)).status).toBe(200);
    const rows = await q('SELECT coach_id, ended_at, created_by FROM athlete_links WHERE athlete_id = $1 ORDER BY created_at', [a]);
    expect(rows).toHaveLength(2);
    expect(rows[0].ended_at).not.toBeNull();
    expect(rows[1]).toMatchObject({ coach_id: A.ids.otherCoachId, ended_at: null, created_by: A.adminId });
    const aud = await q(`SELECT object_id, subject_user_id, meta FROM audit_log WHERE action = 'link.change' AND subject_user_id = $1`, [a]);
    expect(aud).toHaveLength(1);
    expect(aud[0].meta).toEqual({ fromCoachId: A.coachId, toCoachId: A.ids.otherCoachId });
    expect(aud[0].object_id).toBe(r.body.id);
  });

  it('aluno sem treinador recebe o primeiro vínculo (fromCoachId nulo)', async () => {
    const a = await newAthlete(A, 'Aluno Sem Treinador');
    const r = await put(A.tokens.admin, a, A.coachId);
    expect(r.status).toBe(200);
    const aud = await q(`SELECT meta FROM audit_log WHERE action = 'link.change' AND subject_user_id = $1`, [a]);
    expect(aud[0].meta).toEqual({ fromCoachId: null, toCoachId: A.coachId });
  });

  it('o mesmo treinador de novo devolve o vínculo atual, sem gravar nem auditar', async () => {
    const a = await newAthlete(A, 'Aluno Repete', A.coachId);
    const first = await put(A.tokens.admin, a, A.coachId);
    const second = await put(A.tokens.admin, a, A.coachId);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(second.body.id).toBe(first.body.id);
    expect(await q('SELECT 1 FROM athlete_links WHERE athlete_id = $1', [a])).toHaveLength(1);
    expect(await q(`SELECT 1 FROM audit_log WHERE action = 'link.change' AND subject_user_id = $1`, [a])).toHaveLength(0);
  });

  it('trocas simultâneas: só 200 ou 409, nunca 500, e fica exatamente um vínculo ativo', async () => {
    for (let round = 0; round < 6; round++) {
      const a = await newAthlete(A, `Aluno Corrida ${round}`, A.coachId);
      const coaches = [A.ids.otherCoachId!, A.ids.adminCoachId!, A.coachId, A.ids.otherCoachId!];
      const res = await Promise.all(coaches.map((c) => put(A.tokens.admin, a, c)));
      for (const r of res) expect([200, 409], r.text).toContain(r.status);
      expect(await activeLinks(a), `rodada ${round}`).toHaveLength(1);
    }
  });

  /** Espera até alguma consulta ficar bloqueada por trava de linha (a requisição chegou na trava do treinador). */
  async function waitBlocked(): Promise<void> {
    for (let i = 0; i < 100; i++) {
      const r = await q(`SELECT 1 FROM pg_locks WHERE NOT granted`);
      if (r.length > 0) return;
      await new Promise((ok) => setTimeout(ok, 30));
    }
    throw new Error('nenhuma consulta ficou esperando a trava');
  }

  it('L-90: a troca espera a desativação do treinador (linha dele travada) e depois recusa com 422, sem vínculo', async () => {
    const coach = await newCoach(A, 'Treinador Desativando');
    const a = await newAthlete(A, 'Aluno Espera', A.coachId);
    const other = await connect(td.adminUrl);
    try {
      await other.query('BEGIN');
      await other.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [coach]); // desativação ainda não confirmada
      const pending = put(A.tokens.admin, a, coach);
      await waitBlocked();
      await other.query('COMMIT');
      const r = await pending;
      expect([r.status, r.body.error?.code]).toEqual([422, 'ROLE_INVALID']);
    } finally {
      await other.end();
    }
    expect((await activeLinks(a))[0].coach_id).toBe(A.coachId);
  });

  it('troca e desativação simultâneas: 200 só quando a desativação veio depois; 422 nunca deixa vínculo com o treinador', async () => {
    for (let round = 0; round < 8; round++) {
      const coach = await newCoach(A, `Treinador Corrida ${round}`);
      const a = await newAthlete(A, `Aluno Desativa ${round}`, A.coachId);
      const [sw, off] = await Promise.all([
        put(A.tokens.admin, a, coach),
        api<any>(app, 'PATCH', `/v1/team/users/${coach}`, { token: A.tokens.admin, body: { status: 'disabled' } }),
      ]);
      expect([200, 422], sw.text).toContain(sw.status);
      expect(off.status, off.text).toBe(200);
      const linked = (await activeLinks(a)).map((x) => x.coach_id);
      expect(linked, `rodada ${round}: swap ${sw.status}`).toEqual(sw.status === 200 ? [coach] : [A.coachId]);
    }
  });

  it('coachId inválido: aluno, administrador sem papel de treinador, desativado, outra equipe e inexistente dão 422', async () => {
    const a = await newAthlete(A, 'Aluno Invalido', A.coachId);
    const off = await newCoach(A, 'Treinador Desativado');
    await admin.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [off]);
    for (const [label, id] of [['aluno', A.athleteId], ['só administrador', A.adminId], ['desativado', off], ['outra equipe', B.coachId], ['inexistente', randomUUID()]] as const) {
      const r = await put(A.tokens.admin, a, id);
      expect([label, r.status, r.body.error?.code]).toEqual([label, 422, 'ROLE_INVALID']);
    }
    expect((await activeLinks(a))[0].coach_id).toBe(A.coachId);
  });

  it('athleteId que não é UUID dá 400; que não é aluno ou não existe dá 404; corpo inválido dá 400', async () => {
    expect((await put(A.tokens.admin, 'abc', A.coachId)).status).toBe(400);
    expect((await put(A.tokens.admin, A.coachId, A.coachId)).status).toBe(404);
    expect((await put(A.tokens.admin, randomUUID(), A.coachId)).status).toBe(404);
    expect((await put(A.tokens.admin, A.athleteId, 'nao-uuid')).status).toBe(400);
  });
});

describe('convite de aluno com treinador (critério do vínculo no aceite)', () => {
  async function inviteAthlete(email: string, coachId: string) {
    const r = await createInvite(app, A.tokens.admin, { email, roles: ATHLETE_ROLES, coachId });
    expect(r.status, r.text).toBe(201);
    return inviteTokenOf(mailsTo(mailDir, email).at(-1)!);
  }
  const accept = async (token: string, email: string) =>
    api<any>(app, 'POST', '/v1/auth/invites/accept', { body: acceptBody(token, { birthDate: await brasiliaDate(admin, '-30 years') }) }).then((r) => ({ r, email }));

  it('o aceite cria o vínculo na mesma transação, com created_by igual a quem convidou', async () => {
    const token = await inviteAthlete('aluno-vinc1@exemplo.test', A.ids.otherCoachId!);
    const { r } = await accept(token, 'aluno-vinc1@exemplo.test');
    expect(r.status, r.text).toBe(201);
    const u = (await q(`SELECT id FROM users WHERE email = 'aluno-vinc1@exemplo.test'`))[0].id;
    const l = await q('SELECT coach_id, created_by FROM athlete_links WHERE athlete_id = $1 AND ended_at IS NULL', [u]);
    expect(l).toEqual([{ coach_id: A.ids.otherCoachId, created_by: A.adminId }]);
  });

  it('se o vínculo falha de forma inesperada, o aceite inteiro é desfeito', async () => {
    const token = await inviteAthlete('aluno-vinc2@exemplo.test', A.coachId);
    const bus = app.get(InviteAcceptedBus) as any;
    const saved = bus.handlers;
    bus.handlers = [...saved, { handle: async () => { throw new Error('falha depois do vínculo'); } }];
    try {
      const { r } = await accept(token, 'aluno-vinc2@exemplo.test');
      expect(r.status).toBe(500);
    } finally {
      bus.handlers = saved;
    }
    expect(await q(`SELECT 1 FROM users WHERE email = 'aluno-vinc2@exemplo.test'`)).toHaveLength(0);
    expect(await q(`SELECT 1 FROM athlete_links l JOIN users u ON u.id = l.athlete_id WHERE u.email = 'aluno-vinc2@exemplo.test'`)).toHaveLength(0);
    expect((await accept(token, 'aluno-vinc2@exemplo.test')).r.status).toBe(201); // o convite continua usável
  });

  it('L-90: treinador que deixou de ser treinador ativo antes do aceite: o aluno entra sem vínculo', async () => {
    const coach = await newCoach(A, 'Treinador Que Saiu');
    const token = await inviteAthlete('aluno-vinc3@exemplo.test', coach);
    await admin.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [coach]);
    const { r } = await accept(token, 'aluno-vinc3@exemplo.test');
    expect(r.status, r.text).toBe(201);
    const u = (await q(`SELECT id FROM users WHERE email = 'aluno-vinc3@exemplo.test'`))[0].id;
    expect(await activeLinks(u)).toHaveLength(0);
  });

  it('L-90: o aceite espera a desativação do treinador em andamento e entra sem vínculo', async () => {
    const coach = await newCoach(A, 'Treinador Saindo');
    const email = 'aluno-espera@exemplo.test';
    const token = await inviteAthlete(email, coach);
    const other = await connect(td.adminUrl);
    try {
      await other.query('BEGIN');
      await other.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [coach]);
      const pending = accept(token, email);
      for (let i = 0; i < 100; i++) {
        if ((await q(`SELECT 1 FROM pg_locks WHERE NOT granted`)).length > 0) break;
        await new Promise((ok) => setTimeout(ok, 30));
      }
      await other.query('COMMIT');
      const { r } = await pending;
      expect(r.status, r.text).toBe(201);
    } finally {
      await other.end();
    }
    const u = (await q('SELECT id FROM users WHERE email = $1', [email]))[0].id;
    expect(await activeLinks(u)).toHaveLength(0);
  });
});

describe('rota 27: lista de alunos', () => {
  let coach3: string;
  const names = ['Ana Exemplo', 'ana exemplo', 'Álvaro Exemplo', 'Bruno 100% Exemplo', 'Bruno 100X Exemplo', 'Carla_Exemplo', 'CarlaXExemplo', 'Dora\\Exemplo'];
  const ids: Record<string, string> = {};
  beforeAll(async () => {
    coach3 = await newCoach(B, 'Treinador B Tres');
    for (const [i, n] of names.entries()) ids[n] = await newAthlete(B, n, i % 2 === 0 ? B.coachId : coach3);
    for (const n of ['Gêmeo Exemplo', 'GÊMEO EXEMPLO', 'gêmeo exemplo', 'Gêmeo Exemplo']) await newAthlete(B, n, B.coachId); // nomes iguais, que terminam em páginas diferentes
    await newAthlete(B, 'Desativado Exemplo', B.coachId, 'disabled');
  });
  const all = async (token: string, qs = ''): Promise<any[]> => {
    const out: any[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 40; i++) {
      const r: any = await list(token, `?limit=2${qs}${cursor ? `&cursor=${cursor}` : ''}`);
      expect(r.status, r.text).toBe(200);
      out.push(...r.body.items);
      cursor = r.body.nextCursor;
      if (!cursor) return out;
    }
    throw new Error('paginação não termina');
  };

  it('administrador vê todos (também o que acumula treinador); o treinador vê só os seus; aluno recebe 403', async () => {
    const adm = await all(B.tokens.admin);
    expect(adm.map((x) => x.name)).toEqual(expect.arrayContaining(names));
    const admCoach = await all(B.ids.adminCoachToken!);
    expect(admCoach.length).toBe(adm.length);
    const mine = await all(B.tokens.coach);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.length).toBeLessThan(adm.length);
    expect(mine.every((x) => x.coach?.id === B.coachId)).toBe(true);
    const other = await all(B.ids.otherCoachToken!);
    expect(other.filter((x) => names.includes(x.name))).toHaveLength(0);
    expect((await list(B.tokens.athlete)).status).toBe(403);
    expect((await list(B.tokens.admin).then((r) => Object.keys(r.body.items[0]).sort()))).toEqual(['coach', 'email', 'id', 'name', 'status']);
  });

  it('não vaza alunos de outra equipe', async () => {
    const a = await all(A.tokens.admin);
    expect(a.some((x) => names.includes(x.name))).toBe(false);
  });

  it('paginação com limit=2 não repete nem pula, com nomes iguais, acentos e maiúsculas', async () => {
    const got = await all(B.tokens.admin);
    const ids2 = got.map((x) => x.id);
    expect(new Set(ids2).size).toBe(ids2.length);
    const expected = await q(`SELECT id FROM users WHERE tenant_id = $1 AND is_athlete AND status = 'active' ORDER BY lower(name), id`, [B.tenantId]);
    expect(ids2).toEqual(expected.map((x) => x.id));
  });

  it('a primeira página traz nextCursor quando há mais; a última traz nulo', async () => {
    const r = await list(B.tokens.admin, '?limit=2');
    expect(r.body.items).toHaveLength(2);
    expect(typeof r.body.nextCursor).toBe('string');
    const last = await list(B.tokens.admin, '?limit=100');
    expect(last.body.nextCursor).toBeNull();
  });

  it('%, _ e \\ na busca são texto comum', async () => {
    const find = async (term: string) => (await list(B.tokens.admin, `?q=${encodeURIComponent(term)}`)).body.items.map((x: any) => x.name).sort();
    expect(await find('100%')).toEqual(['Bruno 100% Exemplo']);
    expect(await find('a_E')).toEqual(['Carla_Exemplo']);
    expect(await find('a\\X')).toEqual([]);
    expect(await find('Dora\\')).toEqual(['Dora\\Exemplo']);
    expect(await find('%')).toEqual(['Bruno 100% Exemplo']);
    expect(await find('_')).toEqual(['Carla_Exemplo']);
    expect((await find('ANA')).length).toBe(2);
  });

  it('status=disabled lista só desativados; cursor que não decodifica dá 400', async () => {
    const r = await list(B.tokens.admin, '?status=disabled');
    expect(r.body.items.map((x: any) => x.name)).toEqual(['Desativado Exemplo']);
    for (const c of ['lixo', Buffer.from('{"name":1}').toString('base64url'), Buffer.from('nao json').toString('base64url')]) {
      const bad = await list(B.tokens.admin, `?cursor=${c}`);
      expect([bad.status, bad.body.error.code]).toEqual([400, 'VALIDATION_FAILED']);
    }
  });
});

describe('rota 28: resumo', () => {
  it('treinador vinculado, administrador e o próprio aluno (me) veem; ficha traz treinador e consents', async () => {
    const own = await summary(A.tokens.athlete, 'me');
    expect(own.status, own.text).toBe(200);
    expect(own.body).toMatchObject({ id: A.athleteId, status: 'active', consents: expect.any(Array), coach: { id: A.coachId } });
    expect(own.body.consents).toHaveLength(6); // as seis autorizações (HIST-ET-010)
    expect((await summary(A.tokens.coach, A.athleteId)).status).toBe(200);
    expect((await summary(A.tokens.admin, A.athleteId)).status).toBe(200);
    expect((await summary(A.tokens.athlete, A.athleteId)).status).toBe(200);
  });
  it('treinador sem vínculo e aluno de outro aluno recebem 403; me de quem não é aluno e id que não é UUID dão 404', async () => {
    const other = await newAthlete(A, 'Aluno Alheio', A.coachId);
    expect((await summary(A.ids.otherCoachToken!, A.athleteId)).status).toBe(403);
    expect((await summary(A.tokens.athlete, other)).status).toBe(403);
    expect((await summary(A.tokens.coach, 'me')).status).toBe(404);
    expect((await summary(A.tokens.admin, 'nao-e-uuid')).status).toBe(404);
  });
});
