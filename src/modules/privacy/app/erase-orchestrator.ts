import { Inject, Injectable, Logger } from '@nestjs/common';
import { Clock } from '../../../platform/clock/index.js';
import { Db } from '../../../platform/db/index.js';
import { ACCOUNT_LIFECYCLE, type AccountLifecycle } from '../../../platform/ports/index.js';
import { PersonalDataRegistry, type PersonalDataParticipant } from '../../../platform/privacy/index.js';
import { DeletionRepository, type Cleanup } from '../infra/deletion.repository.js';

/** Etapa que falhou; vira `deletion_requests.failure_code`. */
type Stage = 'start' | 'health' | 'rest' | 'finalize' | 'final_pass' | 'queue' | 'mark';

class StageError extends Error {
  constructor(readonly stage: Stage, readonly cause: unknown) {
    super(stage);
  }
}

/**
 * Orquestrador do apagamento da conta (HIST-ET-027, trabalho `privacy.erase`). Cada passo é idempotente: a repetição pula o que já saiu.
 * 1. Fase `health` numa transação (dado de saúde primeiro; marca `health_purged_at`). 2. Fase `rest` noutra transação.
 * 3. Fora de transação, `finalize` de cada participante (arquivos), com o que ficou em `cleanup`.
 * 4. Passada final (L-68): as fases `health` e `rest` de novo, numa transação (apagam o que uma escrita que já tinha passado pela checagem
 *    gravou depois da primeira passada), e `finalize` de novo, com `cleanup` relido. A mídia busca de novo foto `pending` ou `active` do aluno e a apaga;
 *    o PDF e a exportação apagam de novo as chaves determinísticas (arquivo gravado por um trabalho em curso depois da linha apagada).
 *    O módulo `privacy` não importa `media` (limites de módulo): a busca de foto fica no participante da mídia.
 * 5. Trabalhos do pg-boss com `objectId` apagado. 6. Usuário vira marcador. 7. `done`.
 * Falha: `failed` com o nome da etapa, e o erro sobe (a fila repete). O registro leva só a etapa e o resultado.
 */
@Injectable()
export class EraseOrchestrator {
  private readonly log = new Logger('PrivacyErase');

  constructor(
    private readonly db: Db,
    private readonly repo: DeletionRepository,
    private readonly registry: PersonalDataRegistry,
    private readonly clock: Clock,
    @Inject(ACCOUNT_LIFECYCLE) private readonly lifecycle: AccountLifecycle,
  ) {}

  async run(deletionId: string): Promise<void> {
    try {
      await this.steps(deletionId);
    } catch (e) {
      const stage = e instanceof StageError ? e.stage : 'start';
      await this.db.transaction(() => this.repo.markFailed(deletionId, stage, this.clock.now()));
      this.log.error(`ERASE result=FAILED stage=${stage}`);
      throw e instanceof StageError ? e.cause : e;
    }
  }

  private async steps(deletionId: string): Promise<void> {
    const d = await this.db.transaction(() => this.repo.markRunning(deletionId, this.clock.now()));
    if (!d) {
      this.log.log('ERASE result=SKIPPED');
      return;
    }
    const participants: readonly PersonalDataParticipant[] = this.registry.all();
    const ctx = this.repo.eraseContext(deletionId);
    await this.stage('health', () =>
      this.db.transaction(async () => {
        for (const p of participants) await p.erase(d.userId, 'health', ctx);
        await this.repo.setHealthPurged(deletionId, this.clock.now());
      }),
    );
    await this.stage('rest', () =>
      this.db.transaction(async () => {
        for (const p of participants) await p.erase(d.userId, 'rest', ctx);
      }),
    );
    const finalize = async (): Promise<Cleanup> => {
      const cleanup = await this.db.transaction(() => this.repo.readCleanup(deletionId));
      for (const p of participants) await p.finalize?.(d.userId, cleanup);
      return cleanup;
    };
    await this.stage('finalize', finalize);
    const cleanup = await this.stage('final_pass', async () => {
      await this.db.transaction(async () => {
        for (const p of participants) await p.erase(d.userId, 'health', ctx);
        for (const p of participants) await p.erase(d.userId, 'rest', ctx);
      });
      return finalize();
    });
    await this.stage('queue', () =>
      this.db.transaction(() => this.repo.purgeJobs(d.tenantId, [...(cleanup.objects ?? []), ...(cleanup.photos ?? [])])),
    );
    await this.stage('mark', async () => {
      await this.lifecycle.markErased(d.userId);
      await this.db.transaction(() => this.repo.markDone(deletionId, this.clock.now()));
    });
    this.log.log('ERASE result=DONE');
  }

  private async stage<T>(stage: Stage, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      throw new StageError(stage, e);
    }
  }
}
