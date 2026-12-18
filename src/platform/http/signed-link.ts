import { createHmac, timingSafeEqual } from 'node:crypto';

/** Finalidade do link. Cada finalidade tem a sua chave: link de foto não vale na rota de exportação, e o contrário. */
export type LinkPurpose = 'photo' | 'export';

/** Chave da finalidade: HMAC-SHA256 do segredo do ambiente com `evo-link:<finalidade>`. O segredo em si não assina nada. */
export const linkKey = (secret: string, purpose: LinkPurpose): Buffer => createHmac('sha256', secret).update(`evo-link:${purpose}`).digest();

/**
 * Link assinado (HIST-ET-023, L-119). A assinatura é o HMAC-SHA256 de `partes.exp` com a chave da finalidade (linkKey).
 * `exp` é o instante de expiração em segundos desde 1970.
 */
export const signLink = (secret: string, purpose: LinkPurpose, parts: string[], exp: number): string =>
  createHmac('sha256', linkKey(secret, purpose)).update(`${parts.join('.')}.${exp}`).digest('hex');

/**
 * Assinatura errada (ou fora do formato): sempre `invalid` (a rota responde 404 e não revela nada).
 * `expired` só depois de a assinatura conferir (a rota responde 410). A comparação tem tempo constante.
 */
export function verifyLink(
  secret: string,
  purpose: LinkPurpose,
  parts: string[],
  exp: number,
  sig: string,
  nowSec: number,
): 'ok' | 'expired' | 'invalid' {
  if (!/^[0-9a-f]{64}$/.test(sig) || !Number.isSafeInteger(exp)) return 'invalid';
  const want = Buffer.from(signLink(secret, purpose, parts, exp), 'hex');
  const got = Buffer.from(sig, 'hex');
  if (want.length !== got.length || !timingSafeEqual(want, got)) return 'invalid';
  return exp < nowSec ? 'expired' : 'ok';
}
