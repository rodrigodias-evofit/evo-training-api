import { Injectable, Logger } from '@nestjs/common';
import { Db, GateService } from '../db/index.js';
import { RetentionRegistry, SweepRegistry, type GlobalSweepFn, type SweepFn } from './sweep.registry.js';

/** Nome da trava de sessão da varredura (uma por banco, em qualquer instância). */
export const SWEEP_LOCK = 'evo.ops.sweep';
/** Nome da trava do trabalho diário de retenção. É outra trava: a varredura de 5 minutos não espera a retenção. */
export const RETENTION_LOCK = 'evo.ops.retention';
/** Prazo padrão de cada função em cada equipe. */
export const SWEEP_TENANT_DEADLINE_MS = 120_000;
/** Funções que rodam também na equipe desativada: exportação vencida e apagamento preso não esperam a equipe voltar. */
const runsOnSuspended = (name: string): boolean => name.startsWith('privacy.');

type Outcome = 'ok' | 'failed' | 'timeout';

async function withDeadline(work: Promise<void>, ms: number): Promise<Outcome> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<Outcome>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), ms);
    timer.unref();
  });
  try {
    return await Promise.race([work.then((): Outcome => 'ok', (): Outcome => 'failed'), late]);
  } finally {
    clearTimeout(timer);
  }
}

interface Pass {
  lock: string;
  label: 'SWEEP' | 'RETENTION';
  entries: Array<[string, SweepFn]>;
  onSuspended: (name: string) => boolean;
  globals: Array<[string, GlobalSweepFn]>;
}

/**
 * Percorre as equipes e roda cada função no contexto da equipe. Um erro na equipe A não impede a B.
 * - Uma execução por vez no banco inteiro: cada passada começa com uma trava de sessão (`pg_try_advisory_lock`). Se outra execução
 *   (deste ou de outro processo) já tem a trava, sai sem rodar nada e devolve `skipped: true`.
 * - Cada função tem um prazo por equipe (`tenantDeadlineMs`). Passou do prazo: conta como falha, o registro leva SWEEP_TIMEOUT e o corredor
 *   segue para a próxima. O trabalho atrasado continua até terminar, e a trava só sai depois dele.
 * - O registro leva o tempo total do ciclo (`ms`) e as contagens, nunca ids nem o conteúdo do erro.
 * - `runAll` (a cada 5 minutos): equipe desativada (`suspended`) recebe só as funções `privacy.*`.
 * - `runDaily` (uma vez por dia, `ops.retention`): todas as funções do RetentionRegistry em toda equipe, ativa ou desativada, e depois
 *   as funções globais (sem equipe), com o mesmo prazo.
 */
@Injectable()
export class SweepRunner {
  private readonly log = new Logger('SweepRunner');
  /** Prazo de cada função em cada equipe, em milissegundos. O teste pode encurtar. */
  tenantDeadlineMs = SWEEP_TENANT_DEADLINE_MS;

  constructor(
    private readonly gate: GateService,
    private readonly db: Db,
    private readonly registry: SweepRegistry,
    private readonly retention: RetentionRegistry,
  ) {}

  runAll(): Promise<{ ran: number; failed: number; skipped: boolean }> {
    return this.pass({ lock: SWEEP_LOCK, label: 'SWEEP', entries: this.registry.entries(), onSuspended: runsOnSuspended, globals: [] });
  }

  runDaily(): Promise<{ ran: number; failed: number; skipped: boolean }> {
    return this.pass({ lock: RETENTION_LOCK, label: 'RETENTION', entries: this.retention.entries(), onSuspended: () => true, globals: this.retention.globals() });
  }

  private async pass(p: Pass): Promise<{ ran: number; failed: number; skipped: boolean }> {
    const lock = await this.gate.trySessionLock(p.lock);
    if (!lock) {
      this.log.warn(`${p.label} result=SKIPPED_LOCKED`);
      return { ran: 0, failed: 0, skipped: true };
    }
    const started = Date.now();
    const late: Array<Promise<unknown>> = [];
    let ran = 0;
    let failed = 0;
    const settle = async (name: string, work: Promise<void>): Promise<void> => {
      const outcome = await withDeadline(work, this.tenantDeadlineMs);
      if (outcome === 'ok') {
        ran += 1;
        return;
      }
      failed += 1;
      if (outcome === 'timeout') {
        late.push(work.catch(() => undefined));
        this.log.error(`${p.label} errorCode=SWEEP_TIMEOUT name=${name}`);
      } else {
        this.log.error(`${p.label} errorCode=SWEEP_FAILED name=${name}`); // nunca o conteúdo do erro: pode trazer dado
      }
    };
    try {
      const tenants = await this.gate.sweepTenants();
      for (const [name, fn] of p.entries) {
        for (const t of tenants) {
          if (!t.active && !p.onSuspended(name)) continue;
          await settle(name, this.db.asTenant(t.id, () => fn(t.id)));
        }
      }
      for (const [name, fn] of p.globals) await settle(name, fn());
    } finally {
      this.log.log(`${p.label} result=DONE ms=${Date.now() - started} ran=${ran} failed=${failed} late=${late.length}`);
      // Com trabalho atrasado ainda em curso, a trava fica até ele terminar: outra execução não roda junto com ele.
      if (late.length > 0) void Promise.allSettled(late).then(() => lock.release());
      else await lock.release();
    }
    return { ran, failed, skipped: false };
  }
}
