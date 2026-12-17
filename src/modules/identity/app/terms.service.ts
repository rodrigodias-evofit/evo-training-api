import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { TermsRepository } from '../infra/terms.repository.js';

@Injectable()
export class TermsService {
  constructor(
    private readonly db: Db,
    private readonly terms: TermsRepository,
  ) {}

  documents(actor: Actor) {
    return this.db.transaction(async () => {
      const rows = await this.terms.currentWithAcceptance(actor.userId);
      return {
        documents: rows.map((r) => ({
          docKind: r.doc_kind,
          version: r.version,
          bodyPt: r.body_pt,
          publishedAt: r.published_at.toISOString(),
          accepted: r.accepted_at !== null,
          acceptedAt: r.accepted_at ? r.accepted_at.toISOString() : null,
        })),
      };
    });
  }

  /** `termsPending` = versões vigentes sem aceite deste usuário. */
  async pending(actor: Actor): Promise<{ docKind: 'terms' | 'privacy'; version: number }[]> {
    const rows = await this.terms.currentWithAcceptance(actor.userId);
    return rows.filter((r) => r.accepted_at === null).map((r) => ({ docKind: r.doc_kind, version: r.version }));
  }

  accept(actor: Actor, docKind: 'terms' | 'privacy', version: number): Promise<void> {
    return this.db.transaction(async () => {
      const current = (await this.terms.currentWithAcceptance(actor.userId)).find((r) => r.doc_kind === docKind);
      if (!current || current.version !== version) throw new AppError('VALIDATION_FAILED', 422);
      await this.terms.accept(actor.userId, docKind, version);
    });
  }
}
