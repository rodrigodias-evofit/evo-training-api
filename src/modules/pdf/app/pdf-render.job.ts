import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { ENV, type Env } from '../../../platform/config/index.js';
import { Db } from '../../../platform/db/index.js';
import { ForbiddenError, NotFoundError } from '../../../platform/errors/index.js';
import { QUEUES, type JobPayload } from '../../../platform/queue/index.js';
import { OBJECT_STORE, pdfKey, type ObjectStore } from '../../../platform/storage/index.js';
import { PDF_CLIENT, PdfPermanentError, type PdfClient, type PdfRenderResult } from '../infra/pdf.client.js';
import { PdfArtifactsRepository, type ArtifactRow } from '../infra/pdf-artifacts.repository.js';
import { PdfPayloadRegistry } from './payload-registry.js';

/** Quantas execuções o artefato tem: a primeira mais as novas tentativas da fila. Na última, o erro transitório vira `failed`. */
export const MAX_ATTEMPTS = QUEUES['pdf.render'].retryLimit + 1;
const TERMINAL = new Set<ArtifactRow['status']>(['ready', 'qa_failed', 'failed']);

interface Plan { artifactId: string; kind: ArtifactRow['kind']; body: unknown; fileName: string }

/**
 * Trabalhador `pdf.render` (o `objectId` é o id do artefato, L-40). Três fases:
 * 1. Transação curta: trava o artefato, conta a tentativa e monta o corpo (`provider.build`, sem rede).
 * 2. Sem transação: chama o serviço de PDF (assinado com HMAC) e guarda o arquivo no ObjectStore.
 * 3. Transação curta: trava de novo e acerta o estado (`ready`, `qa_failed` ou `failed`).
 * Trabalho repetido não gera segundo arquivo nem segunda chamada: o estado final encerra, e a trava da linha põe os trabalhadores em fila.
 * O corpo do PDF nunca vai para registro.
 */
@Injectable()
export class PdfRenderJob {
  private readonly log = new Logger('PdfRenderJob');

  constructor(
    private readonly db: Db,
    private readonly repo: PdfArtifactsRepository,
    private readonly registry: PdfPayloadRegistry,
    @Inject(PDF_CLIENT) private readonly client: PdfClient,
    @Inject(OBJECT_STORE) private readonly store: ObjectStore,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async handle(p: JobPayload): Promise<void> {
    let plan: Plan | 'gone' | null;
    try {
      plan = await this.prepare(p);
    } catch (e) {
      // O corpo não existe (versão sumiu, semana sem dia) ou o AccessGate negou dentro de `build`: repetir não resolve.
      // Tratar a negação como transitória repetiria o trabalho até MAX_ATTEMPTS e gravaria uma linha `authz.denied` por execução.
      if (e instanceof PdfPermanentError || e instanceof ForbiddenError || e instanceof NotFoundError) return this.permanent(p, e);
      return this.transient(p, e, false); // a transação desfez, inclusive a contagem da tentativa
    }
    if (plan === 'gone') return this.store.delete(pdfKey(p.tenantId, p.objectId)); // repetição depois de uma limpeza que falhou; idempotente
    if (!plan) return; // artefato já acertado: nada a fazer

    let result: PdfRenderResult;
    try {
      result = await this.client.render(plan.kind, plan.body, {
        requestId: p.requestId, timeoutMs: plan.kind === 'wod' ? this.env.PDF_TIMEOUT_MS_WOD : this.env.PDF_TIMEOUT_MS_WEEK,
      });
    } catch (e) {
      if (e instanceof PdfPermanentError) return this.permanent(p, e);
      return this.transient(p, e, true);
    }

    const key = pdfKey(p.tenantId, plan.artifactId);
    try {
      if (result.status === 'ok') await this.store.put(key, result.pdf, { contentType: 'application/pdf' });
    } catch (e) {
      return this.transient(p, e, true);
    }
    let gone: boolean;
    try {
      gone = await this.finish(p, plan, key, result);
    } catch (e) {
      return this.transient(p, e, true);
    }
    // A linha sumiu durante a chamada (apagamento da conta): o arquivo recém-gravado ficaria sem dono. Apaga fora da transação.
    // Se apagar falhar, o erro volta à fila; a repetição não acha a linha e apaga a mesma chave na fase 1.
    if (gone && result.status === 'ok') await this.store.delete(key);
  }

  /** Fase 1. `'gone'` quando o artefato não existe mais; `null` quando já está em estado final (trabalho repetido). */
  private prepare(p: JobPayload): Promise<Plan | 'gone' | null> {
    return this.db.transaction(async () => {
      const a = await this.repo.lock(p.objectId);
      if (!a) return 'gone' as const;
      if (TERMINAL.has(a.status)) return null;
      await this.repo.markRendering(a.id);
      const { body, fileName } = await this.registry.get(a.kind).build({ tenantId: p.tenantId, artifactId: a.id, requestId: p.requestId });
      return { artifactId: a.id, kind: a.kind, body, fileName };
    });
  }

  /**
   * Fase 3. Outro trabalhador pode ter acertado o artefato durante a chamada: quem chega depois só desiste.
   * Devolve `true` quando a linha do artefato não existe mais.
   */
  private finish(p: JobPayload, plan: Plan, key: string, result: PdfRenderResult): Promise<boolean> {
    return this.db.transaction(async () => {
      const a = await this.repo.lock(plan.artifactId);
      if (!a) return true;
      if (TERMINAL.has(a.status)) return false;
      if (result.status === 'qa_failed') {
        await this.repo.markQaFailed(a.id, result.qa); // nenhum arquivo foi gravado; a semana continua publicada
        return false;
      }
      await this.repo.markReady(a.id, { storageKey: key, fileName: plan.fileName, sha256: createHash('sha256').update(result.pdf).digest(), bytes: result.pdf.length, qa: result.qa });
      await this.registry.get(a.kind).onReady({ tenantId: p.tenantId, artifactId: a.id }); // `delivered_at` só aqui, com o PDF ready
      return false;
    });
  }

  /** 422 e semelhantes: repetir não resolve. */
  private async permanent(p: JobPayload, e: unknown): Promise<void> {
    this.log.error(`PDF_RENDER errorCode=PDF_RENDER_FAILED permanent=true kind=${kindOf(e)}`); // nunca a mensagem nem o corpo
    await this.db.transaction(async () => {
      const a = await this.repo.lock(p.objectId);
      if (a && !TERMINAL.has(a.status)) await this.repo.markFailed(a.id);
    });
  }

  /**
   * Erro que pode passar: a fila tenta de novo, até `MAX_ATTEMPTS` execuções. Na última, o artefato vira `failed`.
   * `counted` diz se a tentativa atual já foi contada na linha (a fase 1 desfeita não contou).
   */
  private async transient(p: JobPayload, e: unknown, counted: boolean): Promise<void> {
    this.log.error(`PDF_RENDER errorCode=PDF_RENDER_RETRY kind=${kindOf(e)}`);
    const retry = await this.db.transaction(async () => {
      const a = await this.repo.lock(p.objectId);
      if (!a || TERMINAL.has(a.status)) return false;
      const attempt = counted ? a.attempt : await this.repo.markRendering(a.id);
      if (attempt < MAX_ATTEMPTS) return true;
      await this.repo.markFailed(a.id);
      return false;
    });
    if (retry) throw e instanceof Error ? e : new Error('PDF_RENDER_RETRY'); // a fila repete com espera crescente
  }
}

const kindOf = (e: unknown): string => (e instanceof Error ? e.constructor.name : 'unknown'); // nunca a mensagem: pode trazer dado
