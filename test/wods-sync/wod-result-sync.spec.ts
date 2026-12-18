/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-022, critérios 10 a 14b: a entidade `wod_result` da sincronização (rota 64).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONSENT_KINDS } from '../../src/modules/access/domain/consent-kind.js';
import { grantConsent } from '../support/seed-full.js';
import { newAthlete, type Person } from '../wods/support.js';
import { batch, buildWorld, mkWod, one, op, readyWod, resultRows, timeData, type World } from './support.js';

let w: World;
let me: Person;
let mate: Person; // outro aluno da mesma equipe
let wodId: string; // For Time, equipe inteira
const coach = () => w.A.tokens.coach;

beforeAll(async () => {
  w = await buildWorld('wodresult');
  me = await newAthlete(w.admin, w.A, 'Aluno Exemplo Um');
  mate = await newAthlete(w.admin, w.A, 'Aluno Exemplo Dois');
  wodId = await mkWod(w);
});
afterAll(async () => { await w?.close(); });

const rowsOf = (id: string) => resultRows(w, 'id = $1', [id]);

describe('critério 10: resultado novo e repetido', () => {
  it('um resultado: applied; o mesmo lote duas vezes: duplicate na segunda e uma linha só', async () => {
    const wod = await mkWod(w);
    const o = op(timeData(wod));
    const first = await one(w, o, me.token);
    expect(first).toMatchObject({ result: 'applied', serverRev: 1, action: 'remove' });
    expect(first).not.toHaveProperty('clamped');
    expect(await one(w, o, me.token)).toMatchObject({ result: 'duplicate', serverRev: 1, action: 'remove' });
    const rows = await resultRows(w, 'wod_id = $1', [wod]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: o.id, athlete_id: me.id, client_rev: 1, time_ms: 600000, scale: 'rx', result_kind: 'time', deleted_at: null });
    expect((await w.admin.query('SELECT performed_at FROM wod_results WHERE id = $1', [o.id])).rows[0].performed_at.toISOString()).toBe('2026-11-02T10:00:00.000Z');
  });
});

describe('critério 11: DUPLICATE_RESULT', () => {
  it('id novo para o mesmo aluno e o mesmo WOD com o primeiro ativo: DUPLICATE_RESULT; depois de apagar o primeiro, applied', async () => {
    const wod = await mkWod(w);
    const first = op(timeData(wod));
    expect((await one(w, first, me.token)).result).toBe('applied');
    const second = op(timeData(wod, { timeMs: 500_000 }));
    expect(await one(w, second, me.token)).toMatchObject({ result: 'rejected', code: 'DUPLICATE_RESULT', action: 'give_up' });
    expect(await rowsOf(second.id)).toHaveLength(0);
    expect(await one(w, op(null, { id: first.id, rev: 2, deleted: true }), me.token)).toMatchObject({ result: 'applied', serverRev: 2 });
    expect((await rowsOf(first.id))[0].deleted_at).not.toBeNull();
    expect(await one(w, op(timeData(wod, { timeMs: 500_000 }), { id: second.id }), me.token)).toMatchObject({ result: 'applied' });
    const active = await resultRows(w, 'wod_id = $1 AND deleted_at IS NULL', [wod]);
    expect(active.map((r) => [r.id, r.time_ms])).toEqual([[second.id, 500000]]);
  });
  it('outro aluno no mesmo WOD não é duplicata', async () => {
    const wod = await mkWod(w);
    expect((await one(w, op(timeData(wod)), me.token)).result).toBe('applied');
    expect((await one(w, op(timeData(wod)), mate.token)).result).toBe('applied');
  });
});

describe('critério 12: edição por rev', () => {
  it('rev 2 altera o tempo; reenviar rev 1 devolve stale e não volta o valor; rev 3 antes de 2 mantém o 3', async () => {
    const wod = await mkWod(w);
    const id = randomUUID();
    expect((await one(w, op(timeData(wod, { timeMs: 700_000 }), { id }), me.token)).result).toBe('applied');
    expect(await one(w, op(timeData(wod, { timeMs: 650_000 }), { id, rev: 2 }), me.token)).toMatchObject({ result: 'applied', serverRev: 2 });
    expect((await rowsOf(id))[0]).toMatchObject({ time_ms: 650000, client_rev: 2 });
    expect(await one(w, op(timeData(wod, { timeMs: 700_000 }), { id, rev: 1 }), me.token)).toMatchObject({ result: 'stale', serverRev: 2, action: 'remove' });
    expect((await rowsOf(id))[0]).toMatchObject({ time_ms: 650000, client_rev: 2 });
    // fora de ordem no mesmo lote: seq menor com rev 4, seq maior com rev 3
    const r = await batch(w, [op(timeData(wod, { timeMs: 600_000 }), { id, rev: 4 }), op(timeData(wod, { timeMs: 610_000 }), { id, rev: 3 })], me.token);
    expect(r.map((x) => [x.result, x.serverRev])).toEqual([['applied', 4], ['stale', 4]]);
    expect((await rowsOf(id))[0]).toMatchObject({ time_ms: 600000, client_rev: 4 });
  });
  it('a edição troca o tipo de resultado quando o formato aceita os dois (EMOM: carga ou rounds)', async () => {
    const emom = await mkWod(w, { over: { format: 'emom', formatParams: { minutes: 12, rounds: null, step: null, everyMin: null, times: null } } });
    const id = randomUUID();
    const load = { ...timeData(emom), resultKind: 'load', timeMs: null, loadKg: 82.5 };
    expect((await one(w, op(load, { id }), me.token)).result).toBe('applied');
    const rr = { ...timeData(emom), resultKind: 'rounds_reps', timeMs: null, rounds: 12, extraReps: 3 };
    expect((await one(w, op(rr, { id, rev: 2 }), me.token)).result).toBe('applied');
    expect((await rowsOf(id))[0]).toMatchObject({ result_kind: 'rounds_reps', rounds: 12, extra_reps: 3, load_kg: null });
  });
  it('apagar com rev menor que a do servidor: stale; apagar de novo: duplicate; apagar o que nunca chegou: duplicate', async () => {
    const wod = await mkWod(w);
    const id = randomUUID();
    await one(w, op(timeData(wod), { id }), me.token);
    await one(w, op(timeData(wod, { timeMs: 590_000 }), { id, rev: 3 }), me.token);
    expect(await one(w, op(null, { id, rev: 2, deleted: true }), me.token)).toMatchObject({ result: 'stale', serverRev: 3 });
    expect((await rowsOf(id))[0].deleted_at).toBeNull();
    expect(await one(w, op(null, { id, rev: 4, deleted: true }), me.token)).toMatchObject({ result: 'applied', serverRev: 4 });
    expect(await one(w, op(null, { id, rev: 4, deleted: true }), me.token)).toMatchObject({ result: 'duplicate', serverRev: 4 });
    expect(await one(w, op(timeData(wod), { id, rev: 5 }), me.token)).toMatchObject({ result: 'stale' }); // apagado vale: a edição não ressuscita
    expect((await rowsOf(id))[0]).toMatchObject({ client_rev: 4 });
    expect(await one(w, op(null, { rev: 1, deleted: true }), me.token)).toMatchObject({ result: 'duplicate', serverRev: 1 });
  });
});

describe('critério 13: recusas', () => {
  it('VALIDATION: tipo fora do formato, tempo 0, rounds 1000, carga -1, escala inválida, campo a mais e combinação errada', async () => {
    const amrap = await mkWod(w, { over: { format: 'amrap', formatParams: { minutes: 12, rounds: null, step: null, everyMin: null, times: null } } });
    const engine = await mkWod(w, { over: { format: 'engine', formatParams: { minutes: 20, rounds: null, step: null, everyMin: null, times: null } } });
    const bad: unknown[] = [
      timeData(amrap), // AMRAP aceita só rounds_reps
      timeData(engine), // recuperação não registra resultado
      { ...timeData(wodId), resultKind: 'rounds_reps', timeMs: null, rounds: 5, extraReps: 0 }, // For Time aceita só time
      timeData(wodId, { timeMs: 0 }),
      { ...timeData(amrap), resultKind: 'rounds_reps', timeMs: null, rounds: 1000, extraReps: 0 },
      { ...timeData(wodId), resultKind: 'load', timeMs: null, loadKg: -1 },
      timeData(wodId, { scale: 'elite' }),
      timeData(wodId, { athleteId: mate.id }), // o corpo nunca escolhe o aluno
      timeData(wodId, { loadKg: 80 }),
      { wodId },
      null,
    ];
    const results = await batch(w, bad.map((d) => op(d)), me.token);
    expect(results.map((r) => r.code)).toEqual(bad.map(() => 'VALIDATION'));
    expect(await resultRows(w, 'athlete_id = $1 AND wod_id = ANY($2)', [me.id, [amrap, engine, wodId]])).toHaveLength(0);
  });

  it('PERMISSION: rascunho, outra turma e outra equipe; nenhuma linha gravada', async () => {
    const draft = await mkWod(w, { publish: false });
    const cohort = (await w.send('POST', '/v1/cohorts', coach(), { name: 'Turma Sem Mim', athleteIds: [mate.id] })).body.id;
    const otherCohort = await mkWod(w, { over: { cohortId: cohort } });
    const ops = [op(timeData(draft)), op(timeData(otherCohort)), op(timeData(w.B.ids.wodId!)), op(timeData(randomUUID()))];
    const r = await batch(w, ops, me.token);
    expect(r.map((x) => [x.result, x.code, x.action])).toEqual(ops.map(() => ['rejected', 'PERMISSION', 'give_up']));
    expect(await resultRows(w, 'id = ANY($1)', [ops.map((o) => o.id)])).toHaveLength(0);
    expect((await one(w, op(timeData(otherCohort)), mate.token)).result).toBe('applied'); // o membro da turma grava
  });

  it('ID_CONFLICT: id de outro aluno da mesma equipe e id usado na equipe B; a linha original fica intacta', async () => {
    const wod = await mkWod(w);
    const theirs = op(timeData(wod, { timeMs: 640_000 }));
    expect((await one(w, theirs, mate.token)).result).toBe('applied');
    expect(await one(w, op(timeData(wod), { id: theirs.id, rev: 2 }), me.token)).toMatchObject({ result: 'rejected', code: 'ID_CONFLICT', action: 'retry_with_new_id' });
    expect(await one(w, op(null, { id: theirs.id, rev: 9, deleted: true }), me.token)).toMatchObject({ result: 'rejected', code: 'ID_CONFLICT' });
    expect((await rowsOf(theirs.id))[0]).toMatchObject({ athlete_id: mate.id, client_rev: 1, time_ms: 640000, deleted_at: null });

    const bTeam = op(timeData(await mkWod(w, { t: w.B }))); // WOD novo da equipe B (o do seed já tem resultado do aluno B)
    expect((await one(w, bTeam, w.B.tokens.athlete)).result).toBe('applied');
    expect(await one(w, op(timeData(wod), { id: bTeam.id, rev: 2 }), me.token)).toMatchObject({ result: 'rejected', code: 'ID_CONFLICT' });
    expect((await rowsOf(bTeam.id))[0]).toMatchObject({ athlete_id: w.B.athleteId, client_rev: 1, time_ms: 600000 });
  });

  it('o athlete_id gravado é sempre o da sessão', async () => {
    const wod = await mkWod(w);
    const o = op(timeData(wod));
    await one(w, o, mate.token);
    expect((await rowsOf(o.id))[0].athlete_id).toBe(mate.id);
  });

  it('performedAt mais de 24 h no futuro vira a hora do servidor (clamped)', async () => {
    const wod = await mkWod(w);
    const o = op(timeData(wod, { performedAt: '2099-01-01T00:00:00.000Z' }));
    expect(await one(w, o, me.token)).toMatchObject({ result: 'applied', clamped: true });
    const at = (await w.admin.query('SELECT performed_at FROM wod_results WHERE id = $1', [o.id])).rows[0].performed_at as Date;
    expect(Math.abs(at.getTime() - Date.now())).toBeLessThan(60_000);
  });
});

describe('critério 14: sem autorização e com texto antigo', () => {
  it('aluno sem nenhuma autorização registra e lê o resultado, lista os WOD e baixa o PDF', async () => {
    const plain = await newAthlete(w.admin, w.A, 'Aluno Exemplo Sem Autorizacao');
    expect(Number((await w.admin.query('SELECT count(*) AS n FROM consents WHERE athlete_id = $1', [plain.id])).rows[0].n)).toBe(0);
    const { wodId: ready } = await readyWod(w);
    expect((await one(w, op(timeData(ready)), plain.token)).result).toBe('applied');
    const list = await w.get('/v1/athletes/me/wods', plain.token);
    expect(list.status).toBe(200);
    expect(list.body.items.find((i: any) => i.id === ready).myResult).toMatchObject({ timeMs: 600000, rev: 1 });
    expect((await w.get(`/v1/wods/${ready}/pdf`, plain.token)).status).toBe(200);
  });

  it('aluno com as seis autorizações concedidas em texto antigo também registra e lê', async () => {
    const old = await newAthlete(w.admin, w.A, 'Aluno Exemplo Texto Antigo');
    for (const kind of CONSENT_KINDS) {
      await w.admin.query(
        `INSERT INTO consent_texts (kind, version, body_pt, body_sha256) VALUES ($1, 2, 'Texto novo', sha256(convert_to('Texto novo', 'UTF8'))) ON CONFLICT DO NOTHING`, [kind],
      );
      await grantConsent(w.admin, w.A.tenantId, old.id, kind, 'granted', 1);
    }
    const { wodId: ready } = await readyWod(w);
    expect((await one(w, op(timeData(ready)), old.token)).result).toBe('applied');
    expect((await w.get('/v1/athletes/me/wods', old.token)).status).toBe(200);
    expect((await w.get(`/v1/wods/${ready}/pdf`, old.token)).status).toBe(200);
  });
});

describe('critério 14b: erro de banco não derruba o lote', () => {
  it('100 operações, uma com id de outra equipe (42501): essa é ID_CONFLICT e as outras 99 são applied', async () => {
    const wod = await mkWod(w);
    const other = await mkWod(w); // a operação com o id da equipe B vai para outro WOD: não é duplicata do resultado do lote
    const bRow = op(timeData(await mkWod(w, { t: w.B })));
    expect((await one(w, bRow, w.B.tokens.athlete)).result).toBe('applied');
    const id = randomUUID();
    const ops = [];
    for (let i = 0; i < 99; i++) ops.push(op(timeData(wod, { timeMs: 600_000 + i }), { id, rev: i + 1 }));
    ops.splice(50, 0, op(timeData(other), { id: bRow.id, rev: 1 }));
    ops.forEach((o, i) => { o.seq = 10_000 + i; }); // a operação da equipe B fica no meio do lote, também pela ordem de seq
    expect(ops).toHaveLength(100);
    const r = await batch(w, ops, me.token);
    expect(r).toHaveLength(100);
    const bad = r.filter((x) => x.id === bRow.id);
    expect(bad).toEqual([expect.objectContaining({ result: 'rejected', code: 'ID_CONFLICT' })]);
    expect(r.filter((x) => x.result === 'applied')).toHaveLength(99);
    expect((await rowsOf(id))[0]).toMatchObject({ client_rev: 99, time_ms: 600098 });
  });
});
