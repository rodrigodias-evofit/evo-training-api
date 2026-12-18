// HIST-ET-011, critério 1: restrições das quatro tabelas da ficha. Cada linha de teste cria o aluno que precisa.
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { REGIONS } from '../../src/method/index.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';

let td: TestDatabase;
let admin: pg.Client;
let A: TeamSeed;
let B: TeamSeed;
let baseExercise: string;
let teamBExercise: string;

const mkAthlete = async (team: TeamSeed = A): Promise<string> => {
  const id = randomUUID();
  await admin.query(`INSERT INTO users (id, tenant_id, email, name, password_hash, is_athlete, birth_date) VALUES ($1, $2, $3, 'Aluno Exemplo', 'x', true, '1990-01-01')`, [id, team.tenantId, `${id}@exemplo.test`]);
  return id;
};
const profile = async (set: string, value: unknown) => {
  const id = await mkAthlete();
  return admin.query(`INSERT INTO athlete_profiles (tenant_id, athlete_id, ${set}) VALUES ($1, $2, $3)`, [A.tenantId, id, value]);
};
const mark = async (kg: string | number, o: { athlete?: string; exercise?: string; day?: string; team?: TeamSeed } = {}) =>
  admin.query(`INSERT INTO athlete_marks (tenant_id, athlete_id, exercise_id, one_rm_kg, measured_on, source) VALUES ($1, $2, $3, $4, $5, 'tested')`, [
    (o.team ?? A).tenantId, o.athlete ?? (await mkAthlete()), o.exercise ?? A.ids.exerciseId, kg, o.day ?? '2027-01-05',
  ]);
const injury = (athlete: string, o: { region?: string | null; pattern?: string | null; status?: string; started?: string; closed?: string | null; team?: TeamSeed } = {}) =>
  admin.query(`INSERT INTO injuries (tenant_id, athlete_id, region, pattern_code, status, started_on, closed_on, recorded_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [
    (o.team ?? A).tenantId, athlete, o.region === undefined ? 'knee' : o.region, o.pattern ?? null, o.status ?? 'active', o.started ?? '2027-01-05', o.closed ?? null, (o.team ?? A).coachId,
  ]);

beforeAll(async () => {
  td = await createTestDatabase('athschema');
  admin = await connect(td.adminUrl);
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
  baseExercise = (await admin.query(`INSERT INTO exercises (tenant_id, slug, name_pt, name_key, pattern_code, kind, video_query, stress_regions) VALUES (NULL, 'base_marca', 'Base', 'base marca', 'squat', 'strength', 'base marca execucao', ARRAY['knee']) RETURNING id`)).rows[0].id;
  teamBExercise = B.ids.exerciseId!;
});
afterAll(async () => {
  await admin?.end();
  await td?.drop();
});

describe('athlete_profiles', () => {
  it('recusa goal e level desconhecidos', async () => {
    await expect(profile('goal', 'forca')).rejects.toThrow(/check/);
    await expect(profile('level', 'mestre')).rejects.toThrow(/check/);
  });
  it('recusa days_per_week 0 e 8 e aceita 1 e 7', async () => {
    for (const v of [0, 8]) await expect(profile('days_per_week', v)).rejects.toThrow(/check/);
    for (const v of [1, 7]) await profile('days_per_week', v);
  });
  it('recusa minutes_per_session 19 e 181 e aceita 20 e 180', async () => {
    for (const v of [19, 181]) await expect(profile('minutes_per_session', v)).rejects.toThrow(/check/);
    for (const v of [20, 180]) await profile('minutes_per_session', v);
  });
  it('aceita todos os valores válidos de goal e level, e show_on_board começa desligado', async () => {
    for (const g of ['strength', 'hypertrophy', 'conditioning', 'weight_loss', 'general']) await profile('goal', g);
    for (const l of ['beginner', 'intermediate', 'advanced']) await profile('level', l);
    const id = await mkAthlete();
    await admin.query('INSERT INTO athlete_profiles (tenant_id, athlete_id) VALUES ($1, $2)', [A.tenantId, id]);
    expect((await admin.query('SELECT show_on_board FROM athlete_profiles WHERE athlete_id = $1', [id])).rows[0].show_on_board).toBe(false);
  });
  it('um aluno não tem duas linhas de perfil', async () => {
    const id = await mkAthlete();
    await admin.query('INSERT INTO athlete_profiles (tenant_id, athlete_id) VALUES ($1, $2)', [A.tenantId, id]);
    await expect(admin.query('INSERT INTO athlete_profiles (tenant_id, athlete_id) VALUES ($1, $2)', [A.tenantId, id])).rejects.toThrow(/athlete_profiles_athlete_uq/);
  });
  it('a chave composta recusa athlete_id de outra equipe', async () => {
    const other = await mkAthlete(B);
    await expect(admin.query('INSERT INTO athlete_profiles (tenant_id, athlete_id) VALUES ($1, $2)', [A.tenantId, other])).rejects.toThrow(/athlete_profiles_athlete_fk/);
  });
  it('athlete_equipment recusa código desconhecido e aluno de outra equipe', async () => {
    const id = await mkAthlete();
    await expect(admin.query(`INSERT INTO athlete_equipment (tenant_id, athlete_id, equipment_code) VALUES ($1, $2, 'nao_existe')`, [A.tenantId, id])).rejects.toThrow(/equipment_code_fkey/);
    await admin.query(`INSERT INTO athlete_equipment (tenant_id, athlete_id, equipment_code) VALUES ($1, $2, 'band')`, [A.tenantId, id]);
    await expect(admin.query(`INSERT INTO athlete_equipment (tenant_id, athlete_id, equipment_code) VALUES ($1, $2, 'band')`, [A.tenantId, id])).rejects.toThrow(/athlete_equipment_pkey/);
    const other = await mkAthlete(B);
    await expect(admin.query(`INSERT INTO athlete_equipment (tenant_id, athlete_id, equipment_code) VALUES ($1, $2, 'band')`, [A.tenantId, other])).rejects.toThrow(/athlete_equipment_athlete_fk/);
  });
});

describe('athlete_marks', () => {
  it('recusa 0, -1 e 999,01; aceita 0,01 e 999,00', async () => {
    for (const v of ['0', '-1', '999.01']) await expect(mark(v)).rejects.toThrow(/check/);
    await mark('0.01');
    await mark('999.00');
  });
  it('repete (aluno, exercício, data) só por ON CONFLICT', async () => {
    const athlete = await mkAthlete();
    await mark(100, { athlete });
    await expect(mark(110, { athlete })).rejects.toThrow(/athlete_marks_uq/);
    await admin.query(
      `INSERT INTO athlete_marks (tenant_id, athlete_id, exercise_id, one_rm_kg, measured_on, source) VALUES ($1, $2, $3, 120, '2027-01-05', 'estimated')
       ON CONFLICT (athlete_id, exercise_id, measured_on) DO UPDATE SET one_rm_kg = EXCLUDED.one_rm_kg, source = EXCLUDED.source`, [A.tenantId, athlete, A.ids.exerciseId]);
    const r = await admin.query('SELECT one_rm_kg::float AS kg, source FROM athlete_marks WHERE athlete_id = $1', [athlete]);
    expect(r.rows).toEqual([{ kg: 120, source: 'estimated' }]);
    await mark(100, { athlete, day: '2027-01-06' }); // outra data: outra linha
  });
  it('recusa origem desconhecida', async () => {
    await expect(admin.query(`INSERT INTO athlete_marks (tenant_id, athlete_id, exercise_id, one_rm_kg, measured_on, source) VALUES ($1, $2, $3, 50, '2027-01-05', 'chute')`, [A.tenantId, await mkAthlete(), A.ids.exerciseId])).rejects.toThrow(/check/);
  });
  it('o gatilho recusa exercício privado de outra equipe e aceita o da base e o da própria equipe', async () => {
    await expect(mark(100, { exercise: teamBExercise })).rejects.toThrow(/exercício de outra equipe/);
    await mark(100, { exercise: baseExercise });
    await mark(100, { exercise: A.ids.exerciseId });
  });
  it('a chave composta recusa athlete_id de outra equipe', async () => {
    await expect(mark(100, { athlete: await mkAthlete(B) })).rejects.toThrow(/athlete_marks_athlete_fk/);
  });
  it('exercício inexistente falha', async () => {
    await expect(mark(100, { exercise: randomUUID() })).rejects.toThrow(/exercício inexistente|foreign key/);
  });
});

describe('injuries', () => {
  it('ativa com closed_on, encerrada sem closed_on e closed_on anterior a started_on falham', async () => {
    const a = await mkAthlete();
    await expect(injury(a, { status: 'active', closed: '2027-02-01' })).rejects.toThrow(/injuries_status_dates_chk/);
    await expect(injury(a, { status: 'closed', closed: null })).rejects.toThrow(/injuries_status_dates_chk/);
    await expect(injury(a, { status: 'closed', started: '2027-02-01', closed: '2027-01-31' })).rejects.toThrow(/injuries_status_dates_chk/);
    await injury(a, { status: 'closed', started: '2027-02-01', closed: '2027-02-01' }); // mesmo dia vale
  });
  it('region nula ou fora dos 9 valores falha; pattern_code nulo passa; status desconhecido falha', async () => {
    const a = await mkAthlete();
    await expect(injury(a, { region: null })).rejects.toThrow(/null value|not-null/);
    await expect(injury(a, { region: 'cabeca' })).rejects.toThrow(/check/);
    await expect(injury(a, { status: 'pausada' })).rejects.toThrow(/check/);
    await injury(a, { region: 'knee', pattern: null });
    await expect(injury(await mkAthlete(), { region: 'knee', pattern: 'nao_existe' })).rejects.toThrow(/pattern_code_fkey/);
  });
  it('REGIONS de src/method é o mesmo conjunto do CHECK de injuries.region', async () => {
    const def = (await admin.query(`SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conrelid = 'injuries'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%region%'`)).rows[0].d as string;
    const inCheck = [...def.matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]!).sort();
    expect(inCheck).toEqual([...REGIONS].sort());
  });
  it('duas lesões ativas na mesma região e no mesmo padrão (ou ambas sem padrão) falham; regiões iguais com padrões diferentes passam', async () => {
    const a = await mkAthlete();
    await injury(a, { region: 'knee' });
    await expect(injury(a, { region: 'knee' })).rejects.toThrow(/injuries_one_active_per_region_uq/);
    await injury(a, { region: 'shoulder', pattern: 'squat' });
    await expect(injury(a, { region: 'shoulder', pattern: 'squat' })).rejects.toThrow(/injuries_one_active_per_region_uq/);
    await injury(a, { region: 'shoulder', pattern: 'hinge' }); // padrão diferente
    await injury(a, { region: 'shoulder', pattern: null }); // sem padrão é outro caso
    await injury(a, { region: 'knee', status: 'closed', closed: '2027-01-06' }); // encerrada não conta
    await injury(await mkAthlete(), { region: 'knee' }); // outro aluno
  });
  it('a chave composta recusa athlete_id e recorded_by de outra equipe', async () => {
    const a = await mkAthlete();
    await expect(injury(await mkAthlete(B), { team: A })).rejects.toThrow(/injuries_athlete_fk/);
    await expect(admin.query(`INSERT INTO injuries (tenant_id, athlete_id, region, status, started_on, recorded_by) VALUES ($1, $2, 'knee', 'active', '2027-01-05', $3)`, [A.tenantId, a, B.coachId])).rejects.toThrow(/injuries_recorded_by_fk/);
  });
  it('note_enc (nota cifrada, migração 031) aceita de 31 a 1231 bytes: 300 caracteres de até 4 bytes mais 31 do formato', async () => {
    const a = await mkAthlete();
    const ins = (bytes: number, region: string) => admin.query(`INSERT INTO injuries (tenant_id, athlete_id, region, note_enc, status, started_on, recorded_by) VALUES ($1, $2, $3, $4, 'active', '2027-01-05', $5)`, [A.tenantId, a, region, Buffer.alloc(bytes, 1), A.coachId]);
    await ins(1231, 'knee');
    await ins(31, 'shoulder');
    await expect(ins(1232, 'hip')).rejects.toThrow(/injuries_note_enc_len/);
    await expect(ins(30, 'neck')).rejects.toThrow(/injuries_note_enc_len/);
  });
});
