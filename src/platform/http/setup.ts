import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import type { Env } from '../config/config.schema.js';

/** Configuração HTTP comum a main.ts e aos testes e2e. CORS fica desligado: CORS_ORIGINS vazio. */
export function configureApp(app: NestExpressApplication, env: Pick<Env, 'TRUST_PROXY' | 'CORS_ORIGINS'>): void {
  app.disable('x-powered-by');
  if (env.TRUST_PROXY === 'true') app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } } }));
  app.use((_req: unknown, res: { setHeader(k: string, v: string): void }, next: () => void) => {
    res.setHeader('Cache-Control', 'no-store'); // toda resposta
    next();
  });
  app.useBodyParser('json', { limit: '1mb' });
  const origins = env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
  // O app web usa o nome do anexo para salvar o PDF. O navegador oculta esse cabeçalho entre origens.
  if (origins.length) app.enableCors({ origin: origins, credentials: true, exposedHeaders: ['Content-Disposition'] });
}
