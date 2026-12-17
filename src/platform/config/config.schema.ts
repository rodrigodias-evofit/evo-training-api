import { z } from 'zod';

export const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().default(4310),
    HOST: z.string().default('127.0.0.1'),
    EVO_ROLE: z.enum(['all', 'api', 'worker']).default('all'),
    DATABASE_URL: z.string().min(1),
    DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10), // conexões do papel app
    OPS_DATABASE_URL: z.string().optional(), // papel evo_ops; só os comandos de src/cli usam (Db.globalTransaction)
    AUTH_HMAC_KEY: z.string().min(32), // chave do HMAC das chaves de bloqueio de login; sem ela a API não parte
    WEB_SHARED_SECRET: z.string().min(32).optional(), // segredo da web para X-Evo-Client-Ip (L-81); obrigatório em produção
    COOKIE_SECURE: z.enum(['true', 'false']).default('true'),
    TRUST_PROXY: z.enum(['true', 'false']).default('false'),
    CORS_ORIGINS: z.string().default(''),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    AI_PROVIDER: z.enum(['openrouter', 'fake']).default('fake'),
    STORAGE_DRIVER: z.enum(['disk', 's3']).default('disk'),
    MAIL_DRIVER: z.enum(['file', 'smtp']).default('file'),
    MAIL_DIR: z.string().min(1).optional(), // pasta dos .eml do driver file (padrão ./.dev/mail)
    WEB_BASE_URL: z.url().default('http://localhost:4311').transform((u) => u.replace(/\/+$/, '')), // base dos links dos e-mails
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    if (!env.WEB_SHARED_SECRET) ctx.addIssue({ code: 'custom', message: 'WEB_SHARED_SECRET é obrigatório em produção', path: ['WEB_SHARED_SECRET'] });
    const bad: Array<[string, boolean]> = [
      ['COOKIE_SECURE=false', env.COOKIE_SECURE === 'false'],
      ['AI_PROVIDER=fake', env.AI_PROVIDER === 'fake'],
      ['STORAGE_DRIVER=disk', env.STORAGE_DRIVER === 'disk'],
      ['MAIL_DRIVER=file', env.MAIL_DRIVER === 'file'],
    ];
    if (!env.WEB_BASE_URL.startsWith('https://')) ctx.addIssue({ code: 'custom', message: 'WEB_BASE_URL precisa ser https em produção', path: ['WEB_BASE_URL'] });
    for (const [label, isBad] of bad) {
      if (isBad) ctx.addIssue({ code: 'custom', message: `${label} é proibido em produção`, path: [label] });
    }
  });

export type Env = z.infer<typeof EnvSchema>;
export const parseEnv = (raw: NodeJS.ProcessEnv): Env => EnvSchema.parse(raw); // variável inválida derruba a partida
