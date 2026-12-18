import { z } from 'zod';
import { parseOldKeys } from '../crypto/envelope.js';

/** Valor vazio (`NOME=` no .env) vale como ausente: o padrão do esquema se aplica. */
const blank = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (v === '' ? undefined : v), schema);

/** Host permitido para AI_BASE_URL em produção: a chave da IA vai no cabeçalho de todo pedido para esse destino. */
export const PROD_AI_HOST = 'openrouter.ai';
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const urlOf = (u: string): URL | null => {
  try {
    return new URL(u);
  } catch {
    return null;
  }
};
/** http só vale para a rede interna: nome de serviço sem ponto (rede do contêiner) ou o próprio computador. */
const internalHost = (host: string): boolean => LOOPBACK.has(host) || /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/i.test(host);
const internalHttp = (u: URL): boolean => u.protocol === 'http:' && internalHost(u.hostname);
/** Banco em produção: TLS (`sslmode` require, verify-ca ou verify-full), salvo host interno (sem ponto ou o próprio computador). */
const DB_TLS_MODES = new Set(['require', 'verify-ca', 'verify-full']);
const dbTlsOk = (raw: string): boolean => {
  const u = urlOf(raw);
  if (!u || !/^postgres(ql)?:$/.test(u.protocol)) return false;
  return DB_TLS_MODES.has(u.searchParams.get('sslmode') ?? '') || (u.hostname !== '' && internalHost(u.hostname));
};

/**
 * Prazos de guarda aprovados pelo dono em 18/12/2026 (docs/privacidade-aviso.md, seção "Por quanto tempo guardamos").
 * Cada variável RETENTION_* aceita só valor igual ou maior que o mínimo daqui: com valor menor, a API não sobe.
 * IP e registro de acesso: 6 meses (Marco Civil, art. 15). Auditoria: 6 meses. Conta parada: aviso depois de 12 meses e apagamento
 * 30 dias depois do aviso. Prova de aceite: 5 anos depois do fim da conta.
 */
export const RETENTION_MIN = { accessMonths: 6, auditMonths: 6, inactiveMonths: 12, inactiveGraceDays: 30, proofYears: 5 } as const;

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
    // Ausente vale como false fora de produção. Em produção precisa estar escrito (true atrás de proxy reverso, false sem proxy):
    // um padrão errado faz todo pedido parecer vir do proxy (um só limite por IP) ou deixa o cliente escolher o próprio IP.
    TRUST_PROXY: blank(z.enum(['true', 'false']).optional()),
    CORS_ORIGINS: z.string().default(''),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    AI_PROVIDER: z.enum(['openrouter', 'fake']).default('fake'),
    // HIST-ET-012: adaptador de IA. A chave nunca aparece em registro, resposta nem erro.
    OPENROUTER_API_KEY: blank(z.string().min(1).optional()),
    AI_BASE_URL: blank(z.url().default('https://openrouter.ai/api/v1').transform((u) => u.replace(/\/+$/, ''))),
    AI_MODEL_WEEK: blank(z.string().min(1).max(120).optional()),
    AI_MODEL_VISION: blank(z.string().min(1).max(120).optional()),
    // Reserva por pedido, em milionésimos de dólar. Mínimo 1: com reserva 0, a reserva antes da chamada nunca bate no teto do mês.
    AI_EST_WEEK_MICRO: blank(z.coerce.number().int().min(1).default(150000)),
    AI_EST_MEAL_MICRO: blank(z.coerce.number().int().min(1).default(30000)),
    AI_LIMIT_WEEK_PER_HOUR: blank(z.coerce.number().int().min(1).default(10)),
    AI_LIMIT_MEAL_PER_DAY: blank(z.coerce.number().int().min(1).default(20)),
    AI_TIMEOUT_MS_TOTAL: blank(z.coerce.number().int().min(1000).default(90000)),
    AI_TIMEOUT_MS_ATTEMPT: blank(z.coerce.number().int().min(1000).default(60000)),
    AI_PRICE_IN_MICRO_PER_MTOK: blank(z.coerce.number().int().min(0).default(0)), // 0 = preço desconhecido
    AI_PRICE_OUT_MICRO_PER_MTOK: blank(z.coerce.number().int().min(0).default(0)),
    QUEUE_STOP_TIMEOUT_MS: blank(z.coerce.number().int().min(1000).max(300000).default(30000)), // espera, ao desligar, pelo trabalho em andamento
    STORAGE_DRIVER: z.enum(['disk', 's3']).default('disk'),
    // HIST-ET-017: armazenamento de objetos e serviço de PDF. Nenhum destes valores aparece em registro, resposta nem erro.
    STORAGE_DIR: blank(z.string().min(1).default('./.dev/storage')), // pasta do driver disk
    S3_ENDPOINT: blank(z.url().optional()), // só para servidor compatível com S3; com ele o endereço usa caminho
    S3_BUCKET: blank(z.string().min(1).optional()),
    S3_REGION: blank(z.string().min(1).optional()),
    S3_ACCESS_KEY_ID: blank(z.string().min(1).optional()),
    S3_SECRET_ACCESS_KEY: blank(z.string().min(1).optional()),
    PDF_DRIVER: z.enum(['fake', 'http']).default('fake'),
    PDF_BASE_URL: blank(z.url().default('http://127.0.0.1:4312').transform((u) => u.replace(/\/+$/, ''))),
    PDF_SHARED_SECRET: blank(z.string().refine((v) => Buffer.byteLength(v) >= 32, 'PDF_SHARED_SECRET precisa de pelo menos 32 bytes').optional()), // HMAC com o serviço de PDF
    PDF_TIMEOUT_MS_WEEK: blank(z.coerce.number().int().min(1000).default(40000)),
    PDF_TIMEOUT_MS_WOD: blank(z.coerce.number().int().min(1000).default(15000)), // usado pela HIST-ET-022
    VIDEO_SEARCH_BASE_URL: blank(z.url().refine((u) => u.startsWith('https://'), 'VIDEO_SEARCH_BASE_URL precisa ser https').default('https://www.youtube.com/results?search_query=')), // repassada ao PDF em video_base_url (L-23, L-35)
    MAIL_DRIVER: z.enum(['file', 'smtp']).default('file'),
    MAIL_DIR: z.string().min(1).optional(), // pasta dos .eml do driver file (padrão ./.dev/mail)
    WEB_BASE_URL: z.url().default('http://localhost:4311').transform((u) => u.replace(/\/+$/, '')), // base dos links dos e-mails
    // HIST-ET-023: chave mestra das fotos (base64 de exatamente 32 bytes) e segredo do link assinado (pelo menos 32 caracteres).
    // O módulo de mídia recusa a partida sem elas; produção as exige já aqui. O valor nunca aparece em registro, resposta nem erro.
    PHOTO_MASTER_KEY: blank(z.string().refine((v) => /^[A-Za-z0-9+/]+={0,2}$/.test(v) && Buffer.from(v, 'base64').length === 32, 'PHOTO_MASTER_KEY precisa ser base64 de 32 bytes').optional()),
    // Rotação da chave mestra (opcionais). PHOTO_MASTER_KEY_VERSION: versão da PHOTO_MASTER_KEY (padrão 1). PHOTO_MASTER_KEYS_OLD: chaves anteriores,
    // `<versão>:<base64 de 32 bytes>` separadas por vírgula, só para abrir. Sem as duas, o anel tem só a versão 1, como antes.
    PHOTO_MASTER_KEY_VERSION: blank(z.coerce.number().int().min(1).max(32767).default(1)),
    PHOTO_MASTER_KEYS_OLD: blank(z.string().optional()),
    PHOTO_LINK_SECRET: blank(z.string().min(32, 'PHOTO_LINK_SECRET precisa de pelo menos 32 caracteres').optional()),
    // HIST-ET-027: contato e versão do aviso de privacidade (rota 103) e limite do arquivo de exportação. Sem PRIVACY_CONTACT_EMAIL o módulo
    // de privacidade recusa a partida. Nenhum é segredo. EXPORT_MAX_BYTES padrão: 300 MB.
    // PRIVACY_NOTICE_VERSION precisa ser igual à maior versão do texto 'privacy' em consent_texts (hoje 2, migração 202701010033).
    PRIVACY_CONTACT_NAME: z.string().min(1).max(120).default('Encarregado de dados'),
    PRIVACY_CONTACT_EMAIL: blank(z.email().max(254).optional()),
    PRIVACY_NOTICE_VERSION: z.string().min(1).max(40).default('2'),
    EXPORT_MAX_BYTES: blank(z.coerce.number().int().min(1024).max(1024 * 1024 * 1024).default(300 * 1024 * 1024)),
    // Prazos de guarda (trabalho diário ops.retention). O padrão é o mínimo aprovado; valor menor derruba a partida.
    RETENTION_ACCESS_MONTHS: blank(z.coerce.number().int().min(RETENTION_MIN.accessMonths).max(120).default(RETENTION_MIN.accessMonths)),
    RETENTION_AUDIT_MONTHS: blank(z.coerce.number().int().min(RETENTION_MIN.auditMonths).max(120).default(RETENTION_MIN.auditMonths)),
    RETENTION_INACTIVE_MONTHS: blank(z.coerce.number().int().min(RETENTION_MIN.inactiveMonths).max(120).default(RETENTION_MIN.inactiveMonths)),
    RETENTION_INACTIVE_GRACE_DAYS: blank(z.coerce.number().int().min(RETENTION_MIN.inactiveGraceDays).max(365).default(RETENTION_MIN.inactiveGraceDays)),
    RETENTION_PROOF_YEARS: blank(z.coerce.number().int().min(RETENTION_MIN.proofYears).max(20).default(RETENTION_MIN.proofYears)),
  })
  .superRefine((env, ctx) => {
    if (env.AI_PROVIDER === 'openrouter') {
      if (!env.OPENROUTER_API_KEY) ctx.addIssue({ code: 'custom', message: 'OPENROUTER_API_KEY é obrigatória com AI_PROVIDER=openrouter', path: ['OPENROUTER_API_KEY'] });
      if (!env.AI_MODEL_WEEK) ctx.addIssue({ code: 'custom', message: 'AI_MODEL_WEEK é obrigatório com AI_PROVIDER=openrouter', path: ['AI_MODEL_WEEK'] });
    }
    if (env.STORAGE_DRIVER === 's3') {
      for (const name of ['S3_BUCKET', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const) {
        if (!env[name]) ctx.addIssue({ code: 'custom', message: `${name} é obrigatória com STORAGE_DRIVER=s3`, path: [name] });
      }
    }
    if (env.PHOTO_MASTER_KEYS_OLD) {
      try {
        if (parseOldKeys(env.PHOTO_MASTER_KEYS_OLD).has(env.PHOTO_MASTER_KEY_VERSION)) {
          ctx.addIssue({ code: 'custom', message: 'PHOTO_MASTER_KEYS_OLD repete a versão atual (PHOTO_MASTER_KEY_VERSION)', path: ['PHOTO_MASTER_KEYS_OLD'] });
        }
      } catch (e) {
        ctx.addIssue({ code: 'custom', message: (e as Error).message, path: ['PHOTO_MASTER_KEYS_OLD'] }); // a mensagem nunca traz o valor
      }
    }
    if (env.PDF_DRIVER === 'http' && !env.PDF_SHARED_SECRET) ctx.addIssue({ code: 'custom', message: 'PDF_SHARED_SECRET é obrigatória com PDF_DRIVER=http', path: ['PDF_SHARED_SECRET'] });
    if (env.NODE_ENV !== 'production') return;
    if (!env.TRUST_PROXY) ctx.addIssue({ code: 'custom', message: 'TRUST_PROXY é obrigatório em produção (true ou false)', path: ['TRUST_PROXY'] });
    if (!env.WEB_SHARED_SECRET) ctx.addIssue({ code: 'custom', message: 'WEB_SHARED_SECRET é obrigatório em produção', path: ['WEB_SHARED_SECRET'] });
    for (const name of ['PHOTO_MASTER_KEY', 'PHOTO_LINK_SECRET'] as const) {
      if (!env[name]) ctx.addIssue({ code: 'custom', message: `${name} é obrigatória em produção`, path: [name] });
    }
    const bad: Array<[string, boolean]> = [
      ['COOKIE_SECURE=false', env.COOKIE_SECURE === 'false'],
      ['AI_PROVIDER=fake', env.AI_PROVIDER === 'fake'],
      ['STORAGE_DRIVER=disk', env.STORAGE_DRIVER === 'disk'],
      ['PDF_DRIVER=fake', env.PDF_DRIVER === 'fake'],
      ['MAIL_DRIVER=file', env.MAIL_DRIVER === 'file'],
    ];
    if (!env.WEB_BASE_URL.startsWith('https://')) ctx.addIssue({ code: 'custom', message: 'WEB_BASE_URL precisa ser https em produção', path: ['WEB_BASE_URL'] });
    // Destinos externos: a mensagem diz a regra e nunca o valor.
    for (const name of ['DATABASE_URL', 'OPS_DATABASE_URL'] as const) {
      const raw = env[name];
      if (raw && !dbTlsOk(raw)) {
        ctx.addIssue({ code: 'custom', message: `${name} precisa de sslmode=require, verify-ca ou verify-full em produção (sem TLS só para host interno sem ponto ou localhost)`, path: [name] });
      }
    }
    const ai = urlOf(env.AI_BASE_URL);
    if (ai?.protocol !== 'https:' || ai.hostname !== PROD_AI_HOST || ai.username || ai.password) {
      ctx.addIssue({ code: 'custom', message: `AI_BASE_URL precisa ser https com host ${PROD_AI_HOST} em produção`, path: ['AI_BASE_URL'] });
    }
    if (env.S3_ENDPOINT && urlOf(env.S3_ENDPOINT)?.protocol !== 'https:') {
      ctx.addIssue({ code: 'custom', message: 'S3_ENDPOINT precisa ser https em produção', path: ['S3_ENDPOINT'] });
    }
    const pdf = urlOf(env.PDF_BASE_URL);
    if (!pdf || !(pdf.protocol === 'https:' || internalHttp(pdf))) {
      ctx.addIssue({ code: 'custom', message: 'PDF_BASE_URL precisa ser https em produção (http só para nome de serviço interno sem ponto ou localhost)', path: ['PDF_BASE_URL'] });
    }
    for (const [label, isBad] of bad) {
      if (isBad) ctx.addIssue({ code: 'custom', message: `${label} é proibido em produção`, path: [label] });
    }
  });

export type Env = z.infer<typeof EnvSchema>;
export const parseEnv = (raw: NodeJS.ProcessEnv): Env => EnvSchema.parse(raw); // variável inválida derruba a partida
