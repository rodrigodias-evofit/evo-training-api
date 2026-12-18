import { Injectable } from '@nestjs/common';
import { Clock } from '../../../platform/clock/index.js';
import { AppError, ForbiddenError, NotFoundError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { AccessGate } from '../../access/index.js';
import type { PhotoPolicy } from '../../media/index.js';

export const ALBUM_ANGLES = ['front', 'side', 'back'] as const;
const FIRST_DAY = '2000-01-01';

/** Dia real no formato AAAA-MM-DD (2027-02-30 não é dia real). */
export function isRealDate(v: string | undefined): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** Amanhã em UTC: o aparelho pode estar num fuso à frente do UTC. */
export const tomorrowUtc = (now: Date): string => new Date(now.getTime() + 86_400_000).toISOString().slice(0, 10);

/**
 * Política da foto de álbum (HIST-ET-026). Guardar: o próprio aluno com (c) `album` em vigor, ângulo e data válidos.
 * Ver: o próprio aluno com (c) em vigor (com (c) revogada ou desatualizada o álbum guardado fica sem uso); o treinador vinculado com (c) e
 * (d) `album_coach` em vigor (o AccessGate grava `access.photo_view` com `purpose = 'album'`, L-44). Sem vínculo, outra equipe ou administrador:
 * NOT_FOUND, como na foto de refeição (não diz que a foto existe).
 */
@Injectable()
export class AlbumPhotoPolicy implements PhotoPolicy {
  readonly purpose = 'album' as const;
  constructor(
    private readonly gate: AccessGate,
    private readonly clock: Clock,
  ) {}

  async assertCanStore(actor: Actor, input: { angle?: string; takenOn?: string }): Promise<void> {
    if (!(ALBUM_ANGLES as readonly string[]).includes(input.angle ?? '')) throw new AppError('VALIDATION_FAILED', 422, [{ path: 'angle', code: 'invalid' }]);
    const t = input.takenOn;
    if (!isRealDate(t) || t < FIRST_DAY || t > tomorrowUtc(this.clock.now())) throw new AppError('VALIDATION_FAILED', 422, [{ path: 'takenOn', code: 'invalid' }]);
    await this.gate.assertOwnConsent(actor, 'album'); // L-41: texto antigo vale como não concedido
  }

  async assertCanView(actor: Actor, photo: { id: string; athleteId: string }, via: 'link' | 'content'): Promise<void> {
    if (actor.userId === photo.athleteId) {
      await this.gate.assertOwnConsent(actor, 'album');
      return;
    }
    try {
      await this.gate.forAthlete(actor, photo.athleteId, { link: true, consent: ['album', 'album_coach'] }, via === 'link' ? 'photo.link' : 'photo.content');
    } catch (e) {
      if (e instanceof ForbiddenError) throw new NotFoundError();
      throw e;
    }
  }
}
