import { Injectable } from '@nestjs/common';
import type { Actor } from '../../../platform/tenancy/index.js';

export type PhotoPurpose = 'meal' | 'album';

/** Teto de fotos vivas (`pending` e `active`) por aluno e finalidade. Acima dele, o envio responde 409 `PHOTO_LIMIT_REACHED`. */
export const PHOTO_CAPS: Readonly<Record<PhotoPurpose, number>> = { album: 200, meal: 2000 };

/**
 * Quem pode guardar e ver foto de uma finalidade. Cada finalidade registra a sua política (refeição: módulo `nutrition`; álbum: HIST-ET-026).
 * O módulo `media` não importa `access`: a autorização fica com quem conhece o tipo de autorização da finalidade.
 */
export interface PhotoPolicy {
  readonly purpose: PhotoPurpose;
  /** Aluno gravando a própria foto. Lança CONSENT_REQUIRED (403) sem a autorização em vigor. Roda em transação aberta. */
  assertCanStore(actor: Actor, input: { angle?: string; takenOn?: string }): Promise<void>;
  /** Abrir a foto: `link` na rota 89, `content` na rota 90. Lança NOT_FOUND (sem acesso) ou CONSENT_REQUIRED. Roda em transação aberta. */
  assertCanView(actor: Actor, photo: { id: string; athleteId: string }, via: 'link' | 'content'): Promise<void>;
}

/** L-27: o Nest não tem provedor múltiplo; as políticas se registram no `onModuleInit` do módulo dono. */
@Injectable()
export class PhotoPolicyRegistry {
  private readonly map = new Map<PhotoPurpose, PhotoPolicy>();
  /** Duas políticas para a mesma finalidade é erro de programa. */
  register(p: PhotoPolicy): void {
    if (this.map.has(p.purpose)) throw new Error(`política de foto duplicada: ${p.purpose}`);
    this.map.set(p.purpose, p);
  }
  /** Sem política, a finalidade não existe ainda: o chamador responde 422 (envio) ou 404 (abertura). */
  for(purpose: PhotoPurpose): PhotoPolicy | undefined {
    return this.map.get(purpose);
  }
}
