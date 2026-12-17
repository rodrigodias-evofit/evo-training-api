import { Injectable } from '@nestjs/common';
import type { Actor } from '../../../platform/tenancy/index.js';
import type { PdfKind } from '../infra/pdf-artifacts.repository.js';

export type { PdfKind };

/** O que a rota 59 e a rota 60 precisam saber do objeto dono do PDF, depois que o provedor conferiu o acesso. */
export interface PdfSubjectAccess {
  /** `athlete`: o próprio aluno (vê só estado simples). `coach`: o treinador vinculado. */
  viewer: 'coach' | 'athlete';
  /** Estado do objeto (para a semana: o estado da versão). A rota 59 só aceita `published`. */
  state: string;
  /** Entrega da versão ao aluno (RF-7.9), para o campo `deliveredAt` da rota 60. */
  deliveredAt: Date | null;
}

export interface PdfSourceProvider {
  /** Fase 1 (dentro de transação): lê tudo e monta o corpo. Sem rede. `artifactId` é o id da linha de pdf_artifacts. */
  build(i: { tenantId: string; artifactId: string; requestId: string }): Promise<{ body: unknown; fileName: string }>;
  /** Fase 3 (transação): chamado quando o PDF fica ready. */
  onReady(i: { tenantId: string; artifactId: string }): Promise<void>;
  /**
   * Rotas 59 e 60 (transação da rota): confere o acesso de `actor` ao objeto `subjectId` (para a semana, o id da versão).
   * Objeto inexistente, de outra equipe ou sem vínculo: lança NotFoundError (o corpo é o mesmo nos três casos).
   */
  authorize(actor: Actor, subjectId: string): Promise<PdfSubjectAccess>;
}

/** O módulo `pdf` não importa `weeks` nem `wods`: cada um se registra aqui no `onModuleInit`. */
@Injectable()
export class PdfPayloadRegistry {
  private readonly providers = new Map<PdfKind, PdfSourceProvider>();

  /** Recusa registro duplicado do mesmo kind. */
  register(kind: PdfKind, p: PdfSourceProvider): void {
    if (this.providers.has(kind)) throw new Error(`provedor de PDF já registrado: ${kind}`);
    this.providers.set(kind, p);
  }

  /** Kind sem provedor: erro de programa. */
  get(kind: PdfKind): PdfSourceProvider {
    const p = this.providers.get(kind);
    if (!p) throw new Error(`sem provedor de PDF para ${kind}`);
    return p;
  }
}
