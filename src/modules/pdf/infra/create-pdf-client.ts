import type { Env } from '../../../platform/config/index.js';
import { FakePdfClient } from './fake-pdf.client.js';
import { HttpPdfClient } from './http-pdf.client.js';
import type { PdfClient } from './pdf.client.js';

/** PDF_DRIVER escolhe a implementação; quem consome injeta só PDF_CLIENT. Em produção o esquema de ambiente recusa `fake`. */
export function createPdfClient(env: Env): PdfClient {
  if (env.PDF_DRIVER === 'http') {
    // O esquema de ambiente já derrubou a partida sem o segredo.
    return new HttpPdfClient({ nodeEnv: env.NODE_ENV, baseUrl: env.PDF_BASE_URL, secret: Buffer.from(env.PDF_SHARED_SECRET!) });
  }
  return new FakePdfClient({ nodeEnv: env.NODE_ENV });
}
