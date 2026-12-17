import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';

export interface TermsDocRow {
  doc_kind: 'terms' | 'privacy';
  version: number;
  body_pt: string;
  published_at: Date;
  accepted_at: Date | null;
}

@Injectable()
export class TermsRepository {
  constructor(private readonly db: Db) {}

  /** Versão vigente = maior `version` por `kind`, com o aceite deste usuário (se houver). */
  currentWithAcceptance(userId: string): Promise<TermsDocRow[]> {
    return this.db.client().$queryRaw<TermsDocRow[]>`
      SELECT c.kind AS doc_kind, c.version::int AS version, c.body_pt, c.published_at, a.accepted_at
      FROM (SELECT DISTINCT ON (kind) kind, version, body_pt, published_at
              FROM consent_texts WHERE kind IN ('terms','privacy') ORDER BY kind, version DESC) c
      LEFT JOIN terms_acceptances a
        ON a.user_id = ${userId}::uuid AND a.doc_kind = c.kind AND a.version = c.version
      ORDER BY c.kind DESC`;
  }

  /** Repetir o aceite não duplica. */
  async accept(userId: string, docKind: string, version: number): Promise<void> {
    await this.db.client().$executeRaw`
      INSERT INTO terms_acceptances (tenant_id, user_id, doc_kind, version)
      VALUES (app_tenant_id(), ${userId}::uuid, ${docKind}, ${version}::smallint)
      ON CONFLICT (user_id, doc_kind, version) DO NOTHING`;
  }

  /** Versões vigentes (maior `version` por `kind`), sem aceite. */
  currentDocuments(): Promise<{ doc_kind: 'terms' | 'privacy'; version: number; body_pt: string }[]> {
    return this.db.client().$queryRaw<{ doc_kind: 'terms' | 'privacy'; version: number; body_pt: string }[]>`
      SELECT DISTINCT ON (kind) kind AS doc_kind, version::int AS version, body_pt
      FROM consent_texts WHERE kind IN ('terms','privacy') ORDER BY kind DESC, version DESC`;
  }
}
