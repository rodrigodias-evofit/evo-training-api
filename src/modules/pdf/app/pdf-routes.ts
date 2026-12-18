import { Injectable, Inject } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { settleIdempotentResponse } from '../../../platform/idempotency/index.js';
import { currentContext, type Actor } from '../../../platform/tenancy/index.js';
import { OBJECT_STORE, StorageNotFound, type ObjectStore } from '../../../platform/storage/index.js';
import type { z } from 'zod';
import type { pdfMetaSchema, requestPdfResponseSchema } from '../api/dto.js';
import { PdfArtifactsRepository, type ArtifactRow } from '../infra/pdf-artifacts.repository.js';
import { PdfPayloadRegistry, type PdfSubjectAccess } from './payload-registry.js';
import { PdfRequester } from './pdf-requester.js';
import { suggestionFor } from './qa-suggestions.js';

export type PdfMeta = z.infer<typeof pdfMetaSchema>;
export type RequestPdfResponse = z.infer<typeof requestPdfResponseSchema>;
export interface PdfFile { bytes: Buffer; fileName: string; sha256Hex: string }

/** Rotas 59 e 60. O acesso ao objeto (versão da semana) é do provedor registrado; este serviço só conhece o artefato. */
@Injectable()
export class PdfRoutes {
  constructor(
    private readonly db: Db,
    private readonly repo: PdfArtifactsRepository,
    private readonly registry: PdfPayloadRegistry,
    private readonly requester: PdfRequester,
    @Inject(OBJECT_STORE) private readonly store: ObjectStore,
  ) {}

  /**
   * Rota 59. Uma transação, sem rede: o artefato, o trabalho e a resposta da chave de idempotência entram juntos.
   * Com a resposta gravada junto, a repetição da chave depois de uma queda devolve o mesmo artefato e não renderiza de novo.
   */
  request(actor: Actor, versionId: string): Promise<RequestPdfResponse> {
    return this.db.transaction(async () => {
      const access = await this.registry.get('week').authorize(actor, versionId); // 404 antes de qualquer outra resposta
      if (access.state !== 'published') throw new AppError('WEEK_NOT_PUBLISHED', 409, [{ state: access.state }]);
      await this.repo.lockVersion(versionId); // dois pedidos ao mesmo tempo: o segundo espera e vê o artefato do primeiro
      const last = await this.repo.latestOfVersion(versionId);
      let out: RequestPdfResponse;
      if (last && (last.status === 'pending' || last.status === 'rendering')) out = { artifactId: last.id, status: last.status };
      else {
        const ctx = currentContext();
        if (!ctx?.tenantId) throw new Error('PDF_REQUIRES_TENANT'); // a transação já abriu na equipe: sem ela é erro de programa
        out = { artifactId: await this.requester.create(this.db.client(), { tenantId: ctx.tenantId, versionId, requestId: ctx.requestId }), status: 'pending' };
      }
      await settleIdempotentResponse(this.db, out);
      return out;
    });
  }

  /** Rota 60 com `meta=1`: sempre o estado, nunca erro de PDF. */
  meta(actor: Actor, versionId: string): Promise<PdfMeta> {
    return this.db.transaction(async () => {
      const { access, last } = await this.load(actor, versionId);
      return toMeta(last, access);
    });
  }

  /** Rota 60 sem `meta`. A leitura do arquivo acontece fora da transação. */
  async file(actor: Actor, versionId: string): Promise<PdfFile> {
    const { access, last } = await this.db.transaction(() => this.load(actor, versionId));
    if (last?.status === 'qa_failed' && access.viewer === 'coach') throw new AppError('PDF_QA_FAILED', 409, [{ problems: problemsOf(last) }]);
    if (last?.status !== 'ready' || !last.storageKey || !last.fileName || !last.sha256) throw new AppError('PDF_NOT_READY', 409); // inclui qa_failed para o aluno
    try {
      return { bytes: await this.store.get(last.storageKey), fileName: last.fileName, sha256Hex: last.sha256.toString('hex') };
    } catch (e) {
      if (e instanceof StorageNotFound) throw new AppError('PDF_NOT_READY', 409); // o objeto sumiu do armazenamento
      throw e;
    }
  }

  private async load(actor: Actor, versionId: string): Promise<{ access: PdfSubjectAccess; last: ArtifactRow | null }> {
    const access = await this.registry.get('week').authorize(actor, versionId);
    return { access, last: await this.repo.latestOfVersion(versionId) };
  }
}

const problemsOf = (a: ArtifactRow): PdfMeta['problems'] =>
  (a.qa?.problems ?? []).slice(0, 50).map((p) => ({ code: p.code.slice(0, 40), page: p.page !== null && p.page >= 1 && p.page <= 20 ? p.page : null, detail: p.detail.slice(0, 300), suggestion: suggestionFor(a.kind, p.code) }));

/** O aluno nunca vê `qa_failed`, motivo nem problemas (L-109): para ele `qa_failed` é `failed`. A rota 81 (WOD, HIST-ET-022) usa a mesma regra. */
export function toMeta(a: ArtifactRow | null, access: PdfSubjectAccess): PdfMeta {
  const deliveredAt = access.deliveredAt?.toISOString() ?? null;
  if (!a) return { artifactId: null, status: 'none', fileName: null, pages: null, bytes: null, generatedAt: null, failureCode: null, problems: [], deliveredAt };
  const coach = access.viewer === 'coach';
  const ready = a.status === 'ready';
  return {
    artifactId: a.id,
    status: !coach && a.status === 'qa_failed' ? 'failed' : a.status,
    fileName: ready ? a.fileName : null,
    pages: ready ? a.pages : null,
    bytes: ready ? a.bytes : null,
    generatedAt: ready ? (a.generatedAt?.toISOString() ?? null) : null,
    failureCode: coach ? a.failureCode : null,
    problems: coach && a.status === 'qa_failed' ? problemsOf(a) : [],
    deliveredAt,
  };
}
