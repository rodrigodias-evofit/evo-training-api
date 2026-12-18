import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { open, rewrapBatch, seal, sha256, type KeyBatch, type KeyRing } from '../../../platform/crypto/index.js';
import { Db } from '../../../platform/db/index.js';
import { AppError, ConsentRequiredError, NotFoundError } from '../../../platform/errors/index.js';
import { EXPORT_CONTEXT, type ExportContextPort } from '../../../platform/ports/index.js';
import { BossService } from '../../../platform/queue/index.js';
import { OBJECT_STORE, StorageNotFound, type ObjectStore } from '../../../platform/storage/index.js';
import { currentContext, type Actor } from '../../../platform/tenancy/index.js';
import { PhotoDeletingHooks } from '../domain/photo-deleting-hook.js';
import { PHOTO_CAPS, PhotoPolicyRegistry, type PhotoPolicy, type PhotoPurpose } from '../domain/photo-policy.js';
import { PhotoRepository, type PhotoRow, type PhotoStatus } from '../infra/photo.repository.js';
import { processImage } from './photo-pipeline.js';
import { PhotoLinkService } from './photo-link.service.js';

/** Anel de chaves das fotos (chave mestra do ambiente). */
export const MEDIA_KEYRING = Symbol('MEDIA_KEYRING');

export interface PhotoDto {
  id: string;
  purpose: PhotoPurpose;
  angle: string | null;
  takenOn: string | null;
  width: number;
  height: number;
  bytes: number;
  createdAt: string;
}
/** Metadados de uma foto do aluno (HIST-ET-026): nunca chave, bytes, sha256 nem envelope. */
export interface PhotoMeta {
  id: string;
  status: PhotoStatus;
  angle: string | null;
  takenOn: string | null;
  width: number;
  height: number;
  createdAt: Date;
}
export interface StorePhotoInput {
  file: Buffer | undefined;
  purpose: PhotoPurpose;
  angle?: string;
  takenOn?: string;
}

export const photoKey = (tenantId: string, photoId: string): string => `${tenantId}/photos/${photoId}.bin`;

/**
 * Interface fechada da foto (achado 22; usada pelas histórias 024, 026 e 027). Todo código de fora do módulo `media` usa só estes métodos:
 * nenhum outro arquivo lê `photos` por SQL nem marca foto como `deleting`. Rede e decifragem ficam fora de transação.
 * Bytes, chave, nonce e id de foto nunca vão para registro.
 */
@Injectable()
export class PhotoService {
  private readonly log = new Logger('PhotoService');

  constructor(
    private readonly db: Db,
    private readonly repo: PhotoRepository,
    private readonly policies: PhotoPolicyRegistry,
    private readonly hooks: PhotoDeletingHooks,
    private readonly links: PhotoLinkService,
    private readonly boss: BossService,
    @Inject(OBJECT_STORE) private readonly objects: ObjectStore,
    @Inject(MEDIA_KEYRING) private readonly ring: KeyRing,
    @Inject(EXPORT_CONTEXT) private readonly exports: ExportContextPort,
  ) {}

  /**
   * Rota 88 (D-5, L-47). (0) sem transação e sem rede: reprocessa e cifra; (1) transação curta: política, teto por aluno e finalidade
   * (`PHOTO_CAPS`, 409 `PHOTO_LIMIT_REACHED`) e linha `pending`;
   * (2) sem transação: grava o texto cifrado; (3) transação curta: repete a política e ativa. Recusa na fase 3, ou linha que sumiu:
   * a foto vai para `deleting` e some do armazenamento pela fila. Falha do armazenamento: `deleting` e 503.
   */
  async store(actor: Actor, input: StorePhotoInput): Promise<PhotoDto> {
    const policy = this.policyFor(input.purpose);
    const meta = { angle: input.angle, takenOn: input.takenOn };
    // Sem a autorização, ou com o teto cheio, a foto nem é processada. A fase 1 confere o teto de novo, com a trava.
    await this.db.transaction(async () => {
      await policy.assertCanStore(actor, meta);
      await this.assertUnderLimit(actor.userId, input.purpose);
    });
    if (!input.file || input.file.length === 0) throw new AppError('VALIDATION_FAILED', 400, [{ path: 'file', code: 'required' }]);

    const { jpeg, width, height } = await processImage(input.file);
    const id = randomUUID();
    const sealed = seal(jpeg, id, this.ring);
    const digest = sha256(jpeg);

    const { tenantId, createdAt } = await this.db.transaction(async () => {
      await policy.assertCanStore(actor, meta);
      await this.assertUnderLimit(actor.userId, input.purpose);
      const tenant = this.tenantOf();
      const at = await this.repo.insertPending({
        id, athleteId: actor.userId, purpose: input.purpose, angle: input.angle ?? null, takenOn: input.takenOn ?? null, storageKey: photoKey(tenant, id),
        bytes: jpeg.length, width, height, sha256: digest, dekWrapped: sealed.dekWrapped, nonce: sealed.nonce, keyVersion: sealed.keyVersion,
      });
      return { tenantId: tenant, createdAt: at };
    });

    try {
      await this.objects.put(photoKey(tenantId, id), sealed.ciphertext, { contentType: 'application/octet-stream' });
    } catch {
      this.log.error('PHOTO errorCode=STORAGE_PUT_FAILED'); // nunca o id nem a mensagem do erro
      await this.db.transaction(() => this.markDeleting(id));
      throw new AppError('STORAGE_UNAVAILABLE', 503);
    }

    const outcome = await this.db.transaction(async (): Promise<'ok' | ConsentRequiredError | 'gone'> => {
      try {
        await policy.assertCanStore(actor, meta);
      } catch (e) {
        if (!(e instanceof ConsentRequiredError)) throw e;
        await this.markDeleting(id);
        return e;
      }
      if (await this.repo.activate(id)) return 'ok';
      await this.markDeleting(id); // a varredura, a revogação ou o apagamento da conta levou a linha
      return 'gone';
    });
    if (outcome === 'gone') throw new NotFoundError();
    if (outcome !== 'ok') throw outcome;
    return { id, purpose: input.purpose, angle: input.angle ?? null, takenOn: input.takenOn ?? null, width, height, bytes: jpeg.length, createdAt: createdAt.toISOString() };
  }

  /** Teto por aluno e finalidade (`PHOTO_CAPS`), na transação aberta. A trava vale até o fim dela: o `insertPending` seguinte entra na conta. */
  private async assertUnderLimit(athleteId: string, purpose: PhotoPurpose): Promise<void> {
    const limit = PHOTO_CAPS[purpose];
    if ((await this.repo.lockAndCountLive(athleteId, purpose)) >= limit) throw new AppError('PHOTO_LIMIT_REACHED', 409, [{ purpose, limit }]);
  }

  /** Rota 89. A política da finalidade decide; depois monta o link de 300 s preso ao usuário. */
  issueLink(actor: Actor, photoId: string): Promise<{ url: string; expiresAt: string }> {
    return this.db.transaction(async () => {
      const photo = await this.viewable(actor, photoId, 'link');
      return this.links.issue(photo.id, this.tenantOf(), actor.userId);
    });
  }

  /** Rota 90 (só a guarda do link chama). A política vale de novo a cada abertura; a leitura e a decifragem ficam fora da transação. */
  async readContent(actor: Actor, photoId: string): Promise<Buffer> {
    const photo = await this.db.transaction(() => this.viewable(actor, photoId, 'content'));
    return this.decrypt(photo);
  }

  /**
   * Só para o trabalho `privacy.export` (HIST-ET-027, L-62): a foto guardada do próprio aluno, com qualquer estado de autorização.
   * Foto de outro aluno e exportação que não está em andamento dão o mesmo NOT_FOUND. Uso permitido só em `media` e `privacy` (check-boundaries).
   */
  async readForOwnExport(athleteId: string, photoId: string, exportRequestId: string): Promise<Buffer> {
    if (!(await this.exports.isRunningFor(athleteId, exportRequestId))) throw new NotFoundError();
    const photo = await this.db.transaction(() => this.repo.findActive(photoId));
    if (!photo || photo.athleteId !== athleteId) throw new NotFoundError();
    return this.decrypt(photo);
  }

  /**
   * ÚNICO caminho de apagar foto. Na transação aberta do chamador: ganchos (`PhotoDeletingHook`), `deleting`, refeições sem a foto e o trabalho
   * `media.purge` na mesma transação (o trabalho entra junto com a linha ou não entra). Foto inexistente ou já `deleting`: nada.
   */
  async markDeleting(photoId: string): Promise<void> {
    if (!this.db.hasTransaction()) throw new Error('PHOTO_MARK_DELETING_REQUIRES_TX');
    if (await this.toDeleting(photoId)) await this.boss.enqueue('media.purge', photoId);
  }

  /** Rota 91: o aluno apaga a própria foto (`pending` ou `active`). Foto de outro, inexistente ou já em apagamento: 404. */
  async deleteOwn(actor: Actor, photoId: string): Promise<void> {
    await this.db.transaction(async () => {
      if (!(await this.repo.isOwnedLive(actor.userId, photoId))) throw new NotFoundError();
      await this.markDeleting(photoId);
    });
  }

  /** Apaga objeto e linha agora (varredura, teste, HIST-ET-027). Fora de transação. Repetir não falha. */
  async purgeNow(photoId: string): Promise<void> {
    if (this.db.hasTransaction()) throw new Error('PHOTO_PURGE_OUTSIDE_TX');
    await this.db.transaction(() => this.toDeleting(photoId));
    await this.purgeDeleting(photoId);
  }

  /** Trabalho `media.purge`: só foto `deleting`. Ausente: pronto. Objeto já ausente não é erro. Erro do armazenamento sobe (a fila repete). */
  async purgeDeleting(photoId: string): Promise<void> {
    const key = await this.db.transaction(() => this.repo.deletingKey(photoId));
    if (!key) return;
    await this.objects.delete(key);
    await this.db.transaction(() => this.repo.deleteRow(photoId));
  }

  /** Para o tratador `meal`: foto `meal`, `active`, do aluno. Nunca lança por dado do aluno. */
  isOwnedActiveMealPhoto(athleteId: string, photoId: string): Promise<boolean> {
    return this.db.transaction(() => this.repo.isOwnedActive(athleteId, photoId, 'meal'));
  }

  /** Para a HIST-ET-024: bytes decifrados só de foto `meal` `active`. Foto de álbum nunca sai (`ALBUM_NEVER_LEAVES`). */
  async readMealPhotoBytes(photoId: string): Promise<Buffer> {
    const photo = await this.db.transaction(() => this.repo.findActive(photoId));
    if (!photo) throw new NotFoundError();
    if (photo.purpose !== 'meal') throw new Error('ALBUM_NEVER_LEAVES');
    return this.decrypt(photo);
  }

  /** Para revogação e apagamento de conta: ids do aluno por finalidade e estado. */
  listIdsForAthlete(athleteId: string, purpose: PhotoPurpose, statuses: Array<'pending' | 'active'>): Promise<string[]> {
    return this.db.transaction(() => this.repo.idsFor(athleteId, purpose, statuses as PhotoStatus[]));
  }

  /**
   * Para o álbum (HIST-ET-026): metadados das fotos do aluno por finalidade e estado, mais nova primeiro (`takenOn`, `createdAt`, id).
   * Não decide acesso: quem chama já passou pelo AccessGate. `ids` limita às fotos pedidas; `afterId` e `limit` paginam.
   */
  listMeta(
    athleteId: string, purpose: PhotoPurpose, q: { statuses: PhotoStatus[]; ids?: string[]; afterId?: string | null; limit?: number },
  ): Promise<PhotoMeta[]> {
    return this.db.transaction(async () => {
      const rows = await this.repo.listMeta(athleteId, purpose, { statuses: q.statuses, ids: q.ids ?? null, afterId: q.afterId ?? null, limit: q.limit ?? null });
      return rows.map((r) => ({ id: r.id, status: r.status, angle: r.angle, takenOn: r.taken_on, width: r.width, height: r.height, createdAt: r.created_at }));
    });
  }

  // ---- interno ----
  private policyFor(purpose: PhotoPurpose): PhotoPolicy {
    const p = this.policies.for(purpose);
    if (!p) throw new AppError('VALIDATION_FAILED', 422, [{ path: 'purpose', code: 'unsupported' }]);
    return p;
  }

  private tenantOf(): string {
    const t = currentContext()?.tenantId;
    if (!t) throw new Error('PHOTO_REQUIRES_TENANT');
    return t;
  }

  private async viewable(actor: Actor, photoId: string, via: 'link' | 'content'): Promise<PhotoRow> {
    const photo = await this.repo.findActive(photoId);
    if (!photo) throw new NotFoundError();
    const policy = this.policies.for(photo.purpose);
    if (!policy) throw new NotFoundError();
    await policy.assertCanView(actor, { id: photo.id, athleteId: photo.athleteId }, via);
    return photo;
  }

  private async toDeleting(photoId: string): Promise<boolean> {
    const status = await this.repo.lockStatus(photoId);
    if (status !== 'pending' && status !== 'active') return false;
    await this.hooks.runAll(photoId);
    const changed = await this.repo.setDeleting(photoId);
    if (changed) await this.repo.detachMeals(photoId);
    return changed;
  }

  private async decrypt(photo: PhotoRow): Promise<Buffer> {
    let ciphertext: Buffer;
    try {
      ciphertext = await this.objects.get(photo.storageKey);
    } catch (e) {
      if (e instanceof StorageNotFound) throw new NotFoundError();
      throw e;
    }
    return open({ ciphertext, nonce: photo.nonce, dekWrapped: photo.dekWrapped, keyVersion: photo.keyVersion }, photo.id, this.ring);
  }

  /**
   * Rotação da chave mestra (comando keys:rewrap): um lote de fotos da equipe do contexto, numa transação curta.
   * Só a DEK embrulhada e a versão mudam; o arquivo cifrado no armazenamento não é lido.
   */
  rewrapKeys(ring: KeyRing, after: string, limit: number): Promise<KeyBatch> {
    return this.db.transaction(async () =>
      rewrapBatch(await this.repo.oldKeys(ring.current, after, limit), ring, (r, n) =>
        this.repo.replaceKey(r.id, r.oldVersion, r.oldDek, n.dekWrapped, n.keyVersion),
      ),
    );
  }
}
