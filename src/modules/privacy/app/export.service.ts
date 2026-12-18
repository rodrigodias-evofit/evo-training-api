import { Inject, Injectable } from '@nestjs/common';
import { Clock } from '../../../platform/clock/index.js';
import { ENV, type Env } from '../../../platform/config/index.js';
import { open, rewrapBatch, type KeyBatch, type KeyRing } from '../../../platform/crypto/index.js';
import { Db } from '../../../platform/db/index.js';
import { AppError, NotFoundError } from '../../../platform/errors/index.js';
import { settleIdempotentResponse } from '../../../platform/idempotency/index.js';
import { BossService } from '../../../platform/queue/index.js';
import { OBJECT_STORE, type ObjectStore } from '../../../platform/storage/index.js';
import { currentContext, type Actor } from '../../../platform/tenancy/index.js';
import { AuditService } from '../../audit/index.js';
import { EXPORT_LIMITS } from '../api/privacy.dto.js';
import { ExportRepository, type ExportRow } from '../infra/export.repository.js';
import { exportLinkUrl } from './download-token.js';
import { PasswordThrottle } from './password-throttle.js';

export const PRIVACY_KEYRING = Symbol('PRIVACY_KEYRING');
const DAY_MS = 24 * 3600_000;

/** Rotas 97 a 100 (HIST-ET-027). O aluno só atua sobre as próprias exportações, por `actor.userId`. */
@Injectable()
export class ExportService {
  constructor(
    private readonly db: Db,
    private readonly repo: ExportRepository,
    private readonly audit: AuditService,
    private readonly boss: BossService,
    private readonly clock: Clock,
    private readonly throttle: PasswordThrottle,
    @Inject(ENV) private readonly env: Env,
    @Inject(OBJECT_STORE) private readonly store: ObjectStore,
    @Inject(PRIVACY_KEYRING) private readonly ring: KeyRing,
  ) {}

  /**
   * Rota 97: pedido, auditoria, trabalho e a resposta da chave de idempotência na mesma transação. Um pedido aberto: 409. Quatro no dia: 429.
   * Com a resposta gravada junto, a repetição da chave depois de uma queda devolve o mesmo `exportId` e não cria outro pedido.
   */
  request(actor: Actor): Promise<{ exportId: string }> {
    return this.db.transaction(async () => {
      const now = this.clock.now();
      if (!(await this.repo.lockUser(actor.userId))) throw new AppError('AUTH_REQUIRED', 401);
      if (await this.repo.hasOpen(actor.userId)) throw new AppError('CONFLICT', 409);
      const since = new Date(now.getTime() - DAY_MS);
      if ((await this.repo.countSince(actor.userId, since)) >= EXPORT_LIMITS.perDay) throw new AppError('RATE_LIMITED', 429, [], 3600);
      const exportId = await this.repo.insert(actor.userId, now);
      await this.audit.record('export.request', { objectType: 'export_request', objectId: exportId, subjectUserId: actor.userId });
      await this.boss.enqueue('privacy.export', exportId);
      const out = { exportId };
      await settleIdempotentResponse(this.db, out);
      return out;
    });
  }

  /** Rota 98: as últimas 10. Uma `ready` vencida aparece como `expired` antes de a limpeza passar. */
  list(actor: Actor) {
    return this.db.transaction(async () => {
      const now = this.clock.now();
      const rows = await this.repo.list(actor.userId, EXPORT_LIMITS.listSize);
      return { items: rows.map((r) => this.dto(r, now)) };
    });
  }

  /** Rota 99: a senha de novo (L-46), fora de transação; depois o link de 300 s. */
  async link(actor: Actor, exportId: string, password: string): Promise<{ url: string; expiresAt: string }> {
    await this.throttle.check(actor.userId, password);
    await this.db.transaction(async () => {
      const row = await this.repo.findOwn(actor.userId, exportId);
      if (!row) throw new NotFoundError();
      if (row.status !== 'ready' || !row.expires_at || row.expires_at <= this.clock.now()) throw new AppError('CONFLICT', 409);
    });
    const exp = Math.floor(this.clock.now().getTime() / 1000) + EXPORT_LIMITS.linkTtlSec;
    const secret = this.env.PHOTO_LINK_SECRET;
    const tenantId = currentContext()?.tenantId;
    if (!secret || !tenantId) throw new Error('PRIVACY_LINK_UNAVAILABLE');
    return { url: exportLinkUrl(secret, exportId, tenantId, actor.userId, exp), expiresAt: new Date(exp * 1000).toISOString() };
  }

  /** Rota 100: a guarda já conferiu a assinatura e o usuário ativo. Exportação de outro, vencida, apagada ou ausente: 404. */
  async download(userId: string, exportId: string): Promise<Buffer> {
    const row = await this.db.transaction(async () => {
      const r = await this.repo.findDownloadable(userId, exportId, this.clock.now());
      if (!r) throw new NotFoundError();
      await this.audit.record('export.download', { objectType: 'export_request', objectId: exportId, subjectUserId: userId, meta: { exportId } });
      return r;
    });
    const ciphertext = await this.store.get(row.storage_key!);
    return open({ ciphertext, nonce: row.nonce!, dekWrapped: row.dek_wrapped!, keyVersion: row.key_version! }, exportId, this.ring);
  }

  private dto(r: ExportRow, now: Date) {
    const status = r.status === 'ready' && r.expires_at && r.expires_at <= now ? 'expired' : r.status;
    return {
      id: r.id,
      status,
      createdAt: r.created_at.toISOString(),
      expiresAt: r.expires_at && status === 'ready' ? r.expires_at.toISOString() : null,
      bytes: r.bytes === null ? null : Number(r.bytes),
      failureCode: r.failure_code,
    };
  }

  /** Rotação da chave mestra (comando keys:rewrap): um lote de exportações da equipe do contexto, numa transação curta. O ZIP não é lido. */
  rewrapKeys(ring: KeyRing, after: string, limit: number): Promise<KeyBatch> {
    return this.db.transaction(async () =>
      rewrapBatch(await this.repo.oldKeys(ring.current, after, limit), ring, (r, n) =>
        this.repo.replaceKey(r.id, r.oldVersion, r.oldDek, n.dekWrapped, n.keyVersion),
      ),
    );
  }
}
