import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { PgBoss } from 'pg-boss';
import { ENV, type Env } from '../config/index.js';
import { Db, PrismaService } from '../db/index.js';
import { enqueueInTx } from './enqueue.js';
import { JobRegistry } from './job-registry.js';
import { QUEUES, type QueueName } from './queues.js';
import { SweepRunner } from './sweep-runner.js';
import { TenantJob, type JobPayload } from './tenant-job.js';
import { currentContext } from '../tenancy/index.js';

export const SWEEP_CRON = '*/5 * * * *';
/** Retenção diária (prazos de guarda): 03:30 no horário de Brasília. */
export const RETENTION_CRON = '30 3 * * *';
export const RETENTION_TZ = 'America/Sao_Paulo';
export const START_RETRY_MS = 5_000;

/**
 * Fila do sistema. Conecta com o papel `app` (sem migrar o esquema: `scripts/migrate-pgboss.mjs` faz isso).
 * `EVO_ROLE=api` só enfileira; `all` e `worker` também tratam os trabalhos. Em teste (`NODE_ENV=test`) os trabalhadores só rodam dentro de `drain()`.
 */
@Injectable()
export class BossService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('BossService');
  readonly boss: PgBoss;
  private started = false;
  private workersOn = false;
  private stopping: Promise<void> | null = null;
  private retry: NodeJS.Timeout | null = null;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly db: Db,
    private readonly prisma: PrismaService,
    private readonly jobs: JobRegistry,
    private readonly runner: SweepRunner,
  ) {
    const background = env.EVO_ROLE !== 'api' && env.NODE_ENV !== 'test'; // em teste nenhum relógio roda sozinho: `drain()` e a varredura são chamados pelo teste
    this.boss = new PgBoss({ connectionString: env.DATABASE_URL, schema: 'pgboss', migrate: false, createSchema: false, max: 4, supervise: background, schedule: background, registerInstance: false });
    this.boss.on('error', () => this.log.error('QUEUE errorCode=BOSS_ERROR')); // nunca a mensagem: ela pode trazer o SQL com o payload
    prisma.onClose(() => this.stop()); // o pool do banco só fecha depois que o trabalho em andamento termina
  }

  /**
   * Liga a fila sem travar a subida da API: com o banco fora do ar a API sobe, o `/readyz` responde 503,
   * e a fila tenta de novo a cada START_RETRY_MS até conectar ou até a parada.
   */
  async onApplicationBootstrap(): Promise<void> {
    await this.tryStart();
  }

  private async tryStart(): Promise<void> {
    this.retry = null;
    if (this.stopping) return;
    try {
      await this.boss.start();
    } catch {
      this.log.error('QUEUE errorCode=BOSS_START_FAILED'); // nunca a mensagem: pode trazer o endereço do banco
      if (!this.stopping) { this.retry = setTimeout(() => { void this.tryStart(); }, START_RETRY_MS); this.retry.unref(); }
      return;
    }
    this.started = true;
    if (this.env.EVO_ROLE === 'api' || this.env.NODE_ENV === 'test') return;
    await this.startWorkers();
    await this.boss.schedule('ops.sweep', SWEEP_CRON);
    await this.boss.schedule('ops.retention', RETENTION_CRON, null, { tz: RETENTION_TZ });
  }

  /** Enfileira na transação atual. Exige transação e equipe no contexto. */
  async enqueue(queue: QueueName, objectId: string): Promise<void> {
    const ctx = currentContext();
    if (!ctx?.tenantId) throw new Error('enqueue exige a equipe no contexto');
    const payload: JobPayload = { tenantId: ctx.tenantId, objectId, requestId: ctx.requestId.slice(0, 64) };
    await enqueueInTx(this.boss, this.db.client(), queue, payload);
  }

  async startWorkers(): Promise<void> {
    if (this.workersOn) return;
    this.workersOn = true;
    for (const [queue, handler] of this.jobs.entries()) {
      await this.boss.work(queue, { batchSize: 1, localConcurrency: QUEUES[queue].concurrency, pollingIntervalSeconds: 2 }, TenantJob(this.db, handler));
    }
    await this.boss.work('ops.sweep', { batchSize: 1, localConcurrency: 1, pollingIntervalSeconds: 30 }, async () => {
      await this.runner.runAll();
    });
    await this.boss.work('ops.retention', { batchSize: 1, localConcurrency: 1, pollingIntervalSeconds: 60 }, async () => {
      await this.runner.runDaily();
    });
  }

  async stopWorkers(): Promise<void> {
    if (!this.workersOn) return;
    this.workersOn = false;
    for (const queue of [...this.jobs.entries().map(([q]) => q), 'ops.sweep', 'ops.retention']) await this.boss.offWork(queue, { wait: true });
  }

  /** Só em teste: trata agora os trabalhos pendentes, espera acabar e para os trabalhadores (nenhum relógio decide). */
  async drain(queue?: QueueName): Promise<{ processed: number; failed: number }> {
    if (this.env.NODE_ENV !== 'test') throw new Error('drain só existe em teste');
    await this.startWorkers();
    try {
      const r = queue ? await this.boss.drain(queue) : await this.boss.drain();
      return { processed: r.processed, failed: r.failed };
    } finally {
      await this.stopWorkers();
    }
  }

  /** Espera o trabalho em andamento terminar (até QUEUE_STOP_TIMEOUT_MS) e fecha as conexões. Pode ser chamado mais de uma vez. */
  stop(): Promise<void> {
    if (this.retry) { clearTimeout(this.retry); this.retry = null; }
    if (!this.started) { this.stopping ??= Promise.resolve(); return this.stopping; }
    this.stopping ??= this.boss.stop({ graceful: true, close: true, timeout: this.env.QUEUE_STOP_TIMEOUT_MS }).catch(() => undefined);
    return this.stopping;
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop();
  }
}
