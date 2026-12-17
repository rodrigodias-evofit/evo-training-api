import { Injectable } from '@nestjs/common';
import type { Intent, Phase } from '../../../method/index.js';
import { Db } from '../../../platform/db/index.js';

/** SQL da aprovação, da nova versão e da semana do aluno (rotas 56, 57 e 62), na transação atual. */
@Injectable()
export class ApproveRepository {
  constructor(private readonly db: Db) {}

  /** Versão publicada da semana, se houver. */
  async publishedOfWeek(weekId: string): Promise<{ versionId: string } | null> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`SELECT id FROM week_versions WHERE week_id = ${weekId}::uuid AND state = 'published'`;
    return r[0] ? { versionId: r[0].id } : null;
  }

  /** Passo 5, primeiro UPDATE: a ordem importa, o índice parcial aceita uma só publicada por semana. */
  async archivePublished(weekId: string): Promise<number> {
    return this.db.client().$executeRaw`UPDATE week_versions SET state = 'archived' WHERE week_id = ${weekId}::uuid AND state = 'published'`;
  }

  /** Passo 5, segundo UPDATE. Só publica se a versão ainda está aberta; devolve `null` se outra transação a mudou. */
  async publish(i: { versionId: string; actorId: string; changeSummary: string; warningsAck: string[]; restrictionConfirmedBy: string | null }): Promise<{ publishedAt: Date; approvedAt: Date } | null> {
    const r = await this.db.client().$queryRaw<{ published_at: Date; approved_at: Date }[]>`
      UPDATE week_versions
      SET state = 'published', approved_by = ${i.actorId}::uuid, approved_at = now(), published_at = now(), change_summary = ${i.changeSummary},
          warnings_ack = ${JSON.stringify(i.warningsAck)}::jsonb, revision = revision + 1,
          restriction_confirmed_by = COALESCE(${i.restrictionConfirmedBy}::uuid, restriction_confirmed_by),
          restriction_confirmed_at = CASE WHEN ${i.restrictionConfirmedBy}::uuid IS NULL THEN restriction_confirmed_at ELSE now() END
      WHERE id = ${i.versionId}::uuid AND state IN ('draft', 'in_review')
      RETURNING published_at, approved_at`;
    return r[0] ? { publishedAt: r[0].published_at, approvedAt: r[0].approved_at } : null;
  }

  async openVersionExists(weekId: string): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM week_versions WHERE week_id = ${weekId}::uuid AND state IN ('draft', 'in_review')`;
    return (r[0]?.n ?? 0) > 0;
  }

  async nextVersionNo(weekId: string): Promise<number> {
    const r = await this.db.client().$queryRaw<{ n: number }[]>`SELECT (COALESCE(max(version_no), 0) + 1)::int AS n FROM week_versions WHERE week_id = ${weekId}::uuid`;
    return r[0]!.n;
  }

  /** Rascunho copiado da publicada. A confirmação de restrições NUNCA é copiada (M9, L-43): as duas colunas nascem nulas. */
  async insertCopyVersion(i: { tenantId: string; weekId: string; versionNo: number; intent: Intent; phase: Phase; methodVersion: string; createdBy: string }): Promise<string> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`
      INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, ai_request_id, created_by,
                                 restriction_confirmed_by, restriction_confirmed_at, revision)
      VALUES (${i.tenantId}::uuid, ${i.weekId}::uuid, ${i.versionNo}::int, 'draft', ${i.intent}, ${i.phase}, 'copy', 'previous', ${i.methodVersion}, NULL, ${i.createdBy}::uuid, NULL, NULL, 1)
      RETURNING id`;
    return r[0]!.id;
  }

  /** Semana do aluno: a publicada de maior `start_date` que já começou. Sempre filtra pelo aluno da sessão; nunca olha `delivered_at`. */
  async currentPublishedId(athleteId: string, today: string): Promise<string | null> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`
      SELECT v.id FROM week_versions v JOIN weeks w ON w.id = v.week_id AND w.tenant_id = v.tenant_id
      WHERE w.athlete_id = ${athleteId}::uuid AND v.state = 'published' AND w.start_date <= ${today}::date
      ORDER BY w.start_date DESC LIMIT 1`;
    return r[0]?.id ?? null;
  }

  async nextPublishedId(athleteId: string, today: string): Promise<string | null> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`
      SELECT v.id FROM week_versions v JOIN weeks w ON w.id = v.week_id AND w.tenant_id = v.tenant_id
      WHERE w.athlete_id = ${athleteId}::uuid AND v.state = 'published' AND w.start_date > ${today}::date
      ORDER BY w.start_date ASC LIMIT 1`;
    return r[0]?.id ?? null;
  }
}
