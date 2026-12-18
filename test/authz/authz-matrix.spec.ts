/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Matriz rota x persona. Toda rota autenticada do contrato tem linha; rota nova sem linha reprova.
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newToken } from '../../src/platform/crypto/token.js';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { sealHealth } from '../support/health-text.js';
import { grantConsent, seedFull, type TeamSeed } from '../support/seed-full.js';
import { newMailDir } from '../support/team-flows.js';
import { PERSONAS, pendingS2, pendingS3, pendingS4, pendingS5, pendingS6, pendingUntil007, routeCases, type Persona, type World } from './matrix.js';

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
let B: TeamSeed;
let world: World;
let weekSeq = 0;

const userOf = (p: Persona): { team: TeamSeed; id: string; token: string } | null => {
  switch (p) {
    case 'anon': return null;
    case 'admin': return { team: A, id: A.adminId, token: A.tokens.admin };
    case 'coach': return { team: A, id: A.coachId, token: A.tokens.coach };
    case 'athlete': return { team: A, id: A.athleteId, token: A.tokens.athlete };
    case 'adminCoach': return { team: A, id: A.ids.adminCoachId!, token: A.ids.adminCoachToken! };
    case 'otherCoach': return { team: A, id: A.ids.otherCoachId!, token: A.ids.otherCoachToken! };
    case 'otherTeamAdmin': return { team: B, id: B.adminId, token: B.tokens.admin };
  }
};

beforeAll(async () => {
  td = await createTestDatabase('authzmx');
  admin = await connect(td.adminUrl);
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl, mailDir: newMailDir() });
  world = {
    teamAId: A.tenantId,
    athleteId: A.athleteId,
    coachId: A.coachId,
    async freshToken(p) {
      const u = userOf(p)!;
      const roles = (await admin.query('SELECT is_admin, is_coach, is_athlete, birth_date FROM users WHERE id = $1', [u.id])).rows[0];
      const id = randomUUID();
      await admin.query(
        `INSERT INTO users (id, tenant_id, email, name, password_hash, is_admin, is_coach, is_athlete, birth_date) VALUES ($1, $2, $3, 'Pessoa Matriz', 'x', $4, $5, $6, $7)`,
        [id, u.team.tenantId, `${id}@exemplo.test`, roles.is_admin, roles.is_coach, roles.is_athlete, roles.birth_date],
      );
      const { token, hash } = newToken(u.team.tenantId);
      await admin.query(`INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at) VALUES ($1, $2, $3, 'web', now() + interval '1 day')`, [u.team.tenantId, id, hash]);
      return token;
    },
    exerciseId: A.ids.exerciseId!,
    async newExercise() {
      const id = randomUUID();
      await admin.query(
        `INSERT INTO exercises (id, tenant_id, slug, name_pt, name_key, pattern_code, kind, video_query, stress_regions) VALUES ($1, $2, $3::text, $3::text, $3::text, 'core', 'accessory', 'matriz execucao', ARRAY['lower_back'])`,
        [id, A.tenantId, `m_${id.replace(/-/g, '').slice(0, 20)}`],
      );
      return id;
    },
    async healthAthlete(withInjury = false) {
      const id = randomUUID();
      await admin.query(`INSERT INTO users (id, tenant_id, email, name, password_hash, is_athlete, birth_date) VALUES ($1, $2, $3, 'Aluno Matriz Saude', 'x', true, '1990-01-01')`, [id, A.tenantId, `${id}@exemplo.test`]);
      await admin.query('INSERT INTO athlete_links (tenant_id, athlete_id, coach_id, created_by) VALUES ($1, $2, $3, $4)', [A.tenantId, id, A.coachId, A.adminId]);
      await grantConsent(admin, A.tenantId, id, 'health');
      const { token, hash } = newToken(A.tenantId);
      await admin.query(`INSERT INTO sessions (tenant_id, user_id, token_hash, client, expires_at) VALUES ($1, $2, $3, 'web', now() + interval '1 day')`, [A.tenantId, id, hash]);
      let injuryId: string | null = null;
      if (withInjury) {
        injuryId = (await admin.query(`INSERT INTO injuries (tenant_id, athlete_id, region, status, started_on, recorded_by) VALUES ($1, $2, 'knee', 'active', '2026-01-05', $3) RETURNING id`, [A.tenantId, id, A.coachId])).rows[0].id as string;
      }
      return { id, token, injuryId };
    },
    async completeProfile() {
      await admin.query(
        `INSERT INTO athlete_profiles (tenant_id, athlete_id, goal, level, days_per_week, minutes_per_session, updated_by) VALUES ($1, $2, 'general', 'beginner', 3, 60, $3)
         ON CONFLICT (athlete_id) DO UPDATE SET goal = 'general', level = 'beginner', days_per_week = 3, minutes_per_session = 60`,
        [A.tenantId, A.athleteId, A.coachId],
      );
    },
    async newWeek(state) {
      const n = weekSeq++;
      const start = new Date(Date.UTC(2030, 0, 1 + n * 14)).toISOString().slice(0, 10);
      const weekId = (await admin.query('INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, $4) RETURNING id', [A.tenantId, A.athleteId, A.coachId, start])).rows[0].id as string;
      const published = state === 'published';
      const versionId = (await admin.query(
        `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by, approved_by, approved_at, published_at)
         VALUES ($1, $2, 1, $3, 'progredir', 'base', 'manual', 'empty', 'method-v1', $4, $5, $6, $6) RETURNING id`,
        [A.tenantId, weekId, state, A.coachId, published ? A.adminId : null, published ? new Date() : null],
      )).rows[0].id as string;
      return { weekId, versionId };
    },
    sessionId: A.ids.workoutSessionId!,
    async newPainAlert() {
      const a = await world.healthAthlete();
      const session = (await admin.query(
        `INSERT INTO workout_sessions (id, tenant_id, athlete_id, week_version_id, day_index, device_id, started_at) VALUES ($1, $2, $3, $4, 1, $5, now()) RETURNING id`,
        [randomUUID(), A.tenantId, a.id, A.ids.weekVersionId, randomUUID()],
      )).rows[0].id as string;
      const alertId = randomUUID();
      return (await admin.query(
        `INSERT INTO pain_alerts (id, tenant_id, athlete_id, session_id, exercise_id, note_enc) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [alertId, A.tenantId, a.id, session, A.ids.exerciseId, sealHealth('pain_alerts', A.tenantId, alertId, 'Dor de exemplo')],
      )).rows[0].id as string;
    },
    async newAthlete() {
      const id = randomUUID();
      await admin.query(`INSERT INTO users (id, tenant_id, email, name, password_hash, is_athlete, birth_date) VALUES ($1, $2, $3, 'Aluno Matriz', 'x', true, '1990-01-01')`, [id, A.tenantId, `${id}@exemplo.test`]);
      return id;
    },
  };
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

describe('cobertura da matriz', () => {
  const contract = JSON.parse(readFileSync(new URL('../../contract/openapi.json', import.meta.url), 'utf8')) as {
    paths: Record<string, Record<string, { security?: unknown[] }>>;
  };
  const authenticated = Object.entries(contract.paths).flatMap(([path, ops]) =>
    Object.entries(ops).filter(([, op]) => Array.isArray(op.security) && op.security.length > 0).map(([m]) => `${m.toUpperCase()} ${path}`),
  );

  it('toda rota autenticada do contrato tem linha na matriz ou está na lista pendente', () => {
    const covered = new Set([...routeCases.map((r) => r.contract), ...pendingUntil007.map((r) => r.contract), ...pendingS2, ...pendingS3, ...pendingS4, ...pendingS5.map((r) => r.contract), ...pendingS6.map((r) => r.contract)]);
    expect(pendingS2.filter((k) => !authenticated.includes(k) || routeCases.some((c) => c.contract === k))).toEqual([]);
    expect(pendingS3.filter((k) => !authenticated.includes(k) || routeCases.some((c) => c.contract === k))).toEqual([]);
    expect(pendingS4.filter((k) => !authenticated.includes(k) || routeCases.some((c) => c.contract === k))).toEqual([]);
    expect(pendingS5.filter((r) => !authenticated.includes(r.contract) || routeCases.some((c) => c.contract === r.contract))).toEqual([]);
    expect(new Set(pendingS5.map((r) => r.contract)).size, 'rota repetida na pendingS5').toBe(pendingS5.length);
    expect(pendingS6.filter((r) => !authenticated.includes(r.contract) || routeCases.some((c) => c.contract === r.contract))).toEqual([]);
    expect(new Set(pendingS6.map((r) => r.contract)).size, 'rota repetida na pendingS6').toBe(pendingS6.length);
    expect(authenticated.filter((k) => !covered.has(k))).toEqual([]);
  });
  it('toda linha da matriz existe no contrato e a lista pendente não repete linha da matriz', () => {
    expect(routeCases.map((r) => r.contract).filter((k) => !authenticated.includes(k))).toEqual([]);
    expect(pendingUntil007.map((r) => r.contract).filter((k) => !authenticated.includes(k))).toEqual([]);
    expect(pendingUntil007.filter((r) => routeCases.some((c) => c.contract === r.contract))).toEqual([]);
    expect(pendingUntil007.length).toBeLessThanOrEqual(2); // lista curta: some quando a 007 entrar
  });
  it('as linhas cobrem todas as personas', () => {
    for (const r of routeCases) expect(Object.keys(r.expect).sort(), r.contract).toEqual([...PERSONAS].sort());
  });
  for (const r of pendingUntil007) {
    it(`pendente ${r.contract} ainda responde 501 (se mudar, mova para a matriz)`, async () => {
      const res = await api<{ error: { code: string } }>(app, r.method, r.path, { token: userOf(r.as)!.token });
      expect([res.status, res.body.error.code]).toEqual([501, 'NOT_IMPLEMENTED']);
    });
  }
  for (const r of pendingS5) {
    it(`pendente do sprint 5 (rota ${r.n}) ${r.contract} ainda responde 501 (se mudar, mova para a matriz)`, async () => {
      const res = await api<{ error: { code: string } }>(app, r.method, r.path, { token: userOf(r.as)!.token, body: r.body, headers: r.headers });
      expect([res.status, res.body.error?.code], res.text).toEqual([501, 'NOT_IMPLEMENTED']);
      const anon = await api<{ error: { code: string } }>(app, r.method, r.path, { body: r.body, headers: r.headers });
      expect(anon.status, 'sem token: 401 antes do 501').toBe(401);
    });
  }
  for (const r of pendingS6) {
    it(`pendente do sprint 6 (rota ${r.n}) ${r.contract} ainda responde 501 (se mudar, mova para a matriz)`, async () => {
      const res = await api<{ error: { code: string } }>(app, r.method, r.path, { token: userOf(r.as)!.token, body: r.body, headers: r.headers });
      expect([res.status, res.body.error?.code], res.text).toEqual([501, 'NOT_IMPLEMENTED']);
      const anon = await api<{ error: { code: string } }>(app, r.method, r.path, { body: r.body, headers: r.headers });
      expect(anon.status, 'sem token: 401 antes do 501').toBe(401);
    });
  }
});

describe('matriz rota x persona', () => {
  for (const row of routeCases) {
    describe(`rota ${row.n} ${row.contract}`, () => {
      it.each(PERSONAS.map((p) => [p, row.expect[p]] as const))('%s recebe %i', async (persona, status) => {
        const req = await row.build(world, persona);
        const u = userOf(persona);
        const res = await api<any>(app, row.method, req.path, { token: persona === 'anon' ? undefined : (req.token ?? u!.token), body: req.body, headers: req.headers });
        expect(res.status, `${persona}: ${res.text}`).toBe(status);
        if (status >= 400) expect(res.body.error.code).toMatch(/^[A-Z0-9_]+$/);
      });
    });
  }
});

describe('a recusa por papel não muda nada no banco', () => {
  it('administrador e treinador negados na rota 23 não criam vínculo', async () => {
    const a = await world.newAthlete();
    for (const p of ['coach', 'athlete', 'otherCoach'] as Persona[]) {
      const r = await api(app, 'PUT', `/v1/team/athletes/${a}/coach`, { token: userOf(p)!.token, body: { coachId: A.coachId } });
      expect(r.status).toBe(403);
    }
    expect((await admin.query('SELECT 1 FROM athlete_links WHERE athlete_id = $1', [a])).rowCount).toBe(0);
  });
});
