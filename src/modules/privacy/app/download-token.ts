import type { Request } from 'express';
import { signLink, type SignedLinkClaims } from '../../../platform/http/index.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const partsOf = (exportId: string, tenantId: string, userId: string): string[] => ['export', exportId, tenantId, userId];

/** Rota 99: o caminho relativo da rota 100, assinado com a chave de exportação derivada de PHOTO_LINK_SECRET. O `u` prende o link ao usuário e à equipe. */
export function exportLinkUrl(secret: string, exportId: string, tenantId: string, userId: string, exp: number): string {
  const sig = signLink(secret, 'export', partsOf(exportId, tenantId, userId), exp);
  return `/v1/me/exports/${exportId}/download?exp=${exp}&u=${tenantId}.${userId}&sig=${sig}`;
}

/** Rota 100: lê o link do pedido para a guarda. Qualquer valor ausente ou fora do formato: `null` (a guarda responde 404). */
export function parseExportLink(req: Request): SignedLinkClaims | null {
  const exportId = req.params?.exportId;
  const { exp, u, sig } = (req.query ?? {}) as Record<string, unknown>;
  if (typeof exportId !== 'string' || !UUID.test(exportId)) return null;
  if (typeof exp !== 'string' || !/^[0-9]{1,12}$/.test(exp)) return null;
  if (typeof u !== 'string' || typeof sig !== 'string' || !/^[0-9a-f]{64}$/.test(sig)) return null;
  const m = /^([0-9a-f-]{36})\.([0-9a-f-]{36})$/.exec(u);
  if (!m || !UUID.test(m[1]!) || !UUID.test(m[2]!)) return null;
  const [tenantId, userId] = [m[1]!, m[2]!];
  return { tenantId, userId, parts: partsOf(exportId, tenantId, userId), exp: Number(exp), sig };
}
