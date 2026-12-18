import { Inject, Injectable } from '@nestjs/common';
import type { EraseContext, ErasePhase, ExportEntry, PersonalDataParticipant } from '../../../platform/privacy/index.js';
import { OBJECT_STORE, type ObjectStore } from '../../../platform/storage/index.js';
import { ExportRepository } from '../infra/export.repository.js';
import { exportKey } from './export.job.js';

/**
 * Participante de dados pessoais do módulo `privacy` (HIST-ET-027). Fase `rest`: as exportações do usuário. Antes de apagar as linhas,
 * lembra a chave determinística de TODA exportação (`exportKeys`; um `privacy.export` em curso grava o arquivo depois) e os ids (`objects`, N12).
 * `deletion_requests` fica (L-8): é a prova do apagamento. Não exporta nada (o pedido de exportação não é dado do aluno).
 */
@Injectable()
export class PrivacyPrivacyParticipant implements PersonalDataParticipant {
  readonly module = 'privacy';
  readonly tables = ['export_requests'] as const;
  readonly keeps = ['deletion_requests'] as const;
  readonly order = 120;

  constructor(
    private readonly repo: ExportRepository,
    @Inject(OBJECT_STORE) private readonly store: ObjectStore,
  ) {}

  async *export(): AsyncIterable<ExportEntry> {
    return;
  }

  async erase(athleteId: string, phase: ErasePhase, ctx: EraseContext): Promise<void> {
    if (phase !== 'rest') return;
    const rows = await this.repo.ofUser(athleteId);
    if (!rows.length) return;
    await ctx.remember('exportKeys', rows.map((r) => exportKey(r.tenant_id, r.id)));
    await ctx.remember('objects', rows.map((r) => r.id));
    await this.repo.deleteOfUser(athleteId);
  }

  async finalize(_athleteId: string, cleanup: Readonly<Record<string, readonly string[]>>): Promise<void> {
    for (const key of cleanup.exportKeys ?? []) await this.store.delete(key);
  }
}
