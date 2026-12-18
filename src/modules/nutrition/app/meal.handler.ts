import { Injectable } from '@nestjs/common';
import { AccessGate } from '../../access/index.js';
import { Db } from '../../../platform/db/index.js';
import { ConsentRequiredError } from '../../../platform/errors/index.js';
import { tryWrite, type SyncEntityHandler, type SyncOp, type SyncOpResult } from '../../../platform/sync/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { PhotoService } from '../../media/index.js';
import { mealOpDataSchema } from '../api/meal.dto.js';
import { MealRepository, type MealLock } from '../infra/meal.repository.js';

const FUTURE_LIMIT_MS = 24 * 3_600_000;
const rejected = (code: 'VALIDATION' | 'CONSENT_REQUIRED' | 'ID_CONFLICT'): SyncOpResult => ({ result: 'rejected', code });

/**
 * Tratador da entidade `meal` (HIST-ET-023). `athlete_id` é sempre o do ator. Gravar exige (f) `health_diary` em vigor; apagar não.
 * Foto inválida (de outro aluno, de álbum, `pending`, `deleting` ou apagada) não derruba a refeição: ela é gravada sem foto, com `photoDropped`.
 * Nenhum registro de log leva descrição, valores nem `photoId`.
 */
@Injectable()
export class MealHandler implements SyncEntityHandler {
  readonly entity = 'meal' as const;
  constructor(
    private readonly db: Db,
    private readonly gate: AccessGate,
    private readonly repo: MealRepository,
    private readonly photos: PhotoService,
  ) {}

  async apply(op: SyncOp, actor: Actor): Promise<SyncOpResult> {
    if (!actor.roles.athlete) return { result: 'rejected', code: 'PERMISSION' };
    if (op.deleted) return this.remove(op, actor);

    try {
      await this.gate.assertOwnConsent(actor, 'health_diary');
    } catch (e) {
      if (e instanceof ConsentRequiredError) return rejected('CONSENT_REQUIRED');
      throw e;
    }
    const parsed = mealOpDataSchema.safeParse(op.data);
    if (!parsed.success) return rejected('VALIDATION');
    const d = parsed.data;

    const existing = await this.repo.lock(op.id);
    const known = this.decide(existing, actor.userId, op.rev);
    if (known) return known;

    const now = await this.repo.dbNow();
    const clamped = new Date(d.eatenAt).getTime() - now.getTime() > FUTURE_LIMIT_MS;
    const eatenAt = clamped ? now.toISOString() : d.eatenAt;
    let photoId = d.photoId;
    let photoDropped = false;
    if (photoId !== null && !(await this.photos.isOwnedActiveMealPhoto(actor.userId, photoId))) {
      photoId = null;
      photoDropped = true;
    }

    const w = { id: op.id, athleteId: actor.userId, rev: op.rev, eatenAt, kind: d.kind, description: d.description, kcal: d.kcal,
      proteinG: d.proteinG, carbsG: d.carbsG, fatG: d.fatG, photoId };
    const out = await this.write(() => this.repo.upsert(w), op, actor.userId);
    if (out) return out;

    // A edição trocou ou tirou a foto: a antiga vai para `deleting` na mesma transação.
    if (existing?.photoId && existing.photoId !== photoId) await this.photos.markDeleting(existing.photoId);
    return { result: 'applied', serverRev: op.rev, ...(clamped ? { clamped: true } : {}), ...(photoDropped ? { photoDropped: true } : {}) };
  }

  /** Apagar: lápide sem conteúdo e foto para `deleting`. Linha inexistente ou já apagada: `duplicate`. */
  private async remove(op: SyncOp, actor: Actor): Promise<SyncOpResult> {
    const existing = await this.repo.lock(op.id);
    if (!existing || existing.deletedAt) return { result: 'duplicate', serverRev: existing?.clientRev ?? op.rev };
    if (existing.athleteId !== actor.userId) return rejected('ID_CONFLICT');
    if (existing.clientRev === op.rev) return { result: 'duplicate', serverRev: existing.clientRev };
    if (existing.clientRev > op.rev) return { result: 'stale', serverRev: existing.clientRev };
    if (!(await this.repo.tombstone(actor.userId, op.id, op.rev))) return { result: 'duplicate', serverRev: existing.clientRev };
    if (existing.photoId) await this.photos.markDeleting(existing.photoId); // linha travada por `lock`: a foto lida é a que a refeição tinha
    return { result: 'applied', serverRev: op.rev };
  }

  /** Mesma revisão: `duplicate`; maior no servidor ou lápide: `stale`; de outro aluno: `ID_CONFLICT`; senão `null` (grave). */
  private decide(existing: MealLock | null, athleteId: string, rev: number): SyncOpResult | null {
    if (!existing) return null;
    if (existing.athleteId !== athleteId) return rejected('ID_CONFLICT');
    if (existing.clientRev === rev) return { result: 'duplicate', serverRev: existing.clientRev };
    if (existing.clientRev > rev || existing.deletedAt) return { result: 'stale', serverRev: existing.clientRev }; // refeição apagada não volta
    return null;
  }

  /**
   * Ponto de salvamento: 23505 e 42501 (linha de outra equipe que a RLS esconde) viram `ID_CONFLICT`; nada gravado relê a linha e decide.
   * Outro erro de dado do aluno vira `VALIDATION`: o lote nunca cai por causa de um item.
   */
  private async write(fn: () => Promise<number | null>, op: SyncOp, athleteId: string): Promise<SyncOpResult | null> {
    for (let attempt = 0; attempt < 3; attempt++) {
      let w: Awaited<ReturnType<typeof tryWrite<number | null>>>;
      try {
        w = await tryWrite(this.db.client(), fn);
      } catch {
        return rejected('VALIDATION');
      }
      if (w.ok && w.value !== null) return null;
      if (!w.ok && w.pgCode === '42501') return rejected('ID_CONFLICT');
      const row = await this.repo.lock(op.id);
      if (!row) return rejected('ID_CONFLICT');
      const d = this.decide(row, athleteId, op.rev);
      if (d) return d;
    }
    return rejected('ID_CONFLICT');
  }
}
