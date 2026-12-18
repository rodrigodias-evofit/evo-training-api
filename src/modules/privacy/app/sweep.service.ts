import { Inject, Injectable, Logger } from '@nestjs/common';
import { Clock } from '../../../platform/clock/index.js';
import { Db } from '../../../platform/db/index.js';
import { BossService } from '../../../platform/queue/index.js';
import { OBJECT_STORE, type ObjectStore } from '../../../platform/storage/index.js';
import { DeletionRepository } from '../infra/deletion.repository.js';
import { ExportRepository } from '../infra/export.repository.js';

const MIN = 60_000;
const EXPORT_STUCK_MS = 120 * MIN;
const EXPORT_MAX_REQUEUES = 3;
const ERASE_STALE_MS = 30 * MIN;
const ERASE_FAILED_MS = 60 * MIN;
const ERASE_MAX_REQUEUES = 5;

/**
 * Limpeza periódica (HIST-ET-027), registrada no SweepRegistry: `privacy.exports`, `privacy.erasures` e `privacy.expired`.
 * Cada função recebe a equipe já no contexto (L-72), é idempotente e registra só contagens, nunca ids.
 */
@Injectable()
export class PrivacySweep {
  private readonly log = new Logger('PrivacySweep');

  constructor(
    private readonly db: Db,
    private readonly exports: ExportRepository,
    private readonly deletions: DeletionRepository,
    private readonly boss: BossService,
    private readonly clock: Clock,
    @Inject(OBJECT_STORE) private readonly store: ObjectStore,
  ) {}

  /** Exportação vencida: lê (transação curta), apaga o objeto fora de transação (N13) e só então marca `deleted`. Presa: volta à fila. */
  async exports_(): Promise<void> {
    const expired = await this.db.transaction(() => this.exports.expiredReady(this.clock.now()));
    for (const e of expired) if (e.storage_key) await this.store.delete(e.storage_key);
    const deleted = await this.db.transaction(() => this.exports.markDeleted(expired.map((e) => e.id), this.clock.now()));
    let requeued = 0;
    let stuck = 0;
    await this.db.transaction(async () => {
      const now = this.clock.now();
      for (const s of await this.exports.stuck(new Date(now.getTime() - EXPORT_STUCK_MS))) {
        if (s.requeues >= EXPORT_MAX_REQUEUES) {
          await this.exports.setStatus(s.id, 'failed', now, 'STUCK');
          stuck += 1;
          continue;
        }
        await this.exports.requeue(s.id, now);
        await this.boss.enqueue('privacy.export', s.id);
        requeued += 1;
      }
    });
    this.log.log(`ops.sweep privacy: exports=${deleted} export_requeued=${requeued} export_stuck=${stuck}`);
  }

  /** Apagamento parado há 30 min volta à fila; `failed` há 1 h volta até 5 vezes (L-71); depois disso só o alerta `erase_stuck=N`. */
  async erasures(): Promise<void> {
    let requeued = 0;
    let stuck = 0;
    await this.db.transaction(async () => {
      const now = this.clock.now();
      for (const d of await this.deletions.openStale(new Date(now.getTime() - ERASE_STALE_MS))) {
        await this.deletions.touch(d.id, now, false);
        await this.boss.enqueue('privacy.erase', d.id);
        requeued += 1;
      }
      for (const d of await this.deletions.failedStale(new Date(now.getTime() - ERASE_FAILED_MS))) {
        if (d.requeues >= ERASE_MAX_REQUEUES) {
          stuck += 1;
          continue;
        }
        await this.deletions.touch(d.id, now, true);
        await this.boss.enqueue('privacy.erase', d.id);
        requeued += 1;
      }
    });
    if (stuck > 0) this.log.warn(`ops.sweep privacy: erase_stuck=${stuck}`);
    this.log.log(`ops.sweep privacy: deletions=${requeued}`);
  }

  /** Linhas vencidas sem dado útil. `ai_requests` de mais de 13 meses só sai sem referência em `meal_analyses` nem em `week_versions`. */
  async expired(): Promise<void> {
    const counts = await this.db.transaction(async () => {
      const c = this.db.client();
      const now = this.clock.now();
      const days = (n: number) => new Date(now.getTime() - n * 24 * 3600_000);
      const resets = await c.$executeRaw`DELETE FROM password_resets WHERE expires_at < ${days(7)}::timestamptz`;
      const invites = await c.$executeRaw`DELETE FROM invites WHERE expires_at < ${days(7)}::timestamptz`;
      const sessions = await c.$executeRaw`
        DELETE FROM sessions WHERE (revoked_at IS NOT NULL AND revoked_at < ${days(90)}::timestamptz) OR expires_at < ${days(90)}::timestamptz`;
      const idem = await c.$executeRaw`DELETE FROM idempotency_keys WHERE created_at < ${new Date(now.getTime() - 48 * 3600_000)}::timestamptz`;
      const monthsAgo = new Date(now);
      monthsAgo.setUTCMonth(monthsAgo.getUTCMonth() - 13);
      const ai = await c.$executeRaw`
        DELETE FROM ai_requests ar WHERE ar.created_at < ${monthsAgo}::timestamptz
          AND NOT EXISTS (SELECT 1 FROM meal_analyses ma WHERE ma.tenant_id = ar.tenant_id AND ma.ai_request_id = ar.id)
          AND NOT EXISTS (SELECT 1 FROM week_versions wv WHERE wv.tenant_id = ar.tenant_id AND wv.ai_request_id = ar.id)`;
      return { tokens: resets + invites, sessions, idem, ai };
    });
    this.log.log(`ops.sweep privacy: expired_tokens=${counts.tokens} expired_sessions=${counts.sessions} expired_idempotency=${counts.idem} expired_ai=${counts.ai}`);
  }
}
