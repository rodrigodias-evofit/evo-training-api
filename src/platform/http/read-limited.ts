/** Corpo de resposta externa acima do limite. A mensagem nunca traz texto da resposta. */
export class BodyTooLargeError extends Error {
  readonly code = 'BODY_TOO_LARGE';
  constructor() {
    super('resposta externa grande demais');
  }
}

/**
 * Lê o corpo como texto UTF-8, no máximo `maxBytes`.
 * Recusa antes de ler quando `content-length` passa do limite. Depois lê em fluxo e para no primeiro pedaço que passa do limite,
 * sem guardar o resto. O tempo limite continua o do `signal` do `fetch`: abortar o pedido também interrompe esta leitura.
 */
export async function readTextLimited(res: Response, maxBytes: number): Promise<string> {
  const declared = Number(res.headers.get('content-length') ?? NaN);
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw new BodyTooLargeError();
  }
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new BodyTooLargeError();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total).toString('utf8');
}
