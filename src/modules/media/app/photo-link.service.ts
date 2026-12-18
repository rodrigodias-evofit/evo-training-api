import { Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { Clock } from '../../../platform/clock/index.js';
import { ENV, type Env } from '../../../platform/config/index.js';
import { signLink, type SignedLinkClaims } from '../../../platform/http/index.js';

/** Validade do link da foto (L-119). */
export const PHOTO_LINK_TTL_SEC = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const partsOf = (photoId: string, tenantId: string, userId: string): string[] => ['photo', photoId, tenantId, userId];

/**
 * Link da rota 90, preso ao usuário: `u = <equipe>.<usuário>` e `sig = HMAC(linkKey(PHOTO_LINK_SECRET, 'photo'), photo.<id>.<equipe>.<usuário>.<exp>)`.
 * Quem abre o link passa de novo pela checagem de acesso (a guarda carrega o usuário; o serviço aplica a política).
 */
@Injectable()
export class PhotoLinkService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly clock: Clock,
  ) {}

  issue(photoId: string, tenantId: string, userId: string): { url: string; expiresAt: string } {
    const secret = this.env.PHOTO_LINK_SECRET;
    if (!secret) throw new Error('PHOTO_LINK_SECRET ausente');
    const exp = Math.floor(this.clock.now().getTime() / 1000) + PHOTO_LINK_TTL_SEC;
    const sig = signLink(secret, 'photo', partsOf(photoId, tenantId, userId), exp);
    return { url: `/v1/photos/${photoId}/content?exp=${exp}&u=${tenantId}.${userId}&sig=${sig}`, expiresAt: new Date(exp * 1000).toISOString().replace('.000Z', 'Z') };
  }
}

/** Lê o pedido da rota 90. Qualquer valor ausente, repetido ou fora do formato: `null` (a guarda responde 404, nunca 400). */
export function parsePhotoLink(req: Request): SignedLinkClaims | null {
  const photoId = req.params?.photoId;
  const { exp, u, sig } = (req.query ?? {}) as Record<string, unknown>;
  if (typeof photoId !== 'string' || !UUID.test(photoId)) return null;
  if (typeof exp !== 'string' || !/^[0-9]{1,12}$/.test(exp)) return null;
  if (typeof u !== 'string' || typeof sig !== 'string' || !/^[0-9a-f]{64}$/.test(sig)) return null;
  const m = /^([0-9a-f-]{36})\.([0-9a-f-]{36})$/.exec(u);
  if (!m || !UUID.test(m[1]!) || !UUID.test(m[2]!)) return null;
  const [tenantId, userId] = [m[1]!, m[2]!];
  return { tenantId, userId, parts: partsOf(photoId, tenantId, userId), exp: Number(exp), sig };
}
