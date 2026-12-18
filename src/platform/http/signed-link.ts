import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Link assinado (HIST-ET-023, L-119). A assinatura é o HMAC-SHA256 de `partes.exp` com um segredo do ambiente.
 * `exp` é o instante de expiração em segundos desde 1970.
 */
export const signLink = (secret: string, parts: string[], exp: number): string =>
  createHmac('sha256', secret).update(`${parts.join('.')}.${exp}`).digest('hex');

/**
 * Assinatura errada (ou fora do formato): sempre `invalid` (a rota responde 404 e não revela nada).
 * `expired` só depois de a assinatura conferir (a rota responde 410). A comparação tem tempo constante.
 */
export function verifyLink(secret: string, parts: string[], exp: number, sig: string, nowSec: number): 'ok' | 'expired' | 'invalid' {
  if (!/^[0-9a-f]{64}$/.test(sig) || !Number.isSafeInteger(exp)) return 'invalid';
  const want = Buffer.from(signLink(secret, parts, exp), 'hex');
  const got = Buffer.from(sig, 'hex');
  if (want.length !== got.length || !timingSafeEqual(want, got)) return 'invalid';
  return exp < nowSec ? 'expired' : 'ok';
}
