/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-015, critério 9: rota 62. O aluno vê a publicada logo após aprovar, sem olhar delivered_at, sem marca de IA e só a própria.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { athleteCurrentWeekSchema } from '../../../src/modules/weeks/api/approve.dto.js';
import { todayIndexIn } from '../../../src/modules/weeks/app/period-rules.js';
import { todayInZone } from '../../../src/modules/weeks/app/today.js';
import { api } from '../../support/app.js';
import { buildWeeksWorld, type WeeksWorld } from '../harness.js';
import { approve, currentWeek, draftWeek, freeExercises, newVersion } from './support.js';

let w: WeeksWorld;
let ex: string[];
beforeAll(async () => {
  w = await buildWeeksWorld('approveathlete');
  ex = await freeExercises(w);
});
afterAll(async () => { await w?.close(); });

const startAgo = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
const FORBIDDEN_KEYS = /^(origin|change|changeState|changeFrom|changeTo|changeField|retestRecommended|source|startedFrom|phase|methodVersion|revision|createdBy|approvedBy|approvedAt|warningsAck|restrictionConfirmedAt|aiRequestId|generation|pdf|state|athleteId|pendingChangeCount|updatedAt)$/;
const keysOf = (x: unknown, out: string[] = []): string[] => {
  if (Array.isArray(x)) x.forEach((i) => keysOf(i, out));
  else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { out.push(k); keysOf(v, out); }
  return out;
};

describe('rota 62', () => {
  it('antes de aprovar o rascunho e a revisão não aparecem; depois de aprovar, a semana aparece na hora, com delivered_at nulo e sem marca de IA', async () => {
    const draft = await draftWeek(w, {
      start: startAgo(3), source: 'ai', state: 'in_review',
      items: [{ exerciseId: ex[0]!, origin: 'ai', loadKind: 'rpe', loadValue: 7, change: { field: 'rpe', from: 6, to: 7, state: 'confirmed' } }, { exerciseId: ex[1]! }],
    });
    const before = await currentWeek(w);
    expect(before.status).toBe(200);
    expect(before.body.current).toBeNull();

    expect((await approve(w, draft.versionId)).status).toBe(200);
    expect((await w.admin.query('SELECT delivered_at FROM week_versions WHERE id = $1', [draft.versionId])).rows[0].delivered_at).toBeNull();
    const r = await currentWeek(w);
    expect(r.status, r.text).toBe(200);
    expect(() => athleteCurrentWeekSchema.parse(r.body)).not.toThrow();
    expect(r.body.current).toMatchObject({ versionId: draft.versionId, weekId: draft.weekId, deliveredAt: null, view: 'athlete' });
    expect(r.body.current.changeSummary).toMatch(/^Subiu:/);
    expect(r.body.current.days).toHaveLength(2);
    const bad = keysOf(r.body).filter((k) => FORBIDDEN_KEYS.test(k));
    expect(bad).toEqual([]);
    expect(r.text).not.toMatch(/injur|lesao|region|knee|shoulder/i);
    // dia de hoje: o servidor calcula (L-104)
    const tz = r.body.timezone as string;
    expect(r.body.today).toBe(todayInZone(new Date(), tz));
    expect(r.body.todayDayIndex).toBe(todayIndexIn(startAgo(3), r.body.today));
    expect(r.body.republished).toBe(false);
    expect(r.body.next).not.toBeNull(); // a semana publicada de 2027-03-01 da ficha de teste ainda não começou
    expect(r.body.next.versionId).toBe(w.A.ids.weekVersionId);
  });

  it('semana de outro aluno ou de outra equipe nunca aparece, e o treinador não usa a rota', async () => {
    const mine = await currentWeek(w);
    // Outro aluno da MESMA equipe, com semana publicada que começa depois da minha e já começou: venceria a ordenação se o filtro fosse só por equipe.
    const otherId = (await w.admin.query(
      `INSERT INTO users (tenant_id, email, name, password_hash, is_athlete, birth_date) VALUES ($1, 'outro.aluno@exemplo.test', 'Aluno Exemplo Dois', 'x', true, '1990-01-01') RETURNING id`, [w.A.tenantId])).rows[0].id as string;
    const otherWeek = (await w.admin.query('INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, $4) RETURNING id', [w.A.tenantId, otherId, w.A.coachId, startAgo(1)])).rows[0].id as string;
    const otherVersion = (await w.admin.query(
      `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by, approved_by, approved_at, published_at)
       VALUES ($1, $2, 1, 'published', 'progredir', 'base', 'manual', 'empty', 'method-v1', $3, $3, now(), now()) RETURNING id`, [w.A.tenantId, otherWeek, w.A.coachId])).rows[0].id as string;
    const again = await currentWeek(w);
    expect(again.body.current.versionId).toBe(mine.body.current.versionId);
    expect(JSON.stringify(again.body)).not.toContain(otherVersion);
    const other = await currentWeek(w, w.B.tokens.athlete);
    expect(other.status).toBe(200);
    const ids = [other.body.current?.versionId, other.body.next?.versionId].filter(Boolean);
    expect(ids).toContain(w.B.ids.weekVersionId);
    expect(ids).not.toContain(mine.body.current.versionId);
    expect(JSON.stringify(mine.body)).not.toContain(w.B.ids.weekVersionId);
    expect((await currentWeek(w, w.A.tokens.coach)).status).toBe(403);
    expect((await currentWeek(w, w.A.tokens.admin)).status).toBe(403);
    expect((await api<any>(w.ai.app, 'GET', '/v1/athletes/me/weeks/current')).status).toBe(401);
  });

  it('versão arquivada, rascunho e em revisão não aparecem; só a publicada', async () => {
    const mine = await currentWeek(w);
    const cur = mine.body.current.versionId as string;
    const nv = await newVersion(w, cur); // rascunho aberto ao lado da publicada
    const r = await currentWeek(w);
    expect(r.body.current.versionId).toBe(cur);
    expect(JSON.stringify(r.body)).not.toContain(nv.body.versionId);
    await approve(w, nv.body.versionId);
    const after = await currentWeek(w);
    expect(after.body.current.versionId).toBe(nv.body.versionId);
    expect(JSON.stringify(after.body)).not.toContain(cur); // a arquivada some
  });

  it('republished vira false quando a publicação tem 7 dias ou mais', async () => {
    const mine = await currentWeek(w);
    expect(mine.body.republished).toBe(true);
    await w.admin.query('ALTER TABLE week_versions DISABLE TRIGGER week_versions_immutable');
    try {
      await w.admin.query("UPDATE week_versions SET published_at = now() - interval '8 days' WHERE id = $1", [mine.body.current.versionId]);
    } finally {
      await w.admin.query('ALTER TABLE week_versions ENABLE TRIGGER week_versions_immutable');
    }
    expect((await currentWeek(w)).body.republished).toBe(false);
  });

  it('aluno sem semana (semanas apagadas, inclusive a publicada, por cascata): tudo nulo e republished false', async () => {
    // As sessões do aluno prendem a versão (RESTRICT, HIST-ET-018): o apagamento de conta (HIST-ET-027) tira as sessões antes das semanas.
    for (const t of ['pain_alerts', 'workout_sets', 'workout_sessions']) await w.admin.query(`DELETE FROM ${t} WHERE athlete_id = $1`, [w.A.athleteId]);
    await w.admin.query('DELETE FROM weeks WHERE athlete_id = $1', [w.A.athleteId]);
    const r = await currentWeek(w);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ current: null, next: null, republished: false, todayDayIndex: null });
    expect((await currentWeek(w, w.B.tokens.athlete)).body.next).not.toBeNull(); // a outra equipe não foi tocada
  });
});
