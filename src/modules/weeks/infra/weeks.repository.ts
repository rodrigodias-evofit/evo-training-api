import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client.js';
import type { Intent, Phase } from '../../../method/index.js';
import { Db } from '../../../platform/db/index.js';
import type { StartedFrom, VersionRow, VersionSource } from '../domain/week.types.js';
import type { VersionState } from '../domain/states.js';

interface VersionSql {
  version_id: string; week_id: string; tenant_id: string; athlete_id: string; coach_id: string; start_date: string; version_no: number;
  state: VersionState; intent: Intent; phase: Phase; source: VersionSource; started_from: StartedFrom; method_version: string; revision: number;
  created_at: Date; updated_at: Date; created_by: string; approved_by: string | null; approved_at: Date | null; published_at: Date | null;
  delivered_at: Date | null; change_summary: string | null; warnings_ack: unknown; restriction_confirmed_at: Date | null; ai_request_id: string | null;
}
const toRow = (r: VersionSql): VersionRow => ({
  versionId: r.version_id, weekId: r.week_id, tenantId: r.tenant_id, athleteId: r.athlete_id, coachId: r.coach_id, startDate: r.start_date,
  versionNo: r.version_no, state: r.state, intent: r.intent, phase: r.phase, source: r.source, startedFrom: r.started_from,
  methodVersion: r.method_version, revision: r.revision, createdAt: r.created_at, updatedAt: r.updated_at, createdBy: r.created_by,
  approvedBy: r.approved_by, approvedAt: r.approved_at, publishedAt: r.published_at, deliveredAt: r.delivered_at, changeSummary: r.change_summary,
  warningsAck: Array.isArray(r.warnings_ack) ? (r.warnings_ack as string[]) : [], restrictionConfirmedAt: r.restriction_confirmed_at, aiRequestId: r.ai_request_id,
});

export interface PreviousPublished { weekId: string; versionId: string; startDate: string; intent: Intent; phase: Phase; publishedAt: Date | null }
export interface WeekListRow {
  week_id: string; start_date: string; version_id: string; version_no: number; state: VersionState; intent: Intent; published_at: Date | null;
  open_id: string | null; open_state: 'draft' | 'in_review' | null;
}

/** SQL das tabelas `weeks` e `week_versions`, na transação atual (a RLS limita à equipe). A árvore (dias, blocos, itens) fica em `tree-*.ts`. */
@Injectable()
export class WeeksRepository {
  constructor(private readonly db: Db) {}

  private readonly cols = Prisma.raw(`v.id AS version_id, v.week_id, v.tenant_id, w.athlete_id, w.coach_id, w.start_date::text AS start_date, v.version_no, v.state, v.intent,
    v.phase, v.source, v.started_from, v.method_version, v.revision, v.created_at, v.updated_at, v.created_by, v.approved_by, v.approved_at, v.published_at,
    v.delivered_at, v.change_summary, v.warnings_ack, v.restriction_confirmed_at, v.ai_request_id`);

  /** Serializa a criação de semanas do mesmo aluno até o fim da transação: a conferência de 7 dias nunca corre contra outra criação. */
  async lockAthlete(athleteId: string): Promise<void> {
    await this.db.client().$executeRaw`SELECT pg_advisory_xact_lock(hashtext('evo.weeks.create'), hashtext(${athleteId}))`;
  }

  async athleteIsActive(athleteId: string): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ ok: boolean }[]>`SELECT (status = 'active') AS ok FROM users WHERE id = ${athleteId}::uuid AND is_athlete`;
    return r[0]?.ok === true;
  }

  async teamTimezone(): Promise<string> {
    const r = await this.db.client().$queryRaw<{ timezone: string }[]>`SELECT timezone FROM teams WHERE id = app_tenant_id()`;
    return r[0]?.timezone ?? 'UTC';
  }

  /** A semana do aluno mais próxima da data, só se dista menos de 7 dias. */
  async nearbyWeek(athleteId: string, startDate: string): Promise<{ weekId: string; startDate: string } | null> {
    const r = await this.db.client().$queryRaw<{ week_id: string; start_date: string }[]>`
      SELECT id AS week_id, start_date::text AS start_date FROM weeks
      WHERE athlete_id = ${athleteId}::uuid AND abs(start_date - ${startDate}::date) < 7
      ORDER BY abs(start_date - ${startDate}::date), start_date LIMIT 1`;
    return r[0] ? { weekId: r[0].week_id, startDate: r[0].start_date } : null;
  }

  /** Versão publicada mais recente de uma semana que começa antes da data. */
  async previousPublished(athleteId: string, startDate: string): Promise<PreviousPublished | null> {
    const r = await this.db.client().$queryRaw<{ week_id: string; version_id: string; start_date: string; intent: Intent; phase: Phase; published_at: Date | null }[]>`
      SELECT w.id AS week_id, v.id AS version_id, w.start_date::text AS start_date, v.intent, v.phase, v.published_at
      FROM week_versions v JOIN weeks w ON w.id = v.week_id AND w.tenant_id = v.tenant_id
      WHERE w.athlete_id = ${athleteId}::uuid AND v.state = 'published' AND w.start_date < ${startDate}::date
      ORDER BY w.start_date DESC LIMIT 1`;
    const x = r[0];
    return x ? { weekId: x.week_id, versionId: x.version_id, startDate: x.start_date, intent: x.intent, phase: x.phase, publishedAt: x.published_at } : null;
  }

  /** Intenções das semanas publicadas antes da data, da mais nova para a mais antiga: uma linha por semana (a versão arquivada não conta). */
  async publishedIntentsBefore(athleteId: string, startDate: string, limit = 12): Promise<Intent[]> {
    const r = await this.db.client().$queryRaw<{ intent: Intent }[]>`
      SELECT v.intent FROM week_versions v JOIN weeks w ON w.id = v.week_id AND w.tenant_id = v.tenant_id
      WHERE w.athlete_id = ${athleteId}::uuid AND v.state = 'published' AND w.start_date < ${startDate}::date
      ORDER BY w.start_date DESC LIMIT ${limit}::int`;
    return r.map((x) => x.intent);
  }

  async insertWeek(i: { tenantId: string; athleteId: string; coachId: string; startDate: string }): Promise<string> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`
      INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES (${i.tenantId}::uuid, ${i.athleteId}::uuid, ${i.coachId}::uuid, ${i.startDate}::date) RETURNING id`;
    return r[0]!.id;
  }

  async insertFirstVersion(i: {
    tenantId: string; weekId: string; intent: Intent; phase: Phase; source: VersionSource; startedFrom: StartedFrom; methodVersion: string;
    aiRequestId: string | null; createdBy: string; restrictionConfirmedBy: string | null;
  }): Promise<string> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`
      INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, ai_request_id, created_by,
                                 restriction_confirmed_by, restriction_confirmed_at)
      VALUES (${i.tenantId}::uuid, ${i.weekId}::uuid, 1, 'draft', ${i.intent}, ${i.phase}, ${i.source}, ${i.startedFrom}, ${i.methodVersion}, ${i.aiRequestId}::uuid,
              ${i.createdBy}::uuid, ${i.restrictionConfirmedBy}::uuid, CASE WHEN ${i.restrictionConfirmedBy}::uuid IS NULL THEN NULL ELSE now() END)
      RETURNING id`;
    return r[0]!.id;
  }

  async find(versionId: string): Promise<VersionRow | null> {
    const r = await this.db.client().$queryRaw<VersionSql[]>`SELECT ${this.cols} FROM week_versions v JOIN weeks w ON w.id = v.week_id AND w.tenant_id = v.tenant_id WHERE v.id = ${versionId}::uuid`;
    return r[0] ? toRow(r[0]) : null;
  }

  /** Trava a linha da versão até o fim da transação (edição, apagamento e gravação da IA passam um de cada vez). */
  async lock(versionId: string): Promise<VersionRow | null> {
    const r = await this.db.client().$queryRaw<VersionSql[]>`SELECT ${this.cols} FROM week_versions v JOIN weeks w ON w.id = v.week_id AND w.tenant_id = v.tenant_id WHERE v.id = ${versionId}::uuid FOR UPDATE OF v`;
    return r[0] ? toRow(r[0]) : null;
  }

  async findByAiRequest(aiRequestId: string): Promise<VersionRow | null> {
    const r = await this.db.client().$queryRaw<VersionSql[]>`SELECT ${this.cols} FROM week_versions v JOIN weeks w ON w.id = v.week_id AND w.tenant_id = v.tenant_id WHERE v.ai_request_id = ${aiRequestId}::uuid`;
    return r[0] ? toRow(r[0]) : null;
  }

  async lockByAiRequest(aiRequestId: string): Promise<VersionRow | null> {
    const r = await this.db.client().$queryRaw<VersionSql[]>`SELECT ${this.cols} FROM week_versions v JOIN weeks w ON w.id = v.week_id AND w.tenant_id = v.tenant_id WHERE v.ai_request_id = ${aiRequestId}::uuid FOR UPDATE OF v`;
    return r[0] ? toRow(r[0]) : null;
  }

  async versionIdByAiRequest(aiRequestId: string): Promise<string | null> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`SELECT id FROM week_versions WHERE ai_request_id = ${aiRequestId}::uuid`;
    return r[0]?.id ?? null;
  }

  async bumpRevision(versionId: string, to: number): Promise<void> {
    await this.db.client().$executeRaw`UPDATE week_versions SET revision = ${to}::int WHERE id = ${versionId}::uuid`;
  }

  /** `draft` para `in_review`. Zero linha: a versão já mudou de estado. */
  async submit(versionId: string): Promise<boolean> {
    const n = await this.db.client().$executeRaw`UPDATE week_versions SET state = 'in_review' WHERE id = ${versionId}::uuid AND state = 'draft'`;
    return n === 1;
  }

  async deleteDraft(versionId: string): Promise<boolean> {
    const n = await this.db.client().$executeRaw`DELETE FROM week_versions WHERE id = ${versionId}::uuid AND state = 'draft'`;
    return n === 1;
  }

  async deleteWeekIfEmpty(weekId: string): Promise<void> {
    await this.db.client().$executeRaw`DELETE FROM weeks w WHERE w.id = ${weekId}::uuid AND NOT EXISTS (SELECT 1 FROM week_versions v WHERE v.week_id = w.id)`;
  }

  async userNames(ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const r = await this.db.client().$queryRaw<{ id: string; name: string }[]>`SELECT id, name FROM users WHERE id = ANY(${ids}::uuid[])`;
    return new Map(r.map((x) => [x.id, x.name]));
  }

  /** Para a lista de proibidos da IA: só o que identifica a pessoa. Nunca sai deste módulo para log, auditoria ou resposta. */
  async identities(ids: string[]): Promise<Array<{ id: string; name: string; email: string; birthDate: string | null }>> {
    const r = await this.db.client().$queryRaw<{ id: string; name: string; email: string; birth_date: string | null }[]>`
      SELECT id, name, email, birth_date::text AS birth_date FROM users WHERE id = ANY(${ids}::uuid[])`;
    return r.map((x) => ({ id: x.id, name: x.name, email: x.email, birthDate: x.birth_date }));
  }

  async positionOfWeek(weekId: string, athleteId: string): Promise<{ startDate: string } | null> {
    const r = await this.db.client().$queryRaw<{ start_date: string }[]>`SELECT start_date::text AS start_date FROM weeks WHERE id = ${weekId}::uuid AND athlete_id = ${athleteId}::uuid`;
    return r[0] ? { startDate: r[0].start_date } : null;
  }

  async list(p: { athleteId: string; from: string | null; to: string | null; after: { startDate: string; weekId: string } | null; onlyPublished: boolean; limit: number }): Promise<WeekListRow[]> {
    return this.db.client().$queryRaw<WeekListRow[]>`
      SELECT w.id AS week_id, w.start_date::text AS start_date,
             COALESCE(pub.id, op.id) AS version_id, COALESCE(pub.version_no, op.version_no) AS version_no, COALESCE(pub.state, op.state) AS state,
             COALESCE(pub.intent, op.intent) AS intent, pub.published_at,
             CASE WHEN ${p.onlyPublished} THEN NULL ELSE op.id END AS open_id, CASE WHEN ${p.onlyPublished} THEN NULL ELSE op.state END AS open_state
      FROM weeks w
      LEFT JOIN week_versions pub ON pub.week_id = w.id AND pub.state = 'published'
      LEFT JOIN week_versions op ON op.week_id = w.id AND op.state IN ('draft', 'in_review')
      WHERE w.athlete_id = ${p.athleteId}::uuid
        AND (pub.id IS NOT NULL OR (NOT ${p.onlyPublished} AND op.id IS NOT NULL))
        AND (${p.from}::date IS NULL OR w.start_date >= ${p.from}::date)
        AND (${p.to}::date IS NULL OR w.start_date <= ${p.to}::date)
        AND (${p.after?.startDate ?? null}::date IS NULL OR (w.start_date, w.id) < (${p.after?.startDate ?? null}::date, ${p.after?.weekId ?? null}::uuid))
      ORDER BY w.start_date DESC, w.id DESC LIMIT ${p.limit + 1}::int`;
  }
}
