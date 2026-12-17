import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { sha256 } from './hash.js';

/** Formato "<tenantId>.<segredo>"; o segredo tem 32 bytes aleatórios em base64url. Só o hash do segredo vai ao banco. */
export function newToken(tenantId: string): { token: string; hash: Buffer } {
  const secret = randomBytes(32).toString('base64url');
  return { token: `${tenantId}.${secret}`, hash: sha256(secret) };
}

export function parseToken(raw: string): { tenantId: string; hash: Buffer } | null {
  const i = raw.indexOf('.');
  if (i !== 36) return null;
  const tenantId = raw.slice(0, 36);
  if (!z.uuid().safeParse(tenantId).success) return null;
  const secret = raw.slice(37);
  if (secret.length < 40 || secret.length > 64) return null;
  return { tenantId, hash: sha256(secret) };
}
