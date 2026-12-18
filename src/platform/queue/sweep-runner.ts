import { Injectable, Logger } from '@nestjs/common';
import { Db, GateService } from '../db/index.js';
import { SweepRegistry } from './sweep.registry.js';

/** Nome da trava de sessão da varredura (uma por banco, em qualquer instância). */
export const SWEEP_LOCK = 'evo.ops.sweep';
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

/**
 * Percorre as equipes e roda cada função da varredura no contexto da equipe. Um erro na equipe A não impede a B.
 * - Uma execução por vez no banco inteiro: `runAll` começa com uma trava de sessão (`pg_try_advisory_lock`). Se outra execução
 *   (deste ou de outro processo) já tem a trava, sai sem rodar nada e devolve `skipped: true`.
 * - Cada função tem um prazo por equipe (`tenantDeadlineMs`). Passou do prazo: conta como falha, o registro leva SWEEP_TIMEOUT e o corredor
 *   segue para a próxima. O trabalho atrasado continua até terminar, e a trava só sai depois dele.
 * - O registro leva o tempo total do ciclo (`ms`) e as contagens, nunca ids nem o conteúdo do erro.
 * - Equipe desativada (`suspended`) recebe só as funções `privacy.*`; as outras rodam só nas equipes ativas.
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
  ) {}

  async runAll(): Promise<{ ran: number; failed: number; skipped: boolean }> {
    const lock = await this.gate.trySessionLock(SWEEP_LOCK);
    if (!lock) {
      this.log.warn('SWEEP result=SKIPPED_LOCKED');
      return { ran: 0, failed: 0, skipped: true };
    }
    const started = Date.now();
    const late: Array<Promise<unknown>> = [];
    let ran = 0;
    let failed = 0;
    try {
      const tenants = await this.gate.sweepTenants();
      for (const [name, fn] of this.registry.entries()) {
        for (const t of tenants) {
          if (!t.active && !runsOnSuspended(name)) continue;
          const work = this.db.asTenant(t.id, () => fn(t.id));
          const outcome = await withDeadline(work, this.tenantDeadlineMs);
          if (outcome === 'ok') {
            ran += 1;
            continue;
          }
          failed += 1;
          if (outcome === 'timeout') {
            late.push(work.catch(() => undefined));
            this.log.error(`SWEEP errorCode=SWEEP_TIMEOUT name=${name}`);
          } else {
            this.log.error(`SWEEP errorCode=SWEEP_FAILED name=${name}`); // nunca o conteúdo do erro: pode trazer dado
          }
        }
      }
    } finally {
      this.log.log(`SWEEP result=DONE ms=${Date.now() - started} ran=${ran} failed=${failed} late=${late.length}`);
      // Com trabalho atrasado ainda em curso, a trava fica até ele terminar: outra execução não roda junto com ele.
      if (late.length > 0) void Promise.allSettled(late).then(() => lock.release());
      else await lock.release();
    }
    return { ran, failed, skipped: false };
  }
}
