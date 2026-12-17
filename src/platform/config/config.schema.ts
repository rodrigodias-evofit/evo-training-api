import { z } from 'zod';

export const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().default(4310),
    HOST: z.string().default('127.0.0.1'),
    EVO_ROLE: z.enum(['all', 'api', 'worker']).default('all'),
    DATABASE_URL: z.string().min(1),
    OPS_DATABASE_URL: z.string().optional(), // papel evo_ops; só os comandos de src/cli usam (Db.globalTransaction)
    COOKIE_SECURE: z.enum(['true', 'false']).default('true'),
    TRUST_PROXY: z.enum(['true', 'false']).default('false'),
    CORS_ORIGINS: z.string().default(''),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    AI_PROVIDER: z.enum(['openrouter', 'fake']).default('fake'),
    STORAGE_DRIVER: z.enum(['disk', 's3']).default('disk'),
    MAIL_DRIVER: z.enum(['file', 'smtp']).default('file'),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    const bad: Array<[string, boolean]> = [
      ['COOKIE_SECURE=false', env.COOKIE_SECURE === 'false'],
      ['AI_PROVIDER=fake', env.AI_PROVIDER === 'fake'],
      ['STORAGE_DRIVER=disk', env.STORAGE_DRIVER === 'disk'],
      ['MAIL_DRIVER=file', env.MAIL_DRIVER === 'file'],
    ];
    for (const [label, isBad] of bad) {
      if (isBad) ctx.addIssue({ code: 'custom', message: `${label} é proibido em produção`, path: [label] });
    }
  });

export type Env = z.infer<typeof EnvSchema>;
export const parseEnv = (raw: NodeJS.ProcessEnv): Env => EnvSchema.parse(raw); // variável inválida derruba a partida
