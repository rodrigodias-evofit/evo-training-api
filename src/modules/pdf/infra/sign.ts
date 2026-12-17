import { createHash, createHmac } from 'node:crypto';

/**
 * Assinatura que o serviço de PDF confere (`evo_pdf/auth.py`): `v1=` + HMAC-SHA-256 de `<segundos>.<SHA-256 do corpo em hexadecimal>`.
 * O corpo assinado é exatamente o corpo enviado: quem reserializa o JSON depois de assinar quebra a assinatura.
 */
export function sign(secret: Buffer, timestampSec: number, body: Buffer): string {
  const bodyHash = createHash('sha256').update(body).digest('hex');
  return 'v1=' + createHmac('sha256', secret).update(`${timestampSec}.${bodyHash}`).digest('hex');
}
