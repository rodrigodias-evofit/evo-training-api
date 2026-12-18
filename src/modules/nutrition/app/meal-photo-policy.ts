import { Injectable } from '@nestjs/common';
import { AccessGate } from '../../access/index.js';
import { ForbiddenError, NotFoundError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import type { PhotoPolicy } from '../../media/index.js';

/**
 * Política da foto de refeição (HIST-ET-023). Guardar: o aluno com (f) `health_diary` em vigor. Ver: o próprio aluno com (f) em vigor;
 * o treinador vinculado com (a) e (f) em vigor (o AccessGate grava `access.photo_view` com `purpose = 'meal'`). Sem vínculo, outra equipe,
 * administrador: NOT_FOUND (não diz que a foto existe).
 */
@Injectable()
export class MealPhotoPolicy implements PhotoPolicy {
  readonly purpose = 'meal' as const;
  constructor(private readonly gate: AccessGate) {}

  assertCanStore(actor: Actor): Promise<void> {
    return this.gate.assertOwnConsent(actor, 'health_diary');
  }

  async assertCanView(actor: Actor, photo: { id: string; athleteId: string }, via: 'link' | 'content'): Promise<void> {
    if (actor.userId === photo.athleteId) {
      await this.gate.assertOwnConsent(actor, 'health_diary');
      return;
    }
    try {
      await this.gate.forAthlete(actor, photo.athleteId, { link: true, consent: ['health', 'health_diary'] }, via === 'link' ? 'photo.link' : 'photo.content');
    } catch (e) {
      if (e instanceof ForbiddenError) throw new NotFoundError();
      throw e;
    }
  }
}
