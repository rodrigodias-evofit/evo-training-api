import { Injectable } from '@nestjs/common';
import { HealthText } from '../../../platform/crypto/index.js';
import { Db } from '../../../platform/db/index.js';

/** Linha atual de uma entidade de sincronização, lida com `FOR UPDATE`. */
export interface LockedRow { id: string; athleteId: string; clientRev: number }
export interface LockedSession extends LockedRow { weekVersionId: string; deletedAt: Date | null }
export interface LockedSet extends LockedRow { sessionId: string; deletedAt: Date | null }
export type LockedAlert = LockedRow & { sessionId: string };

export interface SessionWrite {
  id: string; athleteId: string; weekVersionId: string; dayIndex: number; deviceId: string; startedAt: string; finishedAt: string | null;
  effortRpe: number | null; note: string | null; rev: number; deleted: boolean;
}
export interface SetWrite {
  id: string; athleteId: string; sessionId: string; weekItemId: string | null; exerciseId: string; setNo: number; loadKg: number | null; reps: number | null;
  rpe: number | null; done: boolean; performedAt: string; rev: number; deleted: boolean;
}
export interface AlertWrite { id: string; athleteId: string; sessionId: string; exerciseId: string; note: string | null; rev: number; deleted: boolean }

export interface SessionListRow {
  id: string; week_version_id: string; day_index: number; started_at: Date; finished_at: Date | null; effort_rpe: number | null; sets_done: number;
  superseded: boolean; received_at: Date;
}
export interface SessionDetailRow {
  id: string; athlete_id: string; week_version_id: string; day_index: number; started_at: Date; finished_at: Date | null; effort_rpe: number | null;
  note: string | null; superseded: boolean; received_at: Date;
}
export interface SessionSetRow {
  id: string; week_item_id: string | null; exercise_id: string; exercise_name: string; set_no: number; load_kg: number | null; reps: number | null; rpe: number | null;
  done: boolean; performed_at: Date; received_at: Date;
}
export interface PainAlertRow {
  id: string; athlete_id: string; athlete_name: string; session_id: string; exercise_id: string; exercise_name: string; created_at: Date; seen_at: Date | null; note: string | null;
}
export interface PackSessionRow {
  id: string; week_version_id: string; day_index: number; started_at: Date; finished_at: Date | null; effort_rpe: number | null;
}
export interface PackSetRow {
  id: string; session_id: string; week_item_id: string | null; exercise_id: string; set_no: number; load_kg: number | null; reps: number | null; rpe: number | null;
  done: boolean; performed_at: Date; received_at: Date;
}

/**
 * SQL das tabelas `workout_sessions`, `workout_sets` e `pain_alerts`, sempre na transação atual (a RLS limita à equipe).
 * Também lê, só para conferir, as tabelas `exercises`, `week_*` e `teams`: o módulo `weeks` e o catálogo não expõem estas consultas pelo `index.js`.
 * A nota da sessão e a do alerta de dor são texto livre de saúde: ficam cifradas em `note_enc` (migração 031) e só abrem aqui.
 */
@Injectable()
export class TrainingRepository {
  constructor(
    private readonly db: Db,
    private readonly text: HealthText,
  ) {}

  // ---- Relógio e pais ----
  async dbNow(): Promise<Date> {
    return (await this.db.client().$queryRaw<{ n: Date }[]>`SELECT now() AS n`)[0]!.n;
  }

  /** `true` se o exercício é visível à equipe do contexto (catálogo da equipe ou geral; a RLS esconde o de outra equipe). */
  async exerciseVisible(exerciseId: string): Promise<boolean> {
    return (await this.db.client().$queryRaw<{ one: number }[]>`SELECT 1 AS one FROM exercises WHERE id = ${exerciseId}::uuid`).length > 0;
  }

  /** O item pertence a algum dia da versão? */
  async itemInVersion(itemId: string, versionId: string): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ one: number }[]>`
      SELECT 1 AS one FROM week_items i JOIN week_blocks b ON b.id = i.block_id JOIN week_days d ON d.id = b.day_id
      WHERE i.id = ${itemId}::uuid AND d.version_id = ${versionId}::uuid`;
    return r.length > 0;
  }

  /** Há outra versão publicada da mesma semana? Então esta versão foi substituída. Sem versão publicada: `false`. */
  async supersededVersion(versionId: string): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ s: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM week_versions v JOIN week_versions p ON p.week_id = v.week_id AND p.state = 'published' AND p.id <> v.id WHERE v.id = ${versionId}::uuid) AS s`;
    return r[0]?.s === true;
  }

  /** Sessão ativa (não apagada) do aluno. */
  async activeSession(sessionId: string, athleteId: string): Promise<{ id: string; weekVersionId: string } | null> {
    const r = await this.db.client().$queryRaw<{ id: string; week_version_id: string }[]>`
      SELECT id, week_version_id FROM workout_sessions WHERE id = ${sessionId}::uuid AND athlete_id = ${athleteId}::uuid AND deleted_at IS NULL`;
    return r[0] ? { id: r[0].id, weekVersionId: r[0].week_version_id } : null;
  }

  /** Outra série ativa com a mesma (sessão, item, número)? */
  async duplicateSet(sessionId: string, itemId: string, setNo: number, exceptId: string): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ one: number }[]>`
      SELECT 1 AS one FROM workout_sets
      WHERE session_id = ${sessionId}::uuid AND week_item_id = ${itemId}::uuid AND set_no = ${setNo}::smallint AND deleted_at IS NULL AND id <> ${exceptId}::uuid`;
    return r.length > 0;
  }

  // ---- Sessão ----
  async lockSession(id: string): Promise<LockedSession | null> {
    const r = await this.db.client().$queryRaw<{ id: string; athlete_id: string; client_rev: number; week_version_id: string; deleted_at: Date | null }[]>`
      SELECT id, athlete_id, client_rev, week_version_id, deleted_at FROM workout_sessions WHERE id = ${id}::uuid FOR UPDATE`;
    const x = r[0];
    return x ? { id: x.id, athleteId: x.athlete_id, clientRev: x.client_rev, weekVersionId: x.week_version_id, deletedAt: x.deleted_at } : null;
  }

  /** Grava só se a revisão é maior que a gravada e o aluno é o mesmo. `null`: nada foi gravado (outra transação chegou antes com a mesma revisão ou maior). */
  async upsertSession(w: SessionWrite): Promise<number | null> {
    const r = await this.db.client().$queryRaw<{ client_rev: number }[]>`
      INSERT INTO workout_sessions (id, tenant_id, athlete_id, week_version_id, day_index, device_id, started_at, finished_at, effort_rpe, note_enc, client_rev, deleted_at)
      VALUES (${w.id}::uuid, app_tenant_id(), ${w.athleteId}::uuid, ${w.weekVersionId}::uuid, ${w.dayIndex}::smallint, ${w.deviceId}::uuid, ${w.startedAt}::timestamptz,
              ${w.finishedAt}::timestamptz, ${w.effortRpe}::numeric, ${this.text.sealOrNull('workout_sessions', 'note', w.id, w.note)}::bytea, ${w.rev}::int,
              CASE WHEN ${w.deleted}::boolean THEN now() ELSE NULL END)
      ON CONFLICT (id) DO UPDATE SET day_index = EXCLUDED.day_index, device_id = EXCLUDED.device_id, started_at = EXCLUDED.started_at, finished_at = EXCLUDED.finished_at,
        effort_rpe = EXCLUDED.effort_rpe, note_enc = EXCLUDED.note_enc, client_rev = EXCLUDED.client_rev, deleted_at = EXCLUDED.deleted_at, received_at = now()
      WHERE workout_sessions.client_rev < EXCLUDED.client_rev AND workout_sessions.athlete_id = EXCLUDED.athlete_id
      RETURNING client_rev`;
    return r[0]?.client_rev ?? null;
  }

  // ---- Série ----
  async lockSet(id: string): Promise<LockedSet | null> {
    const r = await this.db.client().$queryRaw<{ id: string; athlete_id: string; client_rev: number; session_id: string; deleted_at: Date | null }[]>`
      SELECT id, athlete_id, client_rev, session_id, deleted_at FROM workout_sets WHERE id = ${id}::uuid FOR UPDATE`;
    const x = r[0];
    return x ? { id: x.id, athleteId: x.athlete_id, clientRev: x.client_rev, sessionId: x.session_id, deletedAt: x.deleted_at } : null;
  }

  async upsertSet(w: SetWrite): Promise<number | null> {
    const r = await this.db.client().$queryRaw<{ client_rev: number }[]>`
      INSERT INTO workout_sets (id, tenant_id, athlete_id, session_id, week_item_id, exercise_id, set_no, load_kg, reps, rpe, done, performed_at, client_rev, deleted_at)
      VALUES (${w.id}::uuid, app_tenant_id(), ${w.athleteId}::uuid, ${w.sessionId}::uuid, ${w.weekItemId}::uuid, ${w.exerciseId}::uuid, ${w.setNo}::smallint, ${w.loadKg}::numeric,
              ${w.reps}::smallint, ${w.rpe}::numeric, ${w.done}::boolean, ${w.performedAt}::timestamptz, ${w.rev}::int, CASE WHEN ${w.deleted}::boolean THEN now() ELSE NULL END)
      ON CONFLICT (id) DO UPDATE SET week_item_id = EXCLUDED.week_item_id, exercise_id = EXCLUDED.exercise_id, set_no = EXCLUDED.set_no, load_kg = EXCLUDED.load_kg,
        reps = EXCLUDED.reps, rpe = EXCLUDED.rpe, done = EXCLUDED.done, performed_at = EXCLUDED.performed_at, client_rev = EXCLUDED.client_rev,
        deleted_at = EXCLUDED.deleted_at, received_at = now()
      WHERE workout_sets.client_rev < EXCLUDED.client_rev AND workout_sets.athlete_id = EXCLUDED.athlete_id
      RETURNING client_rev`;
    return r[0]?.client_rev ?? null;
  }

  // ---- Alerta de dor ----
  async lockAlert(id: string): Promise<LockedAlert | null> {
    const r = await this.db.client().$queryRaw<{ id: string; athlete_id: string; client_rev: number; session_id: string }[]>`
      SELECT id, athlete_id, client_rev, session_id FROM pain_alerts WHERE id = ${id}::uuid FOR UPDATE`;
    const x = r[0];
    return x ? { id: x.id, athleteId: x.athlete_id, clientRev: x.client_rev, sessionId: x.session_id } : null;
  }

  async upsertAlert(w: AlertWrite): Promise<number | null> {
    const r = await this.db.client().$queryRaw<{ client_rev: number }[]>`
      INSERT INTO pain_alerts (id, tenant_id, athlete_id, session_id, exercise_id, note_enc, client_rev, deleted_at)
      VALUES (${w.id}::uuid, app_tenant_id(), ${w.athleteId}::uuid, ${w.sessionId}::uuid, ${w.exerciseId}::uuid, ${this.text.sealOrNull('pain_alerts', 'note', w.id, w.note)}::bytea,
              ${w.rev}::int, CASE WHEN ${w.deleted}::boolean THEN now() ELSE NULL END)
      ON CONFLICT (id) DO UPDATE SET exercise_id = EXCLUDED.exercise_id, note_enc = EXCLUDED.note_enc, client_rev = EXCLUDED.client_rev, deleted_at = EXCLUDED.deleted_at, received_at = now()
      WHERE pain_alerts.client_rev < EXCLUDED.client_rev AND pain_alerts.athlete_id = EXCLUDED.athlete_id
      RETURNING client_rev`;
    return r[0]?.client_rev ?? null;
  }

  /** Revogação de `health` com apagamento: o aluno perde todos os alertas (e as notas). */
  async deleteAlertsOf(athleteId: string): Promise<number> {
    return this.db.client().$executeRaw`DELETE FROM pain_alerts WHERE athlete_id = ${athleteId}::uuid`;
  }

  // ---- Rotas 65 e 66 ----
  /**
   * Ordem: dia de `started_at` no fuso da equipe, depois `received_at`, depois id (mais recente primeiro). O cursor é o id do último item:
   * a consulta busca a posição dele. Pede `limit + 1` linhas para saber se há próxima página.
   */
  async listSessions(p: { athleteId: string; from: string | null; to: string | null; cursorId: string | null; limit: number }): Promise<SessionListRow[]> {
    return this.db.client().$queryRaw<SessionListRow[]>`
      WITH tz AS (SELECT timezone AS z FROM teams WHERE id = app_tenant_id()),
      cur AS (
        SELECT (c.started_at AT TIME ZONE tz.z)::date AS d, c.received_at AS r, c.id AS id
        FROM workout_sessions c, tz WHERE c.id = ${p.cursorId}::uuid AND c.athlete_id = ${p.athleteId}::uuid
      )
      SELECT s.id, s.week_version_id, s.day_index, s.started_at, s.finished_at, s.effort_rpe::float8 AS effort_rpe,
             (SELECT count(*)::int FROM workout_sets x WHERE x.session_id = s.id AND x.done AND x.deleted_at IS NULL) AS sets_done,
             EXISTS (SELECT 1 FROM week_versions v JOIN week_versions pub ON pub.week_id = v.week_id AND pub.state = 'published' AND pub.id <> v.id WHERE v.id = s.week_version_id) AS superseded,
             s.received_at
      FROM workout_sessions s, tz
      WHERE s.athlete_id = ${p.athleteId}::uuid AND s.deleted_at IS NULL
        AND (${p.from}::date IS NULL OR (s.started_at AT TIME ZONE tz.z)::date >= ${p.from}::date)
        AND (${p.to}::date IS NULL OR (s.started_at AT TIME ZONE tz.z)::date <= ${p.to}::date)
        AND (${p.cursorId}::uuid IS NULL OR ((s.started_at AT TIME ZONE tz.z)::date, s.received_at, s.id) < (SELECT d, r, id FROM cur))
      ORDER BY (s.started_at AT TIME ZONE tz.z)::date DESC, s.received_at DESC, s.id DESC
      LIMIT ${p.limit + 1}::int`;
  }

  async findSession(id: string): Promise<SessionDetailRow | null> {
    const r = await this.db.client().$queryRaw<Array<Omit<SessionDetailRow, 'note'> & { note_enc: Uint8Array | null }>>`
      SELECT s.id, s.athlete_id, s.week_version_id, s.day_index, s.started_at, s.finished_at, s.effort_rpe::float8 AS effort_rpe, s.note_enc, s.received_at,
             EXISTS (SELECT 1 FROM week_versions pub WHERE pub.week_id = v.week_id AND pub.state = 'published' AND pub.id <> v.id) AS superseded
      FROM workout_sessions s JOIN week_versions v ON v.id = s.week_version_id
      WHERE s.id = ${id}::uuid AND s.deleted_at IS NULL`;
    if (!r[0]) return null;
    const { note_enc, ...row } = r[0];
    return { ...row, note: this.text.open('workout_sessions', 'note', row.id, note_enc) };
  }

  async sessionSets(sessionId: string): Promise<SessionSetRow[]> {
    return this.db.client().$queryRaw<SessionSetRow[]>`
      SELECT x.id, x.week_item_id, x.exercise_id, e.name_pt AS exercise_name, x.set_no, x.load_kg::float8 AS load_kg, x.reps, x.rpe::float8 AS rpe, x.done, x.performed_at, x.received_at
      FROM workout_sets x JOIN exercises e ON e.id = x.exercise_id
      WHERE x.session_id = ${sessionId}::uuid AND x.deleted_at IS NULL
      ORDER BY x.set_no, x.performed_at, x.id`;
  }

  // ---- Rotas 67 e 68 ----
  /** Alunos com alerta não visto e vínculo ativo com o treinador. Só um pré-filtro: quem decide o acesso é o `AccessGate`. */
  async athletesWithUnseenAlerts(coachId: string): Promise<string[]> {
    const r = await this.db.client().$queryRaw<{ athlete_id: string }[]>`
      SELECT DISTINCT a.athlete_id FROM pain_alerts a JOIN athlete_links l ON l.athlete_id = a.athlete_id AND l.coach_id = ${coachId}::uuid AND l.ended_at IS NULL
      WHERE a.seen_at IS NULL AND a.deleted_at IS NULL`;
    return r.map((x) => x.athlete_id);
  }

  async listUnseenAlerts(p: { athleteIds: string[]; after: { at: string; id: string } | null; limit: number }): Promise<PainAlertRow[]> {
    const rows = await this.db.client().$queryRaw<Array<Omit<PainAlertRow, 'note'> & { note_enc: Uint8Array | null }>>`
      SELECT a.id, a.athlete_id, u.name AS athlete_name, a.session_id, a.exercise_id, e.name_pt AS exercise_name, a.created_at, a.seen_at, a.note_enc
      FROM pain_alerts a JOIN users u ON u.id = a.athlete_id JOIN exercises e ON e.id = a.exercise_id
      WHERE a.athlete_id = ANY(${p.athleteIds}::uuid[]) AND a.seen_at IS NULL AND a.deleted_at IS NULL
        AND (${p.after?.at ?? null}::timestamptz IS NULL OR (a.created_at, a.id) < (${p.after?.at ?? null}::timestamptz, ${p.after?.id ?? null}::uuid))
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT ${p.limit + 1}::int`;
    return rows.map(({ note_enc, ...a }) => ({ ...a, note: this.text.open('pain_alerts', 'note', a.id, note_enc) }));
  }

  async findAlert(id: string): Promise<{ id: string; athleteId: string } | null> {
    const r = await this.db.client().$queryRaw<{ id: string; athlete_id: string }[]>`SELECT id, athlete_id FROM pain_alerts WHERE id = ${id}::uuid AND deleted_at IS NULL`;
    return r[0] ? { id: r[0].id, athleteId: r[0].athlete_id } : null;
  }

  /** Só grava na primeira chamada: repetir mantém o primeiro `seen_at` e o primeiro `seen_by`. */
  async markSeen(id: string, coachId: string): Promise<void> {
    await this.db.client().$executeRaw`UPDATE pain_alerts SET seen_at = now(), seen_by = ${coachId}::uuid WHERE id = ${id}::uuid AND seen_at IS NULL`;
  }

  // ---- Pacote sem internet ----
  async team(): Promise<{ name: string; accentHex: string | null; timezone: string }> {
    const r = await this.db.client().$queryRaw<{ name: string; accent_hex: string | null; timezone: string }[]>`SELECT name, accent_hex, timezone FROM teams WHERE id = app_tenant_id()`;
    return { name: r[0]!.name, accentHex: r[0]!.accent_hex, timezone: r[0]!.timezone };
  }

  async athleteName(athleteId: string): Promise<string> {
    return (await this.db.client().$queryRaw<{ name: string }[]>`SELECT name FROM users WHERE id = ${athleteId}::uuid`)[0]!.name;
  }

  /** Hoje (AAAA-MM-DD) no fuso da equipe, pelo relógio do banco. */
  async teamToday(): Promise<string> {
    return (await this.db.client().$queryRaw<{ d: string }[]>`SELECT (now() AT TIME ZONE timezone)::date::text AS d FROM teams WHERE id = app_tenant_id()`)[0]!.d;
  }

  async recentSessions(athleteId: string, limit: number): Promise<PackSessionRow[]> {
    return this.db.client().$queryRaw<PackSessionRow[]>`
      SELECT id, week_version_id, day_index, started_at, finished_at, effort_rpe::float8 AS effort_rpe
      FROM workout_sessions WHERE athlete_id = ${athleteId}::uuid AND deleted_at IS NULL
      ORDER BY received_at DESC, id DESC LIMIT ${limit}::int`;
  }

  async setsOfSessions(sessionIds: string[]): Promise<PackSetRow[]> {
    if (sessionIds.length === 0) return [];
    return this.db.client().$queryRaw<PackSetRow[]>`
      SELECT id, session_id, week_item_id, exercise_id, set_no, load_kg::float8 AS load_kg, reps, rpe::float8 AS rpe, done, performed_at, received_at
      FROM workout_sets WHERE session_id = ANY(${sessionIds}::uuid[]) AND deleted_at IS NULL
      ORDER BY set_no, performed_at, id`;
  }
}
