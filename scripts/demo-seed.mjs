#!/usr/bin/env node
// Dados de demonstração: 3 meses de musculação do "Aluno Exemplo" (equipe A), para apresentar o aplicativo e a web.
// Uso, com a pilha de pé e a semente feita: node scripts/e2e-stack.mjs up && node scripts/e2e-seed.mjs && node scripts/demo-seed.mjs
// Só roda no banco da pilha de ponta a ponta (evo_e2e). Nunca em produção.
//
// Grava, como evo_migrator:
//   - as autorizações `health` e `health_diary` do aluno (o treinador só vê treino e medidas com elas);
//   - 13 semanas publicadas até a semana atual e a semana seguinte, 5 dias cada, com fases (base, progressão, descarga e pico);
//   - as sessões e as séries feitas, com a carga calculada do 1RM da época, alguma falta e alguma repetição a menos;
//   - marcas de 1RM em três datas, peso e cintura semanais, e um aviso de dor ainda não visto pelo treinador.
// Nenhum texto de saúde é gravado (as notas cifradas ficam vazias). Os números saem de um sorteio com semente fixa:
// rodar de novo num banco novo dá os mesmos dados.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { buildUrls, readSecrets } from './lib/env.mjs';

const root = resolve(new URL('..', import.meta.url).pathname);
const STACK = join(root, 'test', 'e2e', 'out', '.stack.json');
const fail = (msg) => { console.error(`demo-seed: ${msg}`); process.exit(1); };
if (!existsSync(STACK)) fail('pilha fora do ar: rode `node scripts/e2e-stack.mjs up` e `node scripts/e2e-seed.mjs` antes.');
const stack = JSON.parse(readFileSync(STACK, 'utf8'));
if (stack.db !== 'evo_e2e') fail(`banco inesperado (${stack.db}); este roteiro só grava no banco da pilha de ponta a ponta.`);

const WEEKS = 13; // semanas até a atual (cerca de 3 meses)
const TZ = '-03:00';

// Sorteio com semente fixa (mulberry32).
let seed = 20261218;
const rand = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (a, b) => a + rand() * (b - a);
const round = (kg, step = 2.5) => Math.round(kg / step) * step;

const day = (iso, plus) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + plus);
  return d.toISOString().slice(0, 10);
};
const todayIso = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const monday = (() => {
  const d = new Date(`${todayIso}T12:00:00Z`);
  return day(todayIso, -((d.getUTCDay() + 6) % 7));
})();
const firstMonday = day(monday, -7 * (WEEKS - 1));

// 1RM no começo, no meio e no fim do ciclo (o fim é a marca que a semente já gravou em 01/12).
const MARKS = {
  back_squat: [[firstMonday, 85], [day(firstMonday, 35), 92.5], ['2026-12-01', 100]],
  deadlift: [[firstMonday, 120], [day(firstMonday, 35), 130], ['2026-12-01', 140]],
  bench_press: [[firstMonday, 67.5], [day(firstMonday, 35), 72.5], ['2026-12-01', 80]],
};
const oneRmOn = (slug, iso) => {
  const pts = MARKS[slug];
  const t = (x) => Date.parse(`${x}T12:00:00Z`);
  if (t(iso) <= t(pts[0][0])) return pts[0][1];
  for (let i = 1; i < pts.length; i += 1) {
    if (t(iso) <= t(pts[i][0])) {
      const [a, b] = [pts[i - 1], pts[i]];
      return a[1] + ((b[1] - a[1]) * (t(iso) - t(a[0]))) / (t(b[0]) - t(a[0]));
    }
  }
  return pts.at(-1)[1] + 0.5 * ((t(iso) - t(pts.at(-1)[0])) / (7 * 864e5)); // depois da última marca, sobe devagar
};

// Fase e intenção de cada semana (1 = a mais antiga). A semana WEEKS é a atual; WEEKS + 1 é a seguinte.
const PHASES = [
  ['base', 'progredir'], ['base', 'progredir'], ['base', 'progredir'],
  ['progressao', 'progredir_carga_volume'], ['progressao', 'progredir_carga_volume'], ['progressao', 'progredir_carga_volume'],
  ['deload', 'deload'],
  ['progressao', 'progredir'], ['progressao', 'progredir'], ['progressao', 'progredir'],
  ['pico', 'pico'], ['pico', 'pico'],
  ['base', 'renovar'],
  ['progressao', 'progredir'],
];
// Exercício principal por fase: séries x repetições a uma % do 1RM.
const MAIN = { base: [4, 8, 67.5], progressao: [5, 5, 77.5], deload: [3, 5, 60], pico: [5, 3, 87.5] };

// O programa: 5 dias. Item = [slug, séries, repetições, carga]. Carga: 'main' (% do 1RM da fase), número (kg, sobe com as semanas) ou null (peso do corpo).
const PROGRAM = [
  { title: 'Inferiores A', main: 'back_squat', acc: [['romanian_deadlift', 3, 10, 50], ['dumbbell_walking_lunge', 3, 12, 14], ['hanging_knee_raise', 3, 12, null]] },
  { title: 'Superiores: empurrar', main: 'bench_press', acc: [['strict_press', 4, 8, 30], ['dumbbell_bench_press', 3, 10, 20], ['push_up', 3, 15, null]] },
  { title: 'Superiores: puxar', main: null, acc: [['bent_over_row', 4, 8, 50], ['chin_up', 4, 6, null], ['dumbbell_row', 3, 10, 24], ['band_face_pull', 3, 15, null]] },
  { title: 'Inferiores B', main: 'deadlift', acc: [['front_squat', 3, 6, 55], ['hip_thrust', 3, 10, 70], ['bulgarian_split_squat', 3, 10, 12]] },
  { title: 'Corpo todo', main: null, acc: [['push_press', 4, 6, 40], ['goblet_squat', 3, 12, 24], ['kettlebell_row', 3, 12, 20], ['farmer_carry', 3, 1, 24]] },
];

const s = readSecrets();
const c = new pg.Client({ connectionString: buildUrls(s, stack.db).MIGRATION_DATABASE_URL });
await c.connect();
const one = async (sql, args) => (await c.query(sql, args)).rows[0];

const athlete = await one(`SELECT id, tenant_id FROM users WHERE email = 'aluno@exemplo.test'`);
const coach = await one(`SELECT id FROM users WHERE email = 'treinador@exemplo.test'`);
if (!athlete || !coach) fail('semente não encontrada: rode `node scripts/e2e-seed.mjs` antes.');
const tenant = athlete.tenant_id;

// A carga por SQL pula a aprovação que normalmente enfileira o PDF. Após o commit, use a rota do treinador.
// Uma nova execução recupera pedidos interrompidos sem substituir arquivos ou duplicar trabalhos.
async function requestMissingPdfs() {
  const { rows } = await c.query(
    `SELECT v.id FROM week_versions v JOIN weeks w ON w.id = v.week_id
     WHERE w.athlete_id = $1 AND w.coach_id = $2 AND v.state = 'published'
       AND NOT EXISTS (SELECT 1 FROM pdf_artifacts a WHERE a.week_version_id = v.id)
     ORDER BY w.start_date DESC`, [athlete.id, coach.id],
  );
  if (!rows.length) return;
  const base = stack.apiUrl;
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw new Error('API de demonstração fora da pilha local.');
  async function post(path, body, headers = {}) {
    const response = await fetch(`${base}/v1/${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`Falha em ${path} (HTTP ${response.status}).`);
    return response;
  }
  const login = await post('auth/login', { email: 'treinador@exemplo.test', password: 'senha-de-teste-10', client: 'web' });
  const { token } = await login.json();
  const authorization = `Bearer ${token}`;
  try {
    for (const { id } of rows) {
      const response = await post(`week-versions/${id}/pdf`, {}, { authorization, 'idempotency-key': randomUUID() });
      await response.json();
    }
  } finally {
    await post('auth/logout', {}, { authorization });
  }
  console.log(`demo-seed: PDFs solicitados para ${rows.length} semanas.`);
}

if ((await one('SELECT count(*)::int AS n FROM weeks WHERE athlete_id = $1', [athlete.id])).n > 0) {
  console.log('demo-seed: o aluno de exemplo já tem semanas. Conferindo os PDFs.');
  try { await requestMissingPdfs(); } finally { await c.end(); }
  process.exit(0);
}
const ex = new Map((await c.query('SELECT id, slug FROM exercises WHERE tenant_id IS NULL AND archived_at IS NULL')).rows.map((r) => [r.slug, r.id]));
const exId = (slug) => ex.get(slug) ?? fail(`exercício ${slug} fora do catálogo`);

const at = (iso, hh, mm) => `${iso}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00${TZ}`;
const plusMin = (ts, min) => new Date(Date.parse(ts) + min * 60_000).toISOString();
const device = randomUUID();
const count = { weeks: 0, sessions: 0, sets: 0 };

await c.query('BEGIN');
try {
  // Autorizações: cada decisão fica depois da anterior do mesmo tipo (a tabela só aceita acréscimo).
  for (const kind of ['health', 'health_diary']) {
    await c.query(
      `INSERT INTO consents (tenant_id, athlete_id, kind, text_version, decision, decided_at)
       VALUES ($1, $2, $3, (SELECT max(version) FROM consent_texts WHERE kind = $3), 'granted',
               GREATEST(clock_timestamp(), COALESCE((SELECT max(decided_at) + interval '1 millisecond' FROM consents WHERE athlete_id = $2 AND kind = $3), '-infinity')))`,
      [tenant, athlete.id, kind],
    );
  }

  for (const [slug, pts] of Object.entries(MARKS)) {
    for (const [iso, kg] of pts.slice(0, 2)) {
      await c.query(`INSERT INTO athlete_marks (tenant_id, athlete_id, exercise_id, one_rm_kg, measured_on, source) VALUES ($1, $2, $3, $4, $5, $6)`, [
        tenant, athlete.id, exId(slug), kg, iso, iso === firstMonday ? 'tested' : 'estimated',
      ]);
    }
  }

  for (let w = 1; w <= WEEKS + 1; w += 1) {
    const start = day(firstMonday, 7 * (w - 1));
    const [phase, intent] = PHASES[w - 1];
    const [mSets, mReps, mPct] = MAIN[phase];
    const pct = phase === 'deload' ? mPct : mPct + (w % 3) * 2.5; // dentro da fase, a % sobe um pouco por semana
    const published = at(day(start, -2), 10, 0);
    const week = await one(`INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, $4) RETURNING id`, [tenant, athlete.id, coach.id, start]);
    const ver = await one(
      `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by, approved_by, approved_at, published_at, created_at)
       VALUES ($1, $2, 1, 'draft', $3, $4, 'manual', $5, 'method-v1', $6, $6, $7, $7, $8) RETURNING id`,
      [tenant, week.id, intent, phase, w === 1 ? 'empty' : 'previous', coach.id, published, plusMin(published, -90)],
    );
    count.weeks += 1;
    const items = []; // [dayIndex, itemId, slug, sets, reps, kg|null]
    for (const [i, d] of PROGRAM.entries()) {
      const dayRow = await one(`INSERT INTO week_days (tenant_id, version_id, day_index, title, parts) VALUES ($1, $2, $3, $4, 1) RETURNING id`, [tenant, ver.id, i + 1, d.title]);
      let pos = 0;
      if (d.main) {
        const b = await one(`INSERT INTO week_blocks (tenant_id, day_id, part, position, kind, title) VALUES ($1, $2, 1, $3, 'strength', 'Força') RETURNING id`, [tenant, dayRow.id, pos++]);
        const it = await one(
          `INSERT INTO week_items (tenant_id, block_id, position, exercise_id, sets, reps, load_kind, load_value, origin) VALUES ($1, $2, 0, $3, $4, $5, 'pct_1rm', $6, 'coach') RETURNING id`,
          [tenant, b.id, exId(d.main), mSets, mReps, pct],
        );
        items.push([i + 1, it.id, d.main, mSets, mReps, { pct }]);
      }
      const b = await one(`INSERT INTO week_blocks (tenant_id, day_id, part, position, kind, title) VALUES ($1, $2, 1, $3, 'accessory', 'Acessórios') RETURNING id`, [tenant, dayRow.id, pos++]);
      for (const [j, [slug, sets0, reps, kg0]] of d.acc.entries()) {
        const sets = phase === 'deload' ? Math.max(2, sets0 - 1) : sets0;
        const kg = kg0 === null ? null : round(kg0 * (phase === 'deload' ? 0.85 : 1 + 0.012 * (w - 1)), 2);
        const it = await one(
          `INSERT INTO week_items (tenant_id, block_id, position, exercise_id, sets, reps, load_kind, load_value, origin) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'coach') RETURNING id`,
          [tenant, b.id, j, exId(slug), sets, reps, kg === null ? 'none' : 'kg', kg],
        );
        items.push([i + 1, it.id, slug, sets, reps, kg === null ? null : { kg }]);
      }
    }
    await c.query(`UPDATE week_versions SET state = 'published' WHERE id = $1`, [ver.id]);

    // Sessões: semanas passadas com ~88% de presença; na semana atual, os dias antes de hoje. A semana seguinte fica sem sessão.
    if (w > WEEKS) continue;
    for (let dIdx = 1; dIdx <= PROGRAM.length; dIdx += 1) {
      const date = day(start, dIdx - 1);
      if (date >= todayIso) continue;
      if (w < WEEKS && rand() < 0.12) continue; // faltou
      const sid = randomUUID();
      const startTs = at(date, 18, Math.floor(pick(0, 50)));
      const minutes = Math.round(pick(52, 72));
      const rpe = Math.round(pick(phase === 'deload' ? 5 : 6.5, phase === 'pico' ? 9.5 : 8.5) * 2) / 2;
      await c.query(
        `INSERT INTO workout_sessions (id, tenant_id, athlete_id, week_version_id, day_index, device_id, started_at, finished_at, effort_rpe, received_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [sid, tenant, athlete.id, ver.id, dIdx, device, startTs, plusMin(startTs, minutes), rpe, plusMin(startTs, minutes + 2)],
      );
      count.sessions += 1;
      let minute = 8;
      let setNo = 0;
      for (const [dayIndex, itemId, slug, sets, reps, load] of items) {
        if (dayIndex !== dIdx) continue;
        const kg = load === null ? null : load.kg ?? round((oneRmOn(slug, date) * load.pct) / 100);
        for (let k = 1; k <= sets; k += 1) {
          setNo += 1;
          const short = k === sets && rand() < 0.18 ? 1 : 0; // última série com uma repetição a menos, às vezes
          const setRpe = Math.min(10, Math.round((pick(6.5, 8.5) + (k - 1) * 0.3 + (phase === 'pico' ? 0.7 : 0)) * 2) / 2);
          await c.query(
            `INSERT INTO workout_sets (id, tenant_id, athlete_id, session_id, week_item_id, exercise_id, set_no, load_kg, reps, rpe, done, performed_at, received_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, true, $11, $12)`,
            [randomUUID(), tenant, athlete.id, sid, itemId, exId(slug), setNo, kg, Math.max(1, reps - short), setRpe, plusMin(startTs, minute), plusMin(startTs, minutes + 2)],
          );
          count.sets += 1;
          minute += 3;
        }
      }
      // Um aviso de dor recente, sem texto, ainda não visto pelo treinador: o treinador vê o aviso na fila.
      if (w === WEEKS - 1 && dIdx === 4) {
        await c.query(`INSERT INTO pain_alerts (id, tenant_id, athlete_id, session_id, exercise_id, received_at) VALUES ($1, $2, $3, $4, $5, $6)`, [
          randomUUID(), tenant, athlete.id, sid, exId('deadlift'), plusMin(startTs, minutes + 2),
        ]);
      }
    }
  }

  // Peso e cintura toda segunda de manhã: o peso cai devagar e a cintura acompanha.
  for (let w = 0; w < WEEKS; w += 1) {
    const iso = day(firstMonday, 7 * w);
    const weight = Math.round((82.4 - w * 0.22 + pick(-0.4, 0.4)) * 10) / 10;
    const waist = Math.round((91 - w * 0.35 + pick(-0.5, 0.5)) * 10) / 10;
    await c.query(
      `INSERT INTO body_measurements (tenant_id, athlete_id, measured_on, weight_kg, waist_cm, created_at, received_at) VALUES ($1, $2, $3, $4, $5, $6, $6)`,
      [tenant, athlete.id, iso, weight, waist, at(iso, 7, 30)],
    );
  }
  await c.query('COMMIT');
} catch (e) {
  await c.query('ROLLBACK');
  await c.end();
  fail(e instanceof Error ? e.message : String(e));
}
try { await requestMissingPdfs(); } finally { await c.end(); }
console.log(`demo-seed: ok (${count.weeks} semanas de ${firstMonday} a ${day(monday, 7)}, ${count.sessions} sessões, ${count.sets} séries)`);
