#!/usr/bin/env node
// Gera contract/openapi.json. O documento é escrito aqui; src/modules/*/api/dto/*.spec.ts confere que os esquemas Zod dos DTOs dizem o mesmo.
// Uso: node scripts/openapi-build.mjs [--check]
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const version = readFileSync(join(root, 'contract', 'VERSION'), 'utf8').trim();
// ---- blocos reutilizáveis -------------------------------------------------
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema) => ({ 'application/json': { schema } });
const uuid = { type: 'string', format: 'uuid' };
const dateTime = { type: 'string', format: 'date-time' };
const nullable = (schema) => ({ ...schema, type: [schema.type, 'null'], ...(schema.enum ? { enum: [...schema.enum, null] } : {}) });
const obj = (required, properties) => ({ type: 'object', ...(required.length ? { required } : {}), properties });
const retryAfterHeader = {
  description: 'Segundos até poder tentar de novo.',
  schema: { type: 'integer' },
};
const errorResponse = (description, withRetryAfter = false) => ({
  description,
  ...(withRetryAfter ? { headers: { 'Retry-After': retryAfterHeader } } : {}),
  content: json(ref('ApiError')),
});
// Erros que toda rota autenticada pode devolver. O código exato vem na descrição.
const common = {
  500: errorResponse('INTERNAL'),
  429: errorResponse('RATE_LIMITED', true),
};
const authed = {
  401: errorResponse('AUTH_REQUIRED (token ausente, inválido ou vencido) ou AUTH_SESSION_REVOKED (sessão encerrada)'),
};
const invalid = { 400: errorResponse('VALIDATION_FAILED (corpo ou parâmetro inválido)') };
const noContent = { 204: { description: 'sem corpo' } };
const bearer = [{ bearerAuth: [] }];
const admin = { 'x-roles': ['admin'] }; // rota só de administrador (@Roles('admin')); src/contract.routes.spec.ts confere
const forbidden = { 403: errorResponse('FORBIDDEN (o papel do usuário não pode usar esta rota)') };
const notFound = (what) => ({ 404: errorResponse(`NOT_FOUND (${what} inexistente ou de outra equipe)`) });
const idempotencyKey = {
  name: 'Idempotency-Key',
  in: 'header',
  required: true,
  description: 'UUID novo por ação. Repetir a chave com o mesmo corpo devolve a resposta guardada por 24 horas.',
  schema: uuid,
};
// 422 das rotas idempotentes: chave ausente ou fora do formato UUID, ou chave já usada com outro corpo.
const idempotent422 = (extra) =>
  errorResponse(`${extra}VALIDATION_FAILED (cabeçalho Idempotency-Key ausente ou fora do formato uuid) ou IDEMPOTENCY_KEY_REUSED (a chave já foi usada com outro corpo)`);
const pathParam = (name) => ({ name, in: 'path', required: true, schema: uuid });
const queryParam = (name, schema, description) => ({ name, in: 'query', required: false, ...(description ? { description } : {}), schema });
const pageParams = [
  queryParam('cursor', { type: 'string', minLength: 1, maxLength: 200 }, 'Valor de nextCursor da página anterior.'),
  queryParam('limit', { type: 'integer', minimum: 1, maximum: 100, default: 50 }),
];

const auditActions = ['auth.login', 'auth.login_failed', 'auth.logout', 'auth.password_reset', 'user.role_change', 'user.disable', 'link.change', 'invite.create', 'invite.accept', 'week.approve', 'week.change_decision', 'consent.grant', 'consent.decline', 'consent.revoke', 'access.health_read', 'access.photo_view', 'export.request', 'export.download', 'account.erase', 'flag.change', 'authz.denied', 'ai.call', 'team.update']; // src/modules/audit/audit.actions.ts; o teste de contrato confere
const consentKinds = ['health', 'health_diary', 'meal_ai', 'album', 'album_coach', 'bodyfat'];

// ---- HIST-ET-009, 010 e 011 ------------------------------------------------
// `details` do erro é sempre uma lista; nestas rotas ela traz um objeto com os campos abaixo (x-details-item).
const withDetails = (response, item) => ({ ...response, 'x-details-item': item });
const date = { type: 'string', format: 'date' };
const lookupCode = { type: 'string', pattern: '^[a-z_]{2,30}$' };
const uniqueArray = (items, extra = {}) => ({ type: 'array', items, uniqueItems: true, ...extra });
const exerciseKinds = ['strength', 'gymnastics', 'cardio', 'accessory'];
const exerciseRegions = ['neck', 'shoulder', 'elbow_wrist', 'upper_back', 'lower_back', 'hip', 'knee', 'ankle_foot'];
const injuryRegions = [...exerciseRegions, 'other'];
const consentStateNames = ['never', 'granted', 'declined', 'revoked'];
const athleteRefParam = {
  name: 'athleteId',
  in: 'path',
  required: true,
  description: 'UUID do aluno, ou "me" para o próprio aluno. Outro texto devolve 404.',
  schema: { type: 'string', minLength: 1, maxLength: 64 },
};
const pageOf = (item) => obj(['items', 'nextCursor'], { items: { type: 'array', items: ref(item) }, nextCursor: nullable({ type: 'string' }) });
const exerciseProps = {
  id: uuid,
  slug: { type: 'string' },
  namePt: { type: 'string' },
  patternCode: { type: 'string' },
  kind: { type: 'string', enum: exerciseKinds },
  isTechnique: { type: 'boolean' },
  highImpact: { type: 'boolean' },
  stressRegions: { type: 'array', items: { type: 'string', enum: exerciseRegions } },
  videoQuery: { type: 'string' },
  equipment: { type: 'array', items: { type: 'string' } },
  scope: { type: 'string', enum: ['base', 'team'] },
  archived: { type: 'boolean' },
};
const exerciseRequired = Object.keys(exerciseProps);
const tuple2 = { type: 'array', prefixItems: [{ type: 'number' }, { type: 'number' }], minItems: 2, maxItems: 2 };
const profileUpdateProps = {
  goal: nullable({ type: 'string', enum: ['strength', 'hypertrophy', 'conditioning', 'weight_loss', 'general'] }),
  level: nullable({ type: 'string', enum: ['beginner', 'intermediate', 'advanced'] }),
  daysPerWeek: nullable({ type: 'integer', minimum: 1, maximum: 7 }),
  minutesPerSession: nullable({ type: 'integer', minimum: 20, maximum: 180 }),
};
const profileFields = ['goal', 'level', 'daysPerWeek', 'minutesPerSession'];
// Dado de saúde: x-health lista as autorizações exigidas; src/contract.rules.spec.ts confere quais rotas a levam.
const health = { 'x-health': ['health'] };
const consentRequired = (extra = '') => withDetails(errorResponse(`CONSENT_REQUIRED (falta a autorização health do aluno na versão vigente do texto; o corpo não diz se há lesão) ou FORBIDDEN (${extra}papel ou vínculo não permitem)`), obj(['kinds'], { kinds: { type: 'array', items: { type: 'string', enum: consentKinds } } }));
const pathExerciseId = { name: 'id', in: 'path', required: true, schema: uuid };

// ---- HIST-ET-013, 014 e 015: semana de treino (rotas 47 a 58 e 62) ----
// Vocabulário do motor (src/method, L-36). As listas abaixo são cópias só do documento: src/modules/weeks/api/*.contract.spec.ts confere cada uma contra o motor.
const intentCodes = ['progredir', 'segurar', 'renovar', 'progredir_carga_volume', 'pico', 'deload', 'readaptacao'];
const phaseCodes = ['readaptacao', 'base', 'progressao', 'pico', 'deload', 'recomeco'];
const blockKinds = ['warmup', 'core', 'skill', 'strength', 'metcon', 'accessory', 'cooldown', 'recovery'];
const formatCodes = ['amrap', 'emom', 'for_time', 'ladder_21_15_9', 'chipper', 'n_rounds', 'death_by', 'intervals', 'tabata', 'engine'];
const loadKinds = ['none', 'pct_1rm', 'rpe', 'kg']; // leitura: item antigo pode ter kg
const loadKindsInput = ['none', 'pct_1rm', 'rpe']; // gravação: kg novo não se grava (B10)
const versionStates = ['draft', 'in_review', 'published', 'archived'];
const openStates = ['draft', 'in_review'];
const versionSources = ['ai', 'manual', 'copy'];
const startedFromCodes = ['previous', 'ai', 'empty'];
const itemOrigins = ['ai', 'coach'];
const changeStates = ['pending', 'confirmed', 'reverted'];
const changeFields = ['pct_1rm', 'rpe'];
const changeCategories = ['up', 'down', 'swapped', 'added', 'removed', 'same', 'format_order'];
const ruleIds = ['R01', 'R02', 'R03', 'R04', 'R05', 'R06', 'R07', 'R08', 'R09', 'R10', 'R11', 'R12', 'W01', 'W02', 'W03', 'W04', 'W05'];
const ruleCodes = [
  'PEAK_AFTER_PEAK', 'ONLY_DELOAD_AFTER_PEAK', 'INJURY_CONFLICT', 'REHAB_NO_PERCENT_OR_MAX', 'EQUIPMENT_MISSING', 'MOVEMENT_REPEAT', 'PAGE_OVER_LIMIT',
  'NO_ONE_RM_FOR_PERCENT', 'VIDEO_QUERY_INVALID', 'EXERCISE_NOT_ALLOWED', 'TRIO_NOT_DIVISIBLE', 'CHANGE_PENDING',
  'LOAD_OUT_OF_RANGE', 'PAGE_FULL', 'DELOAD_VOLUME_OFF', 'PEAK_VOLUME_UP', 'NO_ONE_RM_MARK',
];
const warningIds = ['W01', 'W02', 'W03', 'W04', 'W05'];
// Motivos de intenção recusada: os quatro do motor (IntentReason sem 'ok') mais a pré-condição de dado da L-56.
const intentDisabledCodes = ['INJURY_ONLY_READAPT', 'ONLY_DELOAD_AFTER_PEAK', 'PEAK_AFTER_PEAK', 'NOT_ALLOWED_FROM_PHASE', 'NO_ONE_RM_FOR_PEAK'];
const aiRequestStatuses = ['queued', 'running', 'succeeded', 'failed'];
const pdfStatuses = ['none', 'pending', 'rendering', 'ready', 'qa_failed', 'failed']; // os 5 estados de pdf_artifacts (HIST-ET-017) mais 'none' (sem artefato)

const desc = (schema, description) => ({ ...schema, description });
const nullableRef = (name) => ({ anyOf: [ref(name), { type: 'null' }] });
const strictObj = (required, properties, description) => ({ ...obj(required, properties), additionalProperties: false, ...(description ? { description } : {}) });
const dayIndexSchema = { type: 'integer', minimum: 1, maximum: 7 };
const partSchema = { type: 'integer', minimum: 1, maximum: 2 };
const enumOf = (values, description) => desc({ type: 'string', enum: values }, description);
const coachOnly = { 'x-roles': ['coach'] };
const coachOrAthlete = { 'x-roles': ['athlete', 'coach'] };
const versionIdParam = desc(pathParam('versionId'), 'Identificador da versão da semana.');
const ifMatchParam = (required, description) => ({
  name: 'If-Match',
  in: 'header',
  required,
  description,
  schema: { type: 'string', pattern: '^[1-9][0-9]*$' },
});
const idempotencyKeyOptional = {
  name: 'Idempotency-Key',
  in: 'header',
  required: false,
  description: 'Opcional. UUID novo por ação. Repetir a chave com o mesmo corpo devolve a resposta guardada por 24 horas.',
  schema: uuid,
};
const weekNotFound = (what = 'semana') => ({ 404: errorResponse(`NOT_FOUND (${what} inexistente, de outra equipe, de aluno sem vínculo ativo com o treinador, ou, para o aluno, que não é dele ou não está publicada; corpo igual em todos os casos)`) });
const detailsOneOf = (byTitle) => ({ oneOf: Object.entries(byTitle).map(([title, schema]) => ({ title, ...schema })) });
const notEditableDetails = obj(['state'], { state: enumOf(versionStates, 'Estado atual da versão. Só draft e in_review aceitam alteração.') });
const revisionConflictDetails = obj(['currentRevision', 'currentState', 'updatedAt'], {
  currentRevision: desc({ type: 'integer', minimum: 1 }, 'Revisão gravada agora. A tela busca a versão pela rota 50 e mostra o aviso; o texto digitado fica no aparelho.'),
  currentState: enumOf(versionStates, 'Estado atual da versão.'),
  updatedAt: desc(dateTime, 'Instante da última gravação feita por outra tela.'),
});
const contentInvalidDetails = obj([], {
  exerciseId: desc(uuid, 'Exercício que a equipe não vê, de outra equipe ou arquivado.'),
  itemId: desc(uuid, 'Item enviado com id que não pertence a esta versão.'),
  dayIndex: desc(dayIndexSchema, 'Dia do bloco com parâmetro de formato inválido.'),
  field: desc({ type: 'string', maxLength: 80 }, 'Campo recusado, por exemplo formatParams.minutes.'),
});
const generatingNote = 'Enquanto a geração por IA estiver em queued ou running (campo generation do WeekVersionDto), a versão não aceita alteração e a rota responde WEEK_GENERATING.';

// ---- HIST-ET-017 e 018: PDF da semana, sincronização, pacote sem internet, sessões e alertas de dor (rotas 59, 60 e 63 a 68) ----
// Cópias só do documento: src/modules/pdf/api/pdf.contract.spec.ts e src/modules/training/api/*.contract.spec.ts conferem cada uma contra os DTOs Zod e o código.
const pdfFailureCodes = ['PDF_QA_FAILED', 'PDF_RENDER_FAILED'];
const requestedPdfStatuses = ['pending', 'rendering'];
const syncRejectionCodes = ['PARENT_MISSING', 'VALIDATION', 'PERMISSION', 'CONSENT_REQUIRED', 'DUPLICATE_RESULT', 'ID_CONFLICT', 'ENTITY_UNSUPPORTED'];
const syncRejectActions = ['retry', 'retry_after_update', 'retry_after_consent', 'retry_with_new_id', 'give_up'];
const packConsentStates = ['granted', 'declined', 'revoked', 'none', 'stale'];
const goalCodes = ['strength', 'hypertrophy', 'conditioning', 'weight_loss', 'general'];
const levelCodes = ['beginner', 'intermediate', 'advanced'];
const rpeSchema = { type: 'number', minimum: 1, maximum: 10 };
const loadKgSchema = { type: 'number', minimum: 0, maximum: 999 };
const repsSchema = { type: 'integer', minimum: 0, maximum: 999 };
const setNoSchema = { type: 'integer', minimum: 1, maximum: 99 };
const optionalFlag = (description) => desc({ type: 'boolean' }, `${description} Só aparece com o valor true.`);
const headerParam = (name, description) => ({ name, in: 'header', required: false, description, schema: { type: 'string', maxLength: 200 } });
const painNotFound = { 404: errorResponse('NOT_FOUND (alerta inexistente, de outra equipe ou de aluno sem vínculo ativo com o treinador; corpo igual em todos os casos)') };
const sessionNotFound = (what) => ({ 404: errorResponse(`NOT_FOUND (${what} inexistente, de outra equipe, de aluno sem vínculo ativo com o treinador ou, para o aluno, que não é dele; corpo igual em todos os casos)`) });

// ---- HIST-ET-021: turmas, WOD e quadro (rotas 69 a 80) ----
const wodFormats = ['amrap', 'emom', 'for_time', 'ladder_21_15_9', 'chipper', 'n_rounds', 'death_by', 'intervals', 'tabata', 'engine']; // FORMAT_CODES do motor (L-36)
const wodStates = ['draft', 'published', 'archived'];
const wodModalities = ['solo', 'pair', 'trio'];
const pathCohortId = pathParam('cohortId');
const pathWodId = pathParam('wodId');
const wodViolation = withDetails(
  errorResponse('WOD_RULE_VIOLATION (o WOD não segue as regras do formato; details lista uma violação por item e nada é gravado) ou VALIDATION_FAILED (campo com formato errado)'),
  obj(['rule', 'path'], { rule: { type: 'string', enum: ['R07', 'R10', 'R11', 'FORMAT'] }, path: { type: 'string' } }),
);
const intField = (min, max) => nullable({ type: 'integer', minimum: min, maximum: max });
const cohortResponses = (extra = {}) => ({ ...invalid, ...authed, ...forbidden, ...extra, ...common });

const doc = {
  openapi: '3.1.0',
  info: { title: 'Evo-Training API', version },
  paths: {
    '/healthz': {
      get: {
        operationId: 'healthz',
        summary: 'A API está de pé',
        responses: {
          200: {
            description: 'ok',
            content: { 'application/json': { schema: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean', const: true } } } } },
          },
        },
      },
    },
    '/readyz': {
      get: {
        operationId: 'readyz',
        summary: 'A API está pronta (banco responde)',
        responses: {
          200: {
            description: 'pronta',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['db', 'queue'],
                  properties: { db: { type: 'boolean', const: true }, queue: { type: 'null' } },
                },
              },
            },
          },
          503: {
            description: 'banco indisponível',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['db', 'queue'],
                  properties: { db: { type: 'boolean', const: false }, queue: { type: 'null' } },
                },
              },
            },
          },
        },
      },
    },
    '/v1/auth/login': {
      post: {
        operationId: 'login',
        summary: 'Entrar com e-mail e senha',
        security: [],
        requestBody: { required: true, content: json(ref('LoginRequest')) },
        responses: {
          200: { description: 'ok', content: json(ref('LoginResponse')) },
          ...invalid,
          401: errorResponse('AUTH_INVALID_CREDENTIALS (e-mail inexistente, senha errada ou e-mail travado; com `Retry-After` e `retryAfterSec` quando travado)', true),
          ...common,
        },
      },
    },
    '/v1/auth/logout': {
      post: {
        operationId: 'logout',
        summary: 'Encerrar a sessão atual',
        security: bearer,
        responses: { ...noContent, ...authed, ...common },
      },
    },
    '/v1/me': {
      get: {
        operationId: 'getMe',
        summary: 'Dados do usuário autenticado e termos pendentes',
        security: bearer,
        responses: { 200: { description: 'ok', content: json(ref('MeResponse')) }, ...authed, ...common },
      },
    },
    '/v1/me/password': {
      post: {
        operationId: 'changePassword',
        summary: 'Trocar a senha (revoga as outras sessões)',
        security: bearer,
        requestBody: { required: true, content: json(ref('ChangePasswordRequest')) },
        responses: {
          ...noContent,
          ...invalid,
          ...authed,
          422: errorResponse('PASSWORD_INVALID (senha atual errada) ou PASSWORD_WEAK (nova senha fora de 10 a 128 caracteres)'),
          ...common,
        },
      },
    },
    '/v1/me/sessions': {
      get: {
        operationId: 'listMySessions',
        summary: 'Aparelhos com sessão aberta',
        security: bearer,
        responses: { 200: { description: 'ok', content: json({ type: 'array', items: ref('SessionItem') }) }, ...authed, ...common },
      },
      delete: {
        operationId: 'revokeOtherSessions',
        summary: 'Encerrar todas as sessões, menos a atual',
        security: bearer,
        responses: { ...noContent, ...authed, ...common },
      },
    },
    '/v1/me/sessions/{sessionId}': {
      delete: {
        operationId: 'revokeSession',
        summary: 'Encerrar uma sessão do próprio usuário',
        security: bearer,
        parameters: [{ name: 'sessionId', in: 'path', required: true, schema: uuid }],
        responses: {
          ...noContent,
          ...invalid,
          ...authed,
          404: errorResponse('NOT_FOUND (sessão inexistente ou de outro usuário)'),
          ...common,
        },
      },
    },
    '/v1/me/terms': {
      get: {
        operationId: 'getMyTerms',
        summary: 'Versão vigente dos termos e o aceite do usuário',
        security: bearer,
        responses: { 200: { description: 'ok', content: json(ref('TermsResponse')) }, ...authed, ...common },
      },
    },
    '/v1/me/terms-acceptances': {
      post: {
        operationId: 'acceptTerms',
        summary: 'Aceitar a versão vigente de um documento',
        security: bearer,
        requestBody: { required: true, content: json(ref('TermsAcceptanceRequest')) },
        responses: {
          ...noContent,
          ...invalid,
          ...authed,
          422: errorResponse('VALIDATION_FAILED (a versão não é a vigente)'),
          ...common,
        },
      },
    },
    '/v1/auth/password-reset/request': {
      post: {
        operationId: 'requestPasswordReset',
        summary: 'Pedir link de redefinição de senha (resposta igual com e sem e-mail cadastrado)',
        security: [],
        requestBody: { required: true, content: json(ref('PasswordResetRequest')) },
        responses: { 202: { description: 'sem corpo; sempre igual, mesmo para e-mail inexistente' }, ...invalid, ...common },
      },
    },
    '/v1/auth/password-reset/confirm': {
      post: {
        operationId: 'confirmPasswordReset',
        summary: 'Definir a nova senha com o token recebido por e-mail (uso único; revoga todas as sessões)',
        security: [],
        requestBody: { required: true, content: json(ref('PasswordResetConfirm')) },
        responses: {
          ...noContent,
          ...invalid,
          410: errorResponse('TOKEN_INVALID (token inexistente, usado ou vencido)'),
          422: errorResponse('PASSWORD_WEAK (nova senha fora de 10 a 128 caracteres)'),
          ...common,
        },
      },
    },
    '/v1/auth/invites/inspect': {
      post: {
        operationId: 'inspectInvite',
        summary: 'Ver nome da equipe, papéis, e-mail mascarado e documentos a aceitar de um convite',
        security: [],
        requestBody: { required: true, content: json(ref('InviteInspectRequest')) },
        responses: {
          200: { description: 'ok', content: json(ref('InviteInspectResponse')) },
          ...invalid,
          410: errorResponse('TOKEN_INVALID (convite inexistente, usado, revogado ou vencido)'),
          ...common,
        },
      },
    },
    '/v1/auth/invites/accept': {
      post: {
        operationId: 'acceptInvite',
        summary: 'Aceitar o convite: cria o usuário e abre a sessão',
        security: [],
        requestBody: { required: true, content: json(ref('InviteAcceptRequest')) },
        responses: {
          201: { description: 'usuário criado e sessão aberta', content: json(ref('LoginResponse')) },
          ...invalid,
          409: errorResponse('EMAIL_IN_USE (o e-mail já existe em alguma equipe)'),
          410: errorResponse('TOKEN_INVALID (convite inexistente, usado, revogado ou vencido)'),
          422: errorResponse('AGE_UNDER_18 (aluno menor de 18 anos), PASSWORD_WEAK (senha fora de 10 a 128 caracteres) ou VALIDATION_FAILED (documentos vigentes não aceitos ou aluno sem birthDate)'),
          ...common,
        },
      },
    },
    '/v1/team': {
      get: {
        operationId: 'getTeam',
        summary: 'Nome, cor e fuso da equipe do usuário autenticado',
        security: bearer,
        responses: { 200: { description: 'ok', content: json(ref('TeamResponse')) }, ...authed, ...common },
      },
      patch: {
        operationId: 'updateTeam',
        summary: 'Alterar nome e cor da equipe',
        security: bearer,
        ...admin,
        requestBody: { required: true, content: json(ref('UpdateTeamRequest')) },
        responses: {
          200: { description: 'equipe atualizada', content: json(ref('TeamResponse')) },
          ...invalid,
          ...authed,
          ...forbidden,
          409: errorResponse('CONFLICT (já existe equipe com este nome)'),
          422: errorResponse('THEME_LOW_CONTRAST (a cor não tem contraste mínimo; nada é salvo)'),
          ...common,
        },
      },
    },
    '/v1/team/users': {
      get: {
        operationId: 'listTeamUsers',
        summary: 'Usuários da equipe, do mais novo ao mais antigo',
        security: bearer,
        ...admin,
        parameters: [
          queryParam('role', { type: 'string', enum: ['admin', 'coach', 'athlete'] }),
          queryParam('status', { type: 'string', enum: ['active', 'disabled'] }),
          ...pageParams,
        ],
        responses: { 200: { description: 'ok', content: json(ref('TeamUsersPage')) }, ...invalid, ...authed, ...forbidden, ...common },
      },
    },
    '/v1/team/users/{userId}': {
      patch: {
        operationId: 'updateTeamUser',
        summary: 'Alterar papéis ou estado de um usuário da equipe',
        security: bearer,
        ...admin,
        parameters: [pathParam('userId')],
        requestBody: { required: true, content: json(ref('UpdateUserRequest')) },
        responses: {
          200: { description: 'usuário atualizado', content: json(ref('TeamUserItem')) },
          ...invalid,
          ...authed,
          ...forbidden,
          ...notFound('usuário'),
          409: errorResponse('LAST_ADMIN (a equipe ficaria sem administrador ativo)'),
          422: errorResponse('ROLE_INVALID (aluno com outro papel, ou usuário sem papel)'),
          ...common,
        },
      },
    },
    '/v1/team/invites': {
      post: {
        operationId: 'createInvite',
        summary: 'Convidar administrador, treinador ou aluno (envia o e-mail; a resposta nunca traz o token)',
        security: bearer,
        ...admin,
        parameters: [idempotencyKey],
        requestBody: { required: true, content: json(ref('CreateInviteRequest')) },
        responses: {
          201: { description: 'convite criado', content: json(ref('InviteItem')) },
          400: errorResponse('VALIDATION_FAILED (corpo inválido)'),
          ...authed,
          ...forbidden,
          409: errorResponse('EMAIL_IN_USE (o e-mail já existe em alguma equipe), CONFLICT (já existe convite aberto para o e-mail; use reenviar) ou IDEMPOTENCY_IN_PROGRESS (a mesma chave ainda está em execução)'),
          422: idempotent422('ROLE_INVALID (combinação de papéis ou coachId inválido), '),
          502: errorResponse('MAIL_FAILED (o convite ficou gravado; reenvie)'),
          ...common,
        },
      },
      get: {
        operationId: 'listInvites',
        summary: 'Convites da equipe com o estado de cada um',
        security: bearer,
        ...admin,
        parameters: [queryParam('state', { type: 'string', enum: ['open', 'used', 'revoked', 'expired'] }), ...pageParams],
        responses: { 200: { description: 'ok', content: json(ref('TeamInvitesPage')) }, ...invalid, ...authed, ...forbidden, ...common },
      },
    },
    '/v1/team/invites/{inviteId}/resend': {
      post: {
        operationId: 'resendInvite',
        summary: 'Reenviar convite: revoga o aberto e cria outro',
        security: bearer,
        ...admin,
        parameters: [pathParam('inviteId'), idempotencyKey],
        responses: {
          200: { description: 'novo convite criado', content: json(ref('InviteItem')) },
          400: errorResponse('VALIDATION_FAILED (inviteId inválido)'),
          ...authed,
          ...forbidden,
          ...notFound('convite'),
          409: errorResponse('CONFLICT (convite já usado) ou IDEMPOTENCY_IN_PROGRESS (a mesma chave ainda está em execução)'),
          422: idempotent422(''),
          502: errorResponse('MAIL_FAILED (o novo convite ficou gravado; reenvie)'),
          ...common,
        },
      },
    },
    '/v1/team/invites/{inviteId}': {
      delete: {
        operationId: 'revokeInvite',
        summary: 'Revogar convite aberto',
        security: bearer,
        ...admin,
        parameters: [pathParam('inviteId')],
        responses: {
          ...noContent,
          ...invalid,
          ...authed,
          ...forbidden,
          ...notFound('convite'),
          409: errorResponse('CONFLICT (convite já usado)'),
          ...common,
        },
      },
    },
    '/v1/team/athletes/{athleteId}/coach': {
      put: {
        operationId: 'changeAthleteCoach',
        summary: 'Trocar o treinador do aluno (encerra o vínculo ativo e cria outro; vale na hora)',
        security: bearer,
        ...admin,
        parameters: [pathParam('athleteId')],
        requestBody: { required: true, content: json(ref('ChangeCoachRequest')) },
        responses: {
          200: { description: 'vínculo ativo; o mesmo treinador de novo devolve o vínculo atual sem gravar nada', content: json(ref('AthleteLink')) },
          ...invalid,
          ...authed,
          ...forbidden,
          404: errorResponse('NOT_FOUND (aluno inexistente, que não é aluno ou de outra equipe)'),
          409: errorResponse('CONFLICT (outra troca aconteceu ao mesmo tempo; tente de novo)'),
          422: errorResponse('ROLE_INVALID (coachId não é treinador ativo da equipe)'),
          ...common,
        },
      },
    },
    '/v1/athletes': {
      get: {
        operationId: 'listAthletes',
        summary: 'Alunos que o usuário pode ver (administrador: todos; treinador: os vinculados a ele)',
        security: bearer,
        'x-roles': ['admin', 'coach'],
        parameters: [
          queryParam('q', { type: 'string', minLength: 1, maxLength: 100 }, 'Parte do nome.'),
          queryParam('status', { type: 'string', enum: ['active', 'disabled'], default: 'active' }),
          ...pageParams,
        ],
        responses: { 200: { description: 'ok, por lower(nome) e id', content: json(ref('AthletesPage')) }, ...invalid, ...authed, ...forbidden, ...common },
      },
    },
    '/v1/athletes/{athleteId}': {
      get: {
        operationId: 'getAthlete',
        summary: 'Resumo do aluno (o AccessGate decide o acesso)',
        security: bearer,
        parameters: [{ name: 'athleteId', in: 'path', required: true, description: 'UUID do aluno, ou "me" para o próprio aluno. Outro texto devolve 404.', schema: { type: 'string', minLength: 1, maxLength: 64 } }],
        responses: {
          200: { description: 'ok', content: json(ref('AthleteSummary')) },
          ...authed,
          ...forbidden,
          404: errorResponse('NOT_FOUND (aluno inexistente, que não é aluno, de outra equipe ou id mal escrito; corpo igual em todos os casos)'),
          ...common,
        },
      },
    },
    '/v1/team/audit': {
      get: {
        operationId: 'listTeamAudit',
        summary: 'Auditoria da equipe, do mais novo ao mais antigo (a consulta não grava auditoria)',
        security: bearer,
        ...admin,
        parameters: [
          queryParam('action', { type: 'string', enum: auditActions }),
          queryParam('actorId', uuid),
          queryParam('subjectId', uuid),
          queryParam('from', dateTime, 'Início do período (inclusive), ISO 8601 com fuso.'),
          queryParam('to', dateTime, 'Fim do período (exclusivo), ISO 8601 com fuso.'),
          ...pageParams,
        ],
        responses: {
          200: { description: 'ok, por occurredAt e id', content: json(ref('AuditPage')) },
          400: errorResponse('VALIDATION_FAILED (formato errado: ação desconhecida, uuid ou data malformados, cursor ilegível)'),
          ...authed,
          ...forbidden,
          422: errorResponse('VALIDATION_FAILED (from depois de to, ou intervalo maior que 366 dias)'),
          ...common,
        },
      },
    },
    // ---- HIST-ET-011: ficha, marcas, lesões (rotas 29 a 36) ----
    '/v1/athletes/{athleteId}/profile': {
      get: {
        operationId: 'getAthleteProfile',
        summary: 'Ficha do aluno e equipamento (aluno, treinador vinculado ou administrador)',
        security: bearer,
        parameters: [athleteRefParam],
        responses: {
          200: { description: 'ok; aluno sem ficha recebe campos nulos, complete false e bodyweightOnly true', content: json(ref('AthleteProfile')) },
          ...authed,
          403: errorResponse('FORBIDDEN (treinador sem vínculo ativo com o aluno)'),
          404: errorResponse('NOT_FOUND (aluno inexistente, de outra equipe ou id mal escrito; corpo igual em todos os casos)'),
          ...common,
        },
      },
      put: {
        operationId: 'putAthleteProfile',
        summary: 'Gravar a ficha e trocar a lista de equipamento (não altera showOnBoard)',
        security: bearer,
        'x-roles': ['coach'],
        parameters: [athleteRefParam],
        requestBody: { required: true, content: json(ref('PutProfileRequest')) },
        responses: {
          200: { description: 'ficha gravada', content: json(ref('AthleteProfile')) },
          400: errorResponse('VALIDATION_FAILED (formato errado: campo fora da faixa ou do enum, equipamento repetido ou mal escrito)'),
          ...authed,
          403: errorResponse('FORBIDDEN (administrador e aluno não escrevem a ficha; treinador sem vínculo ativo)'),
          404: errorResponse('NOT_FOUND (aluno inexistente, de outra equipe ou id mal escrito)'),
          422: errorResponse('VALIDATION_FAILED (código de equipamento que não existe; nada é gravado)'),
          ...common,
        },
      },
    },
    '/v1/athletes/{athleteId}/marks': {
      get: {
        operationId: 'listAthleteMarks',
        summary: 'Marca de 1RM vigente de cada exercício, por nome do exercício',
        security: bearer,
        'x-roles': ['athlete', 'coach'],
        parameters: [athleteRefParam],
        responses: {
          200: { description: 'ok', content: json(ref('AthleteMarksResponse')) },
          ...authed,
          ...forbidden,
          404: errorResponse('NOT_FOUND (aluno inexistente, de outra equipe ou id mal escrito)'),
          ...common,
        },
      },
    },
    '/v1/athletes/{athleteId}/marks/{exerciseId}': {
      put: {
        operationId: 'putAthleteMark',
        summary: 'Gravar a marca de 1RM de um exercício de força (repetir o mesmo dia corrige o valor)',
        security: bearer,
        'x-roles': ['athlete', 'coach'],
        parameters: [athleteRefParam, pathParam('exerciseId')],
        requestBody: { required: true, content: json(ref('PutMarkRequest')) },
        responses: {
          200: { description: 'marca gravada', content: json(ref('AthleteMark')) },
          400: errorResponse('VALIDATION_FAILED (formato errado: peso fora de 0 a 999 ou com mais de 2 casas, data mal escrita, exerciseId inválido)'),
          ...authed,
          ...forbidden,
          404: errorResponse('NOT_FOUND (aluno inexistente, de outra equipe ou id mal escrito)'),
          409: withDetails(errorResponse('MARK_CONFIRM_REQUIRED (acima de 300 kg ou mais de 30% acima da marca anterior; nada é gravado; reenviar com confirmUnusual true)'), obj(['oneRmKg', 'previousKg'], { oneRmKg: { type: 'number' }, previousKg: nullable({ type: 'number' }) })),
          422: withDetails(errorResponse('MARK_EXERCISE_INVALID (exercício inexistente, arquivado ou que não é de força) ou VALIDATION_FAILED (measuredOn depois de hoje no fuso da equipe)'), obj(['reason'], { reason: { type: 'string', enum: ['not_found', 'archived', 'not_strength'] } })),
          ...common,
        },
      },
    },
    '/v1/athletes/{athleteId}/injuries': {
      get: {
        operationId: 'listAthleteInjuries',
        summary: 'Lesões do aluno (dado de saúde; ativas primeiro). O aluno sem a autorização health recebe lista vazia e hiddenByConsent true',
        security: bearer,
        'x-roles': ['athlete', 'coach'],
        ...health,
        parameters: [athleteRefParam],
        responses: {
          200: { description: 'ok', content: json(ref('AthleteInjuriesResponse')) },
          ...authed,
          403: consentRequired('administrador nunca lê lesão; '),
          404: errorResponse('NOT_FOUND (aluno inexistente, de outra equipe ou id mal escrito)'),
          ...common,
        },
      },
      post: {
        operationId: 'createAthleteInjury',
        summary: 'Registrar lesão (região obrigatória; exige a autorização health do aluno)',
        security: bearer,
        'x-roles': ['athlete', 'coach'],
        ...health,
        parameters: [athleteRefParam],
        requestBody: { required: true, content: json(ref('CreateInjuryRequest')) },
        responses: {
          201: { description: 'lesão registrada', content: json(ref('AthleteInjury')) },
          400: errorResponse('VALIDATION_FAILED (formato errado: região ausente ou fora da lista, nota com mais de 300 caracteres, data mal escrita)'),
          ...authed,
          403: consentRequired('administrador nunca escreve lesão; '),
          404: errorResponse('NOT_FOUND (aluno inexistente, de outra equipe ou id mal escrito)'),
          409: errorResponse('CONFLICT (já existe lesão ativa na mesma região e no mesmo padrão)'),
          422: errorResponse('VALIDATION_FAILED (startedOn depois de hoje no fuso da equipe, ou patternCode que não existe)'),
          ...common,
        },
      },
    },
    '/v1/athletes/{athleteId}/injuries/{injuryId}': {
      patch: {
        operationId: 'updateAthleteInjury',
        summary: 'Encerrar a lesão ou mudar a nota (lesão encerrada não reabre)',
        security: bearer,
        'x-roles': ['athlete', 'coach'],
        ...health,
        parameters: [athleteRefParam, pathParam('injuryId')],
        requestBody: { required: true, content: json(ref('UpdateInjuryRequest')) },
        responses: {
          200: { description: 'lesão atualizada', content: json(ref('AthleteInjury')) },
          400: errorResponse('VALIDATION_FAILED (formato errado: injuryId inválido, nota com mais de 300 caracteres, data mal escrita)'),
          ...authed,
          403: consentRequired('administrador nunca escreve lesão; '),
          404: errorResponse('NOT_FOUND (aluno ou lesão inexistente, de outro aluno ou de outra equipe)'),
          422: errorResponse('VALIDATION_FAILED (closedOn antes de startedOn ou depois de hoje; lesão já encerrada; nota alterada em lesão encerrada)'),
          ...common,
        },
      },
    },
    '/v1/athletes/me/preferences': {
      put: {
        operationId: 'putMyPreferences',
        summary: 'O aluno escolhe se aparece no quadro da turma (padrão desligado)',
        security: bearer,
        'x-roles': ['athlete'],
        requestBody: { required: true, content: json(ref('PreferencesRequest')) },
        responses: { ...noContent, ...invalid, ...authed, ...forbidden, ...common },
      },
    },
    // ---- HIST-ET-010: autorizações e chaves gerais (rotas 37, 38, 39 e 104) ----
    '/v1/consents/texts': {
      get: {
        operationId: 'getConsentTexts',
        summary: 'Texto vigente das seis autorizações',
        security: bearer,
        responses: { 200: { description: 'ok; um texto por tipo, na ordem fixa dos tipos', content: json(ref('ConsentTextsResponse')) }, ...authed, ...common },
      },
    },
    '/v1/athletes/me/consents': {
      get: {
        operationId: 'listMyConsents',
        summary: 'Estado das seis autorizações do aluno',
        security: bearer,
        'x-roles': ['athlete'],
        responses: { 200: { description: 'ok; seis itens na ordem fixa dos tipos', content: json(ref('ConsentsResponse')) }, ...authed, ...forbidden, ...common },
      },
      post: {
        operationId: 'decideMyConsent',
        summary: 'Ativar, recusar ou revogar uma autorização (repetir a mesma decisão devolve o estado sem gravar)',
        security: bearer,
        'x-roles': ['athlete'],
        requestBody: { required: true, content: json(ref('DecideConsentRequest')) },
        responses: {
          200: { description: 'estado do tipo depois da decisão', content: json(ref('ConsentStatus')) },
          ...invalid,
          ...authed,
          403: errorResponse('FEATURE_DISABLED (bodyfat com a chave desligada) ou FORBIDDEN (só o aluno decide)'),
          409: withDetails(errorResponse('CONSENT_TEXT_STALE (textVersion não é a vigente; nada é gravado)'), obj(['currentVersion'], { currentVersion: { type: 'integer' } })),
          422: errorResponse('CONSENT_TRANSITION_INVALID (por exemplo declined depois de granted, ou revoked sem granted antes) ou VALIDATION_FAILED (eraseData fora de revoked de album, health_diary ou health)'),
          ...common,
        },
      },
    },
    '/v1/features': {
      get: {
        operationId: 'getFeatures',
        summary: 'Chaves gerais (iguais para todas as equipes)',
        security: bearer,
        responses: { 200: { description: 'ok', content: json(ref('FeaturesResponse')) }, ...authed, ...common },
      },
    },
    // ---- HIST-ET-009: catálogo de exercícios (rotas 40 a 46) ----
    '/v1/catalog/meta': {
      get: {
        operationId: 'getCatalogMeta',
        summary: 'Equipamentos, padrões, formatos, intenções e tabelas de conversão (igual para todos os papéis)',
        security: bearer,
        responses: { 200: { description: 'ok', content: json(ref('CatalogMeta')) }, ...authed, ...common },
      },
    },
    '/v1/catalog/exercises': {
      get: {
        operationId: 'listExercises',
        summary: 'Exercícios da plataforma e da equipe, por nome sem acento e id',
        security: bearer,
        parameters: [
          queryParam('q', { type: 'string', minLength: 1, maxLength: 80 }, 'Parte do nome, sem diferenciar acento nem caixa.'),
          queryParam('pattern', lookupCode, 'Código do padrão de movimento.'),
          queryParam('kind', { type: 'string', enum: exerciseKinds }),
          queryParam('equipment', { type: 'string', minLength: 1, maxLength: 600 }, 'Códigos separados por vírgula; devolve o exercício que exige pelo menos um deles.'),
          queryParam('includeArchived', { type: 'string', enum: ['true', 'false'] }, 'Padrão false. Só vale para administrador e treinador; do aluno é ignorado.'),
          ...pageParams,
        ],
        responses: {
          200: { description: 'ok', content: json(ref('ExercisesPage')) },
          400: errorResponse('VALIDATION_FAILED (formato errado: kind desconhecido, cursor ilegível, limit fora de 1 a 100)'),
          ...authed,
          422: errorResponse('VALIDATION_FAILED (código de pattern ou de equipment que não existe)'),
          ...common,
        },
      },
      post: {
        operationId: 'createExercise',
        summary: 'Criar exercício da equipe',
        security: bearer,
        'x-roles': ['admin', 'coach'],
        requestBody: { required: true, content: json(ref('CreateExerciseRequest')) },
        responses: {
          201: { description: 'exercício criado', content: json(ref('ExerciseDetail')) },
          400: errorResponse('VALIDATION_FAILED (formato errado: nome vazio ou longo, stressRegions vazia, repetida ou fora da lista)'),
          ...authed,
          ...forbidden,
          409: errorResponse('EXERCISE_NAME_TAKEN (já existe exercício visível com o mesmo nome)'),
          422: errorResponse('VIDEO_QUERY_INVALID (consulta de vídeo fora da regra) ou VALIDATION_FAILED (padrão ou equipamento que não existe)'),
          ...common,
        },
      },
    },
    '/v1/catalog/exercises/{id}': {
      get: {
        operationId: 'getExercise',
        summary: 'Exercício com os substitutos por equipamento ausente',
        security: bearer,
        parameters: [pathExerciseId],
        responses: {
          200: { description: 'ok', content: json(ref('ExerciseDetail')) },
          ...invalid,
          ...authed,
          404: errorResponse('NOT_FOUND (exercício inexistente, de outra equipe ou arquivado visto por aluno; corpo igual em todos os casos)'),
          ...common,
        },
      },
      patch: {
        operationId: 'updateExercise',
        summary: 'Editar exercício da equipe (qualquer subconjunto dos campos da criação)',
        security: bearer,
        'x-roles': ['admin', 'coach'],
        parameters: [pathExerciseId],
        requestBody: { required: true, content: json(ref('UpdateExerciseRequest')) },
        responses: {
          200: { description: 'exercício atualizado', content: json(ref('ExerciseDetail')) },
          ...invalid,
          ...authed,
          403: errorResponse('EXERCISE_READONLY (exercício da plataforma) ou FORBIDDEN (o papel do usuário não pode usar esta rota)'),
          ...notFound('exercício'),
          409: errorResponse('EXERCISE_NAME_TAKEN (já existe exercício visível com o mesmo nome)'),
          422: errorResponse('VIDEO_QUERY_INVALID (consulta de vídeo fora da regra) ou VALIDATION_FAILED (padrão ou equipamento que não existe)'),
          ...common,
        },
      },
      delete: {
        operationId: 'archiveExercise',
        summary: 'Arquivar exercício da equipe (repetir também responde 204)',
        security: bearer,
        'x-roles': ['admin', 'coach'],
        parameters: [pathExerciseId],
        responses: {
          ...noContent,
          ...invalid,
          ...authed,
          403: errorResponse('EXERCISE_READONLY (exercício da plataforma) ou FORBIDDEN (o papel do usuário não pode usar esta rota)'),
          ...notFound('exercício'),
          ...common,
        },
      },
    },
    '/v1/catalog/exercises/{id}/substitutes': {
      put: {
        operationId: 'setExerciseSubstitutes',
        summary: 'Trocar a lista inteira de substitutos por equipamento ausente (lista vazia apaga todos)',
        security: bearer,
        'x-roles': ['admin', 'coach'],
        parameters: [pathExerciseId],
        requestBody: { required: true, content: json(ref('SetSubstitutesRequest')) },
        responses: {
          200: { description: 'lista gravada', content: json(ref('SubstitutesResponse')) },
          ...invalid,
          ...authed,
          403: errorResponse('EXERCISE_READONLY (exercício da plataforma) ou FORBIDDEN (o papel do usuário não pode usar esta rota)'),
          ...notFound('exercício'),
          422: withDetails(errorResponse('SUBSTITUTE_INVALID (um item não serve; nada é gravado)'), obj(['index', 'reason'], { index: { type: 'integer' }, reason: { type: 'string', enum: ['not_required', 'duplicate', 'self', 'not_found', 'requires_missing', 'archived'] } })),
          ...common,
        },
      },
    },
    // ---- HIST-ET-012: uso de IA da equipe e consulta de pedido (rotas 24 e 61) ----
    '/v1/team/ai-usage': {
      get: {
        operationId: 'getTeamAiUsage',
        summary: 'Uso e limite de IA da equipe no mês (valores em milionésimos de dólar)',
        security: bearer,
        ...admin,
        parameters: [queryParam('month', { type: 'string', pattern: '^[0-9]{4}-(0[1-9]|1[0-2])$' }, 'Mês AAAA-MM no fuso da equipe. Ausente: mês corrente.')],
        responses: {
          200: { description: 'ok', content: json(ref('AiUsageResponse')) },
          400: errorResponse('VALIDATION_FAILED (month fora do formato ano-mês)'),
          ...authed,
          ...forbidden,
          ...common,
        },
      },
    },
    '/v1/ai-requests/{requestId}': {
      get: {
        operationId: 'getAiRequest',
        summary: 'Estado de um pedido de IA feito pelo próprio treinador',
        security: bearer,
        'x-roles': ['coach'],
        parameters: [pathParam('requestId')],
        responses: {
          200: { description: 'ok', content: json(ref('AiRequestStatus')) },
          400: errorResponse('VALIDATION_FAILED (requestId não é uuid)'),
          ...authed,
          ...forbidden,
          ...notFound('pedido'),
          ...common,
        },
      },
    },
    // ---- HIST-ET-013, 014 e 015: semana de treino (rotas 47 a 58 e 62) ----
    // Regra de saúde destas rotas (L-2, L-57): o servidor lê a lesão por dentro, só pelo AccessGate e só com a autorização health vigente.
    // Nenhuma resposta contém lesão, região, contagem de lesão nem pista dela. Sem health vigente o servidor desconhece lesão, e as regras
    // que dependem dela (R03, R04 com reason intent, INJURY_ONLY_READAPT, INJURY_NEEDS_MANUAL_PLAN) nunca aparecem. Por isso nenhuma rota leva x-health.
    '/v1/athletes/{athleteId}/weeks/intent-options': {
      get: {
        operationId: 'getWeekIntentOptions',
        summary: 'Intenções que o treinador pode escolher para a nova semana, a recomendada e o que a tela precisa para montar o formulário',
        description:
          'Não usa IA e não grava nada. Fase, intenção permitida e recomendação vêm só do motor (src/method). `startDate` ausente vale hoje no fuso da equipe. ' +
          'As sete intenções vêm sempre, na ordem do motor, cada uma com allowed e o motivo. O motivo de uma intenção recusada por lesão só aparece quando há autorização health vigente do aluno; sem ela o servidor não conhece lesão e a recusa não existe.',
        security: bearer,
        ...coachOnly,
        parameters: [
          desc(pathParam('athleteId'), 'Aluno da equipe com vínculo ativo com o treinador.'),
          queryParam('startDate', date, 'Dia 1 da semana (L-60), ano-mês-dia. Ausente: hoje no fuso da equipe.'),
        ],
        responses: {
          200: { description: 'ok', content: json(ref('IntentOptionsResponse')) },
          400: errorResponse('VALIDATION_FAILED (athleteId que não é uuid ou startDate mal escrita)'),
          ...authed,
          ...forbidden,
          ...weekNotFound('aluno'),
          ...common,
        },
      },
    },
    '/v1/athletes/{athleteId}/weeks': {
      post: {
        operationId: 'createWeek',
        summary: 'Criar a semana e a versão 1 em rascunho (vazia, copiada da semana anterior ou proposta pela IA)',
        description:
          'Responde 202. Com startedFrom ai, o trabalho de IA entra na fila na mesma transação e a tela consulta a rota 61 com aiRequestId (a cada 2 segundos, enquanto queued ou running); o campo generation da rota 50 traz o mesmo estado. ' +
          'Com startedFrom previous ou empty, aiRequestId vem nulo e a versão já está pronta para editar. ' +
          'Ordem das recusas: aluno e vínculo (404), perfil incompleto, sobreposição de datas, confirmação de restrições, intenção proibida, pré-condição de dado do pico, plano manual obrigatório, ponto de partida, limite de IA. ' +
          'Nenhuma recusa cita lesão: RESTRICTION_CONFIRM_REQUIRED só depende da autorização health (sem ela o treinador marca a caixa); INJURY_NEEDS_MANUAL_PLAN e a razão INJURY_ONLY_READAPT só ocorrem com health vigente.',
        security: bearer,
        ...coachOnly,
        parameters: [desc(pathParam('athleteId'), 'Aluno da equipe com vínculo ativo com o treinador.'), idempotencyKey],
        requestBody: { required: true, content: json(ref('CreateWeekRequest')) },
        responses: {
          202: { description: 'semana e versão criadas; a IA, se pedida, ainda está na fila', content: json(ref('CreateWeekResponse')) },
          400: errorResponse('VALIDATION_FAILED (formato errado: athleteId, data, intenção ou ponto de partida fora da lista, campo a mais)'),
          ...authed,
          402: errorResponse('AI_BUDGET_EXCEEDED (limite mensal de IA da equipe atingido; nada é criado)'),
          ...forbidden,
          ...weekNotFound('aluno'),
          409: withDetails(
            errorResponse('WEEK_OVERLAP (já existe semana do aluno a menos de 7 dias da data, ou na mesma data), INJURY_NEEDS_MANUAL_PLAN (a proposta por IA não é possível; monte à mão em readaptação), RESTRICTION_CONFIRM_REQUIRED (aluno sem a autorização health vigente e sem restrictionConfirmed true; details vazio) ou IDEMPOTENCY_IN_PROGRESS (a mesma chave ainda está em execução)'),
            obj(['weekId', 'startDate'], {
              weekId: desc(uuid, 'Só em WEEK_OVERLAP: a semana que colide.'),
              startDate: desc(date, 'Só em WEEK_OVERLAP: dia 1 da semana que colide.'),
            }),
          ),
          422: withDetails(
            errorResponse('PROFILE_INCOMPLETE (ficha do aluno sem campos obrigatórios), WEEK_RULE_VIOLATION (intenção que o motor proíbe depois da fase anterior, ou pico sem marca de 1RM), VALIDATION_FAILED (startedFrom previous sem semana anterior publicada, ou cabeçalho Idempotency-Key fora do formato uuid) ou IDEMPOTENCY_KEY_REUSED (a chave já foi usada com outro corpo)'),
            detailsOneOf({
              PROFILE_INCOMPLETE: obj(['missing'], { missing: { type: 'array', items: { type: 'string', enum: profileFields }, description: 'Campos da ficha que faltam, na ordem da ficha.' } }),
              WEEK_RULE_VIOLATION: obj(['intent', 'reason'], {
                intent: enumOf(intentCodes, 'Intenção recusada.'),
                reason: enumOf(intentDisabledCodes, 'Motivo. INJURY_ONLY_READAPT só ocorre com autorização health vigente do aluno.'),
              }),
              VALIDATION_FAILED: obj(['field'], { field: desc({ type: 'string', enum: ['startedFrom'] }, 'Campo recusado.') }),
            }),
          ),
          ...common,
          429: errorResponse('AI_USER_LIMIT (o treinador pediu propostas demais; tente mais tarde) ou RATE_LIMITED', true),
        },
      },
      get: {
        operationId: 'listAthleteWeeks',
        summary: 'Semanas do aluno, da mais recente para a mais antiga, uma linha por semana',
        description:
          'Por semana vem a versão publicada ou, sem ela, a aberta. Para o treinador, openVersionId e openState mostram a versão em edição (inclusive quando a semana já tem uma publicada). ' +
          'Para o aluno entram só semanas com versão publicada e as versões abertas não aparecem: hasOpenDraft é sempre false e openVersionId e openState são sempre nulos. O aluno pode usar "me" no lugar do id.',
        security: bearer,
        ...coachOrAthlete,
        parameters: [
          athleteRefParam,
          queryParam('from', date, 'Primeiro dia 1 de semana a listar (inclusive), ano-mês-dia.'),
          queryParam('to', date, 'Último dia 1 de semana a listar (inclusive), ano-mês-dia.'),
          ...pageParams,
        ],
        responses: {
          200: { description: 'ok, por startDate decrescente e weekId', content: json(ref('WeekListPage')) },
          400: errorResponse('VALIDATION_FAILED (formato errado: data mal escrita, cursor ilegível, limit fora de 1 a 100)'),
          ...authed,
          ...forbidden,
          ...weekNotFound('aluno'),
          422: errorResponse('VALIDATION_FAILED (from depois de to)'),
          ...common,
        },
      },
    },
    '/v1/athletes/me/weeks/current': {
      get: {
        operationId: 'getMyCurrentWeek',
        summary: 'Semana publicada de hoje e a próxima, para o aluno (somente leitura)',
        description:
          'O aluno é o do token; não há parâmetro de aluno. current é a versão publicada de maior startDate com startDate de hoje ou antes (hoje no fuso da equipe); next é a publicada com startDate depois de hoje mais próxima. ' +
          'O aluno vê a semana assim que publishedAt existe, mesmo com deliveredAt nulo. A resposta nunca traz rascunho, in_review ou archived, violações, pendências, origem da IA, marca de mudança, notas de revisão nem identificador de rascunho. ' +
          'today e todayDayIndex vêm do servidor no fuso da equipe: o aplicativo destaca o dia por eles, não pelo relógio do aparelho. republished é true quando current tem versionNo maior que 1 e foi publicada há menos de 7 dias.',
        security: bearer,
        'x-roles': ['athlete'],
        responses: {
          200: { description: 'ok; aluno sem semana recebe current e next nulos, republished false', content: json(ref('AthleteCurrentWeekResponse')) },
          ...authed,
          ...forbidden,
          ...common,
        },
      },
    },
    '/v1/week-versions/{versionId}': {
      get: {
        operationId: 'getWeekVersion',
        summary: 'Árvore completa de uma versão da semana (treinador: tudo; aluno: só a publicada, sem dado de revisão)',
        description:
          'A resposta depende do papel e o campo view diz qual formato veio. Treinador com vínculo ativo recebe WeekVersionDto (view coach), em qualquer estado. ' +
          'O aluno dono recebe AthleteWeekDto (view athlete) e só de versão published; rascunho, in_review e archived dão 404. ' +
          'Esta rota não valida e não grava acesso a saúde: violações vêm só das rotas 51, 52, 54 e 56 (L-61).',
        security: bearer,
        ...coachOrAthlete,
        parameters: [versionIdParam],
        responses: {
          200: {
            description: 'ok; view coach ou view athlete conforme o papel',
            content: json({ oneOf: [ref('WeekVersionDto'), ref('AthleteWeekDto')], discriminator: { propertyName: 'view', mapping: { coach: '#/components/schemas/WeekVersionDto', athlete: '#/components/schemas/AthleteWeekDto' } } }),
          },
          400: errorResponse('VALIDATION_FAILED (versionId que não é uuid)'),
          ...authed,
          ...forbidden,
          ...weekNotFound('versão'),
          ...common,
        },
      },
      delete: {
        operationId: 'deleteWeekVersion',
        summary: 'Apagar um rascunho (a árvore some junto; se era a única versão, a semana também)',
        description:
          'Só versão draft. Vale também durante a geração por IA: o trabalho, ao terminar, não encontra a versão, descarta o resultado e acerta o pedido sem gravar árvore. ' +
          'É o caminho do botão "Montar à mão" depois de a geração demorar: apagar e criar de novo com startedFrom empty.',
        security: bearer,
        ...coachOnly,
        parameters: [versionIdParam],
        responses: {
          ...noContent,
          400: errorResponse('VALIDATION_FAILED (versionId que não é uuid)'),
          ...authed,
          ...forbidden,
          ...weekNotFound('versão'),
          409: withDetails(errorResponse('WEEK_NOT_EDITABLE (a versão não é draft)'), notEditableDetails),
          ...common,
        },
      },
    },
    '/v1/week-versions/{versionId}/content': {
      put: {
        operationId: 'putWeekContent',
        summary: 'Gravar a árvore inteira da semana (troca tudo) com controle de revisão',
        description:
          `${generatingNote} ` +
          'Ordem das checagens: versão e vínculo (404), estado (WEEK_NOT_EDITABLE), geração em curso (WEEK_GENERATING), cabeçalho If-Match (PRECONDITION_REQUIRED, depois REVISION_CONFLICT), exercícios (422). ' +
          'A gravação NÃO falha por violação do motor: o rascunho é gravado e as violações voltam em validation. ' +
          'Os ids dos blocos e dos itens mudam a cada gravação: use a árvore devolvida em version, não a anterior. ' +
          'Item enviado com id de item existente e changeKeep true mantém a marca de mudança dele; uma marca pending nunca some por omissão (changeKeep false ou item sem id), só por decisão na rota 54 ou por edição do valor, que a torna confirmed. ' +
          'Uma versão in_review volta para draft ao ser gravada. O cliente não cria nem altera marcas de mudança. ' +
          'validation segue a regra de saúde do módulo: lesão só entra com autorização health vigente e nunca é citada.',
        security: bearer,
        ...coachOnly,
        parameters: [
          versionIdParam,
          ifMatchParam(true, 'Revisão que a tela leu (campo revision), em número inteiro, sem aspas. Ausente: 428. Diferente da gravada: 409 REVISION_CONFLICT.'),
          idempotencyKeyOptional,
        ],
        requestBody: { required: true, content: json(ref('ContentBody')) },
        responses: {
          200: { description: 'árvore gravada; revision é a nova revisão (sempre a anterior mais 1)', content: json(ref('ContentSavedResponse')) },
          400: errorResponse('VALIDATION_FAILED (formato errado: kg, part 3, bloco de tipo fora da lista, dayIndex repetido, mais de 100 itens, campo a mais, If-Match mal escrito, versionId que não é uuid)'),
          ...authed,
          ...forbidden,
          ...weekNotFound('versão'),
          409: withDetails(
            errorResponse('REVISION_CONFLICT (outra tela gravou antes; nada muda), WEEK_NOT_EDITABLE (a versão é published ou archived), WEEK_GENERATING (a IA ainda monta a semana) ou IDEMPOTENCY_IN_PROGRESS (a mesma chave ainda está em execução)'),
            detailsOneOf({ REVISION_CONFLICT: revisionConflictDetails, WEEK_NOT_EDITABLE: notEditableDetails }),
          ),
          422: withDetails(
            errorResponse('VALIDATION_FAILED (exercício que a equipe não vê ou arquivado, id de item de outra versão, parâmetro de formato fora da faixa, ou cabeçalho Idempotency-Key fora do formato uuid) ou IDEMPOTENCY_KEY_REUSED (a chave já foi usada com outro corpo)'),
            contentInvalidDetails,
          ),
          428: errorResponse('PRECONDITION_REQUIRED (cabeçalho If-Match ausente)'),
          ...common,
        },
      },
    },
    '/v1/week-versions/{versionId}/validate': {
      post: {
        operationId: 'validateWeekVersion',
        summary: 'Rodar as regras do motor sem gravar nada',
        description:
          'Sem corpo (ou com days ausente), valida a árvore gravada. Com days, valida a árvore enviada como se estivesse gravada, sem escrever: revision e updatedAt não mudam. ' +
          'Mesma função e mesmo contexto da gravação. A tela chama esta rota só ao salvar e ao abrir a aprovação, nunca a cada tecla (L-61). ' +
          'Com autorização health vigente a leitura grava uma linha access.health_read por chamada, feita pelo AccessGate; a resposta nunca cita lesão.',
        security: bearer,
        ...coachOnly,
        parameters: [versionIdParam],
        requestBody: { required: false, content: json(ref('ValidateWeekRequest')) },
        responses: {
          200: { description: 'ok; nada foi gravado', content: json(ref('ValidationDto')) },
          400: errorResponse('VALIDATION_FAILED (formato errado, como na rota 51)'),
          ...authed,
          ...forbidden,
          ...weekNotFound('versão'),
          422: withDetails(errorResponse('VALIDATION_FAILED (exercício que a equipe não vê ou arquivado, id de item de outra versão ou parâmetro de formato fora da faixa)'), contentInvalidDetails),
          ...common,
        },
      },
    },
    '/v1/week-versions/{versionId}/diff': {
      get: {
        operationId: 'getWeekDiff',
        summary: 'Diferença item a item contra a semana base e o resumo de mudanças',
        description:
          'Versão 1: a base é a versão publicada mais recente do aluno com startDate anterior (a semana anterior). Versão 2 ou maior: a base é a versão de maior número abaixo desta, da mesma semana, que já foi publicada ou arquivada (o que o aluno viu antes). ' +
          'Sem base, todos os itens são added e baseKind é none. summaryText é o texto do sistema que a aprovação grava em changeSummary (a IA não o escreve).',
        security: bearer,
        ...coachOnly,
        parameters: [versionIdParam],
        responses: {
          200: { description: 'ok; counts sempre com as sete chaves', content: json(ref('DiffResponse')) },
          400: errorResponse('VALIDATION_FAILED (versionId que não é uuid)'),
          ...authed,
          ...forbidden,
          ...weekNotFound('versão'),
          ...common,
        },
      },
    },
    '/v1/week-versions/{versionId}/change-decisions': {
      put: {
        operationId: 'putWeekChangeDecisions',
        summary: 'Confirmar ou reverter mudanças de carga que a IA propôs (tudo ou nada)',
        description:
          `${generatingNote} ` +
          'Aplica a lista inteira ou nada. Item que não é pending, ou repetido na lista, dá CHANGE_NOT_PENDING e nenhuma decisão é gravada. Item que não é desta versão dá 404. ' +
          'confirm marca confirmed. revert devolve o valor de from e marca reverted. revision sobe 1 por chamada. pending devolve o que ainda falta decidir. ' +
          'If-Match é opcional aqui: se vier e for diferente da revisão gravada, REVISION_CONFLICT.',
        security: bearer,
        ...coachOnly,
        parameters: [versionIdParam, ifMatchParam(false, 'Opcional. Revisão que a tela leu, em número inteiro, sem aspas.'), idempotencyKeyOptional],
        requestBody: { required: true, content: json(ref('ChangeDecisionsRequest')) },
        responses: {
          200: { description: 'decisões gravadas', content: json(ref('ChangeDecisionsResponse')) },
          400: errorResponse('VALIDATION_FAILED (formato errado: lista vazia ou com mais de 100, decision fora da lista, campo a mais, If-Match mal escrito, versionId que não é uuid)'),
          ...authed,
          ...forbidden,
          ...weekNotFound('versão ou item'),
          409: withDetails(
            errorResponse('CHANGE_NOT_PENDING (algum item já foi decidido ou está repetido; nada é aplicado), WEEK_NOT_EDITABLE (a versão é published ou archived), REVISION_CONFLICT (If-Match diferente da revisão gravada), WEEK_GENERATING (a IA ainda monta a semana) ou IDEMPOTENCY_IN_PROGRESS (a mesma chave ainda está em execução)'),
            detailsOneOf({
              CHANGE_NOT_PENDING: obj(['itemIds'], { itemIds: { type: 'array', items: uuid, description: 'Itens da lista que não estavam pending, ou que se repetiram.' } }),
              WEEK_NOT_EDITABLE: notEditableDetails,
              REVISION_CONFLICT: revisionConflictDetails,
            }),
          ),
          422: errorResponse('VALIDATION_FAILED (cabeçalho Idempotency-Key fora do formato uuid) ou IDEMPOTENCY_KEY_REUSED (a chave já foi usada com outro corpo)'),
          ...common,
        },
      },
    },
    '/v1/week-versions/{versionId}/submit': {
      post: {
        operationId: 'submitWeekVersion',
        summary: 'Mandar o rascunho para revisão (draft passa a in_review; revision não muda)',
        description: `${generatingNote} Não valida regras: quem bloqueia é a aprovação (rota 56).`,
        security: bearer,
        ...coachOnly,
        parameters: [versionIdParam],
        requestBody: { required: false, content: json(ref('EmptyBody')) },
        responses: {
          200: { description: 'versão em revisão', content: json(ref('WeekVersionDto')) },
          400: errorResponse('VALIDATION_FAILED (versionId que não é uuid ou corpo com campo)'),
          ...authed,
          ...forbidden,
          ...weekNotFound('versão'),
          409: withDetails(errorResponse('WEEK_NOT_EDITABLE (a versão não é draft) ou WEEK_GENERATING (a IA ainda monta a semana)'), notEditableDetails),
          ...common,
        },
      },
    },
    '/v1/week-versions/{versionId}/approve': {
      post: {
        operationId: 'approveWeekVersion',
        summary: 'Aprovar e publicar a versão (revalida tudo no servidor, arquiva a anterior)',
        description:
          `${generatingNote} ` +
          'Só o treinador com vínculo aprova; nunca o sistema nem o aluno. Uma transação: revalida com as regras do motor, grava o resumo de mudanças, arquiva a versão publicada anterior da semana, publica esta e pede o PDF. ' +
          'Ordem das recusas: 404, WEEK_NOT_EDITABLE, WEEK_GENERATING, RESTRICTION_CONFIRM_REQUIRED, WEEK_RULE_VIOLATION (erro que não é R12), WEEK_PENDING_CHANGES (só R12), WARNING_NOT_CONFIRMED. Em toda recusa nada muda no banco. ' +
          'RESTRICTION_CONFIRM_REQUIRED vale quando o aluno não tem autorização health vigente e a versão ainda não tem restrictionConfirmedAt e o corpo não traz restrictionConfirmed true (o campo restrictionConfirmRequired da rota 52 diz de antemão). ' +
          'Violações ligadas a lesão (R03, R04 com reason intent) só aparecem em details com autorização health vigente. warningsAck guarda só os avisos que apareceram e foram confirmados. O aluno passa a ver a semana na hora; deliveredAt só é preenchido depois do PDF pronto.',
        security: bearer,
        ...coachOnly,
        parameters: [versionIdParam, idempotencyKey],
        requestBody: { required: true, content: json(ref('ApproveRequest')) },
        responses: {
          200: { description: 'versão publicada', content: json(ref('ApproveResponse')) },
          400: errorResponse('VALIDATION_FAILED (formato errado: aviso fora de W01 a W05, aviso repetido, campo a mais, versionId que não é uuid)'),
          ...authed,
          ...forbidden,
          ...weekNotFound('versão'),
          409: withDetails(
            errorResponse('WEEK_NOT_EDITABLE (a versão não é draft nem in_review), WEEK_GENERATING (a IA ainda monta a semana), RESTRICTION_CONFIRM_REQUIRED (details vazio) ou IDEMPOTENCY_IN_PROGRESS (a mesma chave ainda está em execução)'),
            notEditableDetails,
          ),
          422: withDetails(
            errorResponse('WEEK_RULE_VIOLATION (há erro do motor que não é mudança pendente), WEEK_PENDING_CHANGES (há mudança da IA sem decisão), WARNING_NOT_CONFIRMED (há aviso fora de confirmedWarnings), VALIDATION_FAILED (cabeçalho Idempotency-Key fora do formato uuid) ou IDEMPOTENCY_KEY_REUSED (a chave já foi usada com outro corpo)'),
            detailsOneOf({
              WEEK_RULE_VIOLATION: obj(['violations'], { violations: { type: 'array', items: ref('ViolationDto'), description: 'Todos os erros do motor, exceto R12.' } }),
              WEEK_PENDING_CHANGES: obj(['itemIds'], { itemIds: { type: 'array', items: uuid, description: 'Itens com mudança ainda pending.' } }),
              WARNING_NOT_CONFIRMED: obj(['codes'], { codes: { type: 'array', items: { type: 'string', enum: warningIds }, description: 'Avisos que apareceram e faltam em confirmedWarnings.' } }),
            }),
          ),
          ...common,
        },
      },
    },
    '/v1/week-versions/{versionId}/new-version': {
      post: {
        operationId: 'createWeekNewVersion',
        summary: 'Criar um novo rascunho a partir da versão publicada',
        description:
          'Só de versão published e só se a semana não tem versão aberta. O rascunho nasce com source copy, a mesma intenção e fase, revision 1, a árvore copiada sem marcas de mudança e sem confirmação de restrições (cada versão sem health vigente pede a caixa de novo na aprovação). ' +
          'Quando a nova versão for aprovada, a publicada atual vira archived e o resumo de mudanças compara com ela.',
        security: bearer,
        ...coachOnly,
        parameters: [versionIdParam, idempotencyKey],
        requestBody: { required: false, content: json(ref('EmptyBody')) },
        responses: {
          201: { description: 'rascunho criado', content: json(ref('NewVersionResponse')) },
          400: errorResponse('VALIDATION_FAILED (versionId que não é uuid ou corpo com campo)'),
          ...authed,
          ...forbidden,
          ...weekNotFound('versão'),
          409: withDetails(
            errorResponse('WEEK_OPEN_VERSION_EXISTS (a semana já tem rascunho ou versão em revisão; details traz qual), WEEK_NOT_PUBLISHED (a versão não é published) ou IDEMPOTENCY_IN_PROGRESS (a mesma chave ainda está em execução)'),
            detailsOneOf({
              WEEK_OPEN_VERSION_EXISTS: obj(['versionId', 'state'], { versionId: desc(uuid, 'Versão aberta que já existe.'), state: enumOf(openStates, 'Estado dela.') }),
              WEEK_NOT_PUBLISHED: obj(['state'], { state: enumOf(versionStates, 'Estado atual da versão.') }),
            }),
          ),
          422: idempotent422(''),
          ...common,
        },
      },
    },
    // ---- HIST-ET-017: PDF da semana (rotas 59 e 60). Nenhuma das duas toca dado de saúde: @NoHealth(). ----
    '/v1/week-versions/{versionId}/pdf': {
      post: {
        operationId: 'requestWeekPdf',
        summary: 'Pedir o PDF de uma semana publicada',
        description:
          'Só de versão published. Cria o artefato em pending e enfileira o trabalho pdf.render na mesma transação; responde 202. A tela consulta a rota 60 com meta=1 a cada 3 segundos enquanto o estado for pending ou rendering. ' +
          'Se o último artefato da versão já está em pending ou rendering, a rota devolve esse mesmo artefato e não cria outro (status diz qual dos dois). Nos outros casos (ready, qa_failed, failed ou sem artefato) cria um artefato novo, e o último por created_at passa a valer. ' +
          'A semana continua publicada e visível ao aluno em qualquer resultado do PDF. O PDF nunca leva lesão, medida, refeição, foto nem autorização. A mesma Idempotency-Key não cria outro artefato.',
        security: bearer,
        ...coachOnly,
        parameters: [versionIdParam, idempotencyKey],
        requestBody: { required: false, content: json(ref('EmptyBody')) },
        responses: {
          202: { description: 'pedido aceito; o trabalho de geração está na fila ou já estava', content: json(ref('RequestPdfResponse')) },
          400: errorResponse('VALIDATION_FAILED (versionId que não é uuid ou corpo com campo)'),
          ...authed,
          ...forbidden,
          ...weekNotFound('versão'),
          409: withDetails(
            errorResponse('WEEK_NOT_PUBLISHED (a versão não é published; details traz o estado) ou IDEMPOTENCY_IN_PROGRESS (a mesma chave ainda está em execução)'),
            detailsOneOf({ WEEK_NOT_PUBLISHED: obj(['state'], { state: enumOf(['draft', 'in_review', 'archived'], 'Estado atual da versão.') }) }),
          ),
          422: idempotent422(''),
          ...common,
        },
      },
      get: {
        operationId: 'getWeekPdf',
        summary: 'Baixar o PDF da semana, ou consultar o estado dele com meta=1',
        description:
          'Vale o último artefato da versão (por created_at). Sem meta: devolve o arquivo (application/pdf) só com o artefato em ready. O arquivo vai com Content-Disposition attachment e o nome do artefato (por exemplo Aluno_Exemplo_Sem_3.pdf), Cache-Control private, no-store e ETag igual ao SHA-256 dos bytes, entre aspas. ' +
          'Sem arquivo para entregar, a rota responde 409: PDF_NOT_READY quando não há artefato, ele está em pending, rendering ou failed, ou o objeto sumiu do armazenamento (para o aluno também em qa_failed); PDF_QA_FAILED só para o treinador, com os problemas e as sugestões em details. ' +
          'Com meta=1: responde sempre 200 com o estado em JSON, também sem artefato (status none, artifactId nulo) e em failed, para a tela decidir o que mostrar sem tratar erro. ' +
          'Para o aluno, qa_failed aparece como failed, problems é sempre lista vazia e failureCode é sempre nulo. O aluno só acessa versão published do próprio caso; o treinador, versão de aluno com vínculo ativo com ele. Fora disso, 404. ' +
          'deliveredAt é da versão: só fica preenchido quando o PDF está ready e existe resumo de mudanças.',
        security: bearer,
        ...coachOrAthlete,
        parameters: [versionIdParam, queryParam('meta', { type: 'string', const: '1' }, 'Passe 1 para receber o estado em JSON em vez do arquivo. Outro valor devolve 400.')],
        responses: {
          200: {
            description: 'sem meta, o arquivo PDF; com meta=1, o estado em JSON',
            headers: {
              'Content-Disposition': { description: 'Só no arquivo. attachment; filename="<nome do artefato>".', schema: { type: 'string' } },
              'Cache-Control': { description: 'Só no arquivo. private, no-store.', schema: { type: 'string' } },
              ETag: { description: 'Só no arquivo. SHA-256 dos bytes em hexadecimal, entre aspas.', schema: { type: 'string' } },
            },
            content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } }, 'application/json': { schema: ref('PdfMeta') } },
          },
          400: errorResponse('VALIDATION_FAILED (versionId que não é uuid, ou meta com valor diferente de 1)'),
          ...authed,
          ...forbidden,
          ...weekNotFound('versão'),
          409: withDetails(
            errorResponse('PDF_NOT_READY (sem arquivo para entregar agora; tente de novo depois de consultar meta=1) ou PDF_QA_FAILED (o PDF não passou na checagem de qualidade; só o treinador recebe este código)'),
            detailsOneOf({ PDF_QA_FAILED: obj(['problems'], { problems: { type: 'array', maxItems: 50, items: ref('PdfProblem') } }) }),
          ),
          ...common,
        },
      },
    },
    // ---- HIST-ET-018: pacote sem internet, sincronização, sessões e alertas de dor (rotas 63 a 68) ----
    '/v1/athletes/me/offline-pack': {
      get: {
        operationId: 'getOfflinePack',
        summary: 'Pacote com tudo o que o aluno precisa para treinar sem internet',
        description:
          'O aluno é o do token. O pacote leva a equipe, o aluno, o perfil, o estado das seis autorizações, a semana atual e a próxima (árvore completa), os exercícios dessas semanas e as 5 últimas sessões. ' +
          'Não leva lesão, medida, refeição, foto, nota de sessão nem nota de dor: das autorizações vai só o estado. Módulos de WOD, refeição e medida acrescentam seções próprias com chave própria (por exemplo wods). ' +
          'O ETag é o SHA-256 do JSON canônico (chaves em ordem) do pacote sem generatedAt, entre aspas, e muda quando qualquer parte do pacote muda, inclusive um estado de autorização. Com If-None-Match igual, a rota responde 304 sem corpo. ' +
          'O aparelho troca o pacote inteiro a cada 200; nunca mescla. Só consents.health igual a granted autoriza o aparelho a gravar um alerta de dor; stale vale como não concedida. ' +
          'generatedAt é a hora do servidor: o aparelho pode compará-la com o relógio dele para saber se está atrasado ou adiantado.',
        security: bearer,
        'x-roles': ['athlete'],
        parameters: [headerParam('If-None-Match', 'ETag do último pacote guardado, com as aspas.')],
        responses: {
          200: {
            description: 'pacote completo',
            headers: { ETag: { description: 'SHA-256 do pacote sem generatedAt, entre aspas.', schema: { type: 'string' } }, 'Cache-Control': { description: 'private, no-cache.', schema: { type: 'string' } } },
            content: json(ref('OfflinePack')),
          },
          304: { description: 'o pacote não mudou; sem corpo' },
          ...authed,
          ...forbidden,
          ...common,
        },
      },
    },
    '/v1/sync/batch': {
      post: {
        operationId: 'postSyncBatch',
        summary: 'Enviar em lote os registros que o aparelho guardou (sessão, série, alerta de dor e outros)',
        description:
          'O aluno é o do token: o corpo nunca leva athlete_id nem tenant_id. As operações são aplicadas em ordem crescente de seq, cada uma na própria transação. Reenviar o mesmo lote é seguro: cada operação é idempotente pelo id e pela rev, e a rota não usa Idempotency-Key. ' +
          'Resposta 200 sempre que o lote foi lido: traz um item por operação, na ordem de seq, com result e action. Uma operação recusada não grava nada e não derruba as outras. Compare os itens por seq, entity e id; nunca por posição. ' +
          'result: applied = o servidor gravou; duplicate = o servidor já tinha essa rev; stale = o servidor tem rev mais nova; rejected = o servidor não gravou (o campo code diz o motivo). ' +
          'action diz o que o aparelho faz com o item: remove (applied, duplicate e stale), retry (PARENT_MISSING: o registro pai pode estar numa operação anterior), retry_after_update (ENTITY_UNSUPPORTED: o servidor ainda não conhece a entidade; o aparelho guarda e nunca descarta), ' +
          'retry_after_consent (CONSENT_REQUIRED: falta a autorização do aluno; nada foi gravado; o item fica retido até o pacote mostrar a autorização em vigor), retry_with_new_id (ID_CONFLICT: o id é de outro registro; troque o id e envie de novo) e give_up (VALIDATION, PERMISSION e DUPLICATE_RESULT: recusa definitiva). ' +
          'Alerta de dor (entity pain_alert): sem a autorização health em vigor, na versão vigente do texto, o servidor não grava o alerta nem a nota em lugar nenhum e devolve rejected com code CONSENT_REQUIRED; o resto do lote é aplicado. ' +
          'Sessão feita numa versão da semana que foi substituída por uma nova publicação continua valendo: o item vem applied (ou duplicate) com supersededVersion true. ' +
          'Relógio do aparelho: startedAt, finishedAt e performedAt vêm do aparelho. Hora mais de 24 horas à frente do relógio do servidor é trocada pela hora do servidor, e o item leva clamped true; 23 horas à frente fica como veio. Hora no passado fica como veio. finishedAt antes de startedAt, depois desse ajuste, é rejected com code VALIDATION. ' +
          'receivedAt, a hora em que o servidor gravou, é do servidor e é a que ordena. ' +
          'Erro 500: as operações anteriores do lote podem já ter sido gravadas. O aparelho divide o lote até achar a operação que falha; reenviar é seguro. Erro 400: o corpo está fora do formato; o aparelho também divide o lote até isolar a operação com defeito e a põe em "precisa de atenção".',
        security: bearer,
        'x-roles': ['athlete'],
        requestBody: { required: true, content: json(ref('SyncBatchRequest')) },
        responses: {
          200: { description: 'um item por operação, na ordem de seq', content: json(ref('SyncBatchResponse')) },
          400: errorResponse('VALIDATION_FAILED (corpo fora do formato: campo a mais, id que não é uuid, tipo errado ou seq negativo; nada foi aplicado)'),
          ...authed,
          ...forbidden,
          413: withDetails(
            errorResponse('BATCH_TOO_LARGE (mais de 100 operações ou corpo acima de 524288 bytes; nada foi aplicado; details traz qual limite estourou)'),
            obj(['reason', 'max'], { reason: enumOf(['ops', 'bytes'], 'ops: operações demais. bytes: corpo grande demais.'), max: desc({ type: 'integer', minimum: 1 }, 'O limite que vale.') }),
          ),
          422: errorResponse('VALIDATION_FAILED (lote sem nenhuma operação)'),
          ...common,
          429: errorResponse('RATE_LIMITED (mais de 30 lotes por minuto por usuário; retryAfterSec e o cabeçalho Retry-After dizem em quantos segundos tentar de novo; nada foi aplicado)', true),
        },
      },
    },
    '/v1/athletes/{athleteId}/sessions': {
      get: {
        operationId: 'listAthleteSessions',
        summary: 'Sessões de treino do aluno, da mais recente para a mais antiga, sem as apagadas',
        description:
          'O treinador com vínculo ativo lê as sessões do aluno; o aluno lê as próprias, também por "me". A ordem é o dia de startedAt (no fuso da equipe) e, dentro do mesmo dia, receivedAt, da mais recente para a mais antiga: ' +
          'um aparelho com o relógio errado não esconde uma sessão atrás de outra. startedAt vem do aparelho; receivedAt vem do servidor. A lista não leva a nota da sessão (use a rota 66). ' +
          'madeOnSupersededVersion é true quando a versão da semana em que o aluno treinou deixou de ser a publicada da mesma semana; sem versão publicada é false. setsDone conta as séries não apagadas com done true.',
        security: bearer,
        ...coachOrAthlete,
        parameters: [
          athleteRefParam,
          queryParam('from', date, 'Primeiro dia (inclusive), ano-mês-dia, no fuso da equipe, comparado com o dia de startedAt.'),
          queryParam('to', date, 'Último dia (inclusive), ano-mês-dia, no fuso da equipe.'),
          ...pageParams,
        ],
        responses: {
          200: { description: 'ok', content: json(ref('SessionPage')) },
          400: errorResponse('VALIDATION_FAILED (formato errado: data mal escrita, cursor ilegível, limit fora de 1 a 100)'),
          ...authed,
          ...forbidden,
          ...sessionNotFound('aluno'),
          422: errorResponse('VALIDATION_FAILED (from depois de to)'),
          ...common,
        },
      },
    },
    '/v1/sessions/{sessionId}': {
      get: {
        operationId: 'getSession',
        summary: 'Uma sessão de treino com as séries e a nota do aluno',
        description:
          'O treinador com vínculo ativo com o aluno ou o próprio aluno. Séries e sessão apagadas não aparecem (404 para a sessão). note é o texto livre do aluno (até 500 caracteres); o aplicativo avisa o aluno para não escrever informação de saúde nele. ' +
          'As séries vêm por setNo. performedAt vem do aparelho; receivedAt vem do servidor. madeOnSupersededVersion tem o mesmo sentido da rota 65.',
        security: bearer,
        ...coachOrAthlete,
        parameters: [desc(pathParam('sessionId'), 'Identificador da sessão (o id que o aparelho gerou).')],
        responses: {
          200: { description: 'ok', content: json(ref('SessionDetail')) },
          400: errorResponse('VALIDATION_FAILED (sessionId que não é uuid)'),
          ...authed,
          ...forbidden,
          ...sessionNotFound('sessão'),
          ...common,
        },
      },
    },
    '/v1/pain-alerts': {
      get: {
        operationId: 'listPainAlerts',
        summary: 'Fila de alertas de dor ainda não vistos, do mais antigo para o mais novo',
        description:
          'Só para o treinador. A lista só traz alertas de alunos com vínculo ativo com ele e com a autorização health em vigor, na versão vigente do texto. Aluno que não passa nessa checagem fica fora da lista, sem erro e sem pista: ' +
          'uma lista vazia não diz nada sobre nenhum aluno. note só vem de aluno aprovado nessa checagem. A leitura grava access.health_read uma vez por aluno por chamada. ' +
          'O alerta é um aviso de dor num exercício; esta rota não diz se o aluno tem lesão. createdAt é a hora em que o servidor gravou o alerta (o alerta não leva hora do aparelho). unseen aceita só true e vale true quando ausente.',
        security: bearer,
        ...coachOnly,
        ...health,
        parameters: [queryParam('unseen', { type: 'string', const: 'true' }, 'Só aceita true. Ausente vale true.'), ...pageParams],
        responses: {
          200: { description: 'ok', content: json(ref('PainAlertPage')) },
          400: errorResponse('VALIDATION_FAILED (unseen diferente de true, cursor ilegível ou limit fora de 1 a 100)'),
          ...authed,
          ...forbidden,
          ...common,
        },
      },
    },
    '/v1/pain-alerts/{alertId}/seen': {
      post: {
        operationId: 'markPainAlertSeen',
        summary: 'Marcar um alerta de dor como visto',
        description:
          'Só o treinador com vínculo ativo com o aluno do alerta. Grava seen_at e seen_by na primeira chamada; repetir mantém o primeiro registro e também responde 204. ' +
          'A checagem da autorização health do aluno roda em toda chamada, inclusive nas repetidas. Sem corpo.',
        security: bearer,
        ...coachOnly,
        ...health,
        parameters: [desc(pathParam('alertId'), 'Identificador do alerta de dor.')],
        responses: {
          204: { description: 'marcado como visto (ou já estava)' },
          400: errorResponse('VALIDATION_FAILED (alertId que não é uuid)'),
          ...authed,
          403: consentRequired(),
          ...painNotFound,
          ...common,
        },
      },
    },
    // ---- HIST-ET-021: turmas (69 a 73), WOD (74 a 79) e quadro (80) ----
    '/v1/cohorts': {
      get: {
        operationId: 'listCohorts',
        summary: 'Turmas da equipe, da mais nova para a mais antiga. O treinador vê em members só os alunos vinculados a ele; o administrador vê todos; memberCount é sempre o total',
        security: bearer,
        'x-roles': ['admin', 'coach'],
        parameters: [queryParam('archived', { type: 'string', enum: ['true', 'false'] }, 'Padrão false: só turmas ativas.'), ...pageParams],
        responses: { 200: { description: 'ok', content: json(ref('CohortsPage')) }, ...cohortResponses() },
      },
      post: {
        operationId: 'createCohort',
        summary: 'Criar turma com a lista de alunos (cada aluno ativo e vinculado ao treinador)',
        security: bearer,
        'x-roles': ['coach'],
        requestBody: { required: true, content: json(ref('CreateCohortRequest')) },
        responses: {
          201: { description: 'turma criada', content: json(ref('Cohort')) },
          ...cohortResponses({
            404: errorResponse('NOT_FOUND (athleteIds com aluno inexistente, inativo, de outra equipe ou não vinculado ao treinador; nada é gravado)'),
            409: errorResponse('CONFLICT (já existe turma ativa com este nome)'),
          }),
        },
      },
    },
    '/v1/cohorts/{cohortId}': {
      patch: {
        operationId: 'updateCohort',
        summary: 'Renomear turma ativa',
        security: bearer,
        'x-roles': ['coach'],
        parameters: [pathCohortId],
        requestBody: { required: true, content: json(ref('UpdateCohortRequest')) },
        responses: {
          200: { description: 'turma atualizada', content: json(ref('Cohort')) },
          ...cohortResponses({ ...notFound('turma ativa'), 409: errorResponse('CONFLICT (já existe turma ativa com este nome)') }),
        },
      },
      delete: {
        operationId: 'archiveCohort',
        summary: 'Arquivar turma (os WOD da turma continuam; repetir responde 404)',
        security: bearer,
        'x-roles': ['coach'],
        parameters: [pathCohortId],
        responses: { ...noContent, ...cohortResponses(notFound('turma ativa')) },
      },
    },
    '/v1/cohorts/{cohortId}/members': {
      put: {
        operationId: 'setCohortMembers',
        summary: 'Trocar a lista de alunos da turma. Só os alunos que o treinador enxerga entram na troca; os outros membros ficam',
        security: bearer,
        'x-roles': ['coach'],
        parameters: [pathCohortId],
        requestBody: { required: true, content: json(ref('SetCohortMembersRequest')) },
        responses: {
          200: { description: 'turma atualizada', content: json(ref('Cohort')) },
          ...cohortResponses(notFound('turma ativa, ou aluno que não é ativo e vinculado ao treinador nem já membro')),
        },
      },
    },
    '/v1/wods': {
      get: {
        operationId: 'listWods',
        summary: 'WOD da equipe, do mais novo para o mais antigo',
        security: bearer,
        'x-roles': ['coach'],
        parameters: [queryParam('state', { type: 'string', enum: wodStates }), ...pageParams],
        responses: { 200: { description: 'ok', content: json(ref('WodsPage')) }, ...cohortResponses() },
      },
      post: {
        operationId: 'createWod',
        summary: 'Criar WOD como rascunho',
        security: bearer,
        'x-roles': ['coach'],
        requestBody: { required: true, content: json(ref('WodRequest')) },
        responses: {
          201: { description: 'rascunho criado', content: json(ref('Wod')) },
          ...cohortResponses({ ...notFound('turma'), 422: wodViolation }),
        },
      },
    },
    '/v1/wods/{wodId}': {
      get: {
        operationId: 'getWod',
        summary: 'WOD com as sugestões de conversão por equipamento ausente (sem nome de aluno)',
        security: bearer,
        'x-roles': ['coach'],
        parameters: [pathWodId],
        responses: { 200: { description: 'ok', content: json(ref('WodDetail')) }, ...cohortResponses(notFound('WOD')) },
      },
      put: {
        operationId: 'updateWod',
        summary: 'Trocar a estrutura inteira de um rascunho',
        security: bearer,
        'x-roles': ['coach'],
        parameters: [pathWodId],
        requestBody: { required: true, content: json(ref('WodRequest')) },
        responses: {
          200: { description: 'rascunho atualizado', content: json(ref('Wod')) },
          ...cohortResponses({
            404: errorResponse('NOT_FOUND (WOD ou turma inexistente ou de outra equipe)'),
            409: errorResponse('WOD_NOT_EDITABLE (o WOD já foi publicado ou arquivado; duplique para editar)'),
            422: wodViolation,
          }),
        },
      },
    },
    '/v1/wods/{wodId}/publish': {
      post: {
        operationId: 'publishWod',
        summary: 'Publicar o rascunho (o WOD publicado não muda mais)',
        security: bearer,
        'x-roles': ['coach'],
        parameters: [pathWodId, idempotencyKey],
        requestBody: { required: true, content: json(ref('PublishWodRequest')) },
        responses: {
          200: { description: 'WOD publicado', content: json(ref('Wod')) },
          ...cohortResponses({
            404: errorResponse('NOT_FOUND (WOD inexistente ou de outra equipe, ou cohortId de turma inexistente ou arquivada)'),
            409: errorResponse('WOD_NOT_EDITABLE (o WOD não é rascunho) ou IDEMPOTENCY_IN_PROGRESS (a mesma chave ainda está em execução)'),
            422: withDetails(
              errorResponse('WOD_RULE_VIOLATION (o WOD não segue as regras do formato; nada é publicado) ou VALIDATION_FAILED (cabeçalho Idempotency-Key ausente ou fora do formato uuid) ou IDEMPOTENCY_KEY_REUSED (a chave já foi usada com outro corpo)'),
              obj(['rule', 'path'], { rule: { type: 'string', enum: ['R07', 'R10', 'R11', 'FORMAT'] }, path: { type: 'string' } }),
            ),
          }),
        },
      },
    },
    '/v1/wods/{wodId}/duplicate': {
      post: {
        operationId: 'duplicateWod',
        summary: 'Copiar a estrutura para um novo rascunho (título com sufixo " (cópia)")',
        security: bearer,
        'x-roles': ['coach'],
        parameters: [pathWodId],
        responses: { 201: { description: 'novo rascunho', content: json(ref('Wod')) }, ...cohortResponses(notFound('WOD')) },
      },
    },
    '/v1/wods/{wodId}/board': {
      get: {
        operationId: 'getWodBoard',
        summary: 'Quadro de resultados: Rx antes de escalado. O treinador vê todos com nome; o aluno vê o próprio e quem ativou aparecer no quadro',
        security: bearer,
        'x-roles': ['coach', 'athlete'],
        parameters: [pathWodId],
        responses: {
          200: { description: 'ok', content: json(ref('WodBoard')) },
          ...cohortResponses(notFound('WOD publicado e visível ao usuário')),
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', description: 'Token opaco "<tenantId>.<segredo>" devolvido pelo login.' },
    },
    schemas: {
      ApiError: obj(['error'], {
        error: obj(['code', 'message', 'details', 'requestId', 'retryAfterSec'], {
          code: { type: 'string' },
          message: { type: 'string' },
          details: { type: 'array', items: {} },
          requestId: { type: 'string' },
          retryAfterSec: nullable({ type: 'integer' }),
        }),
      }),
      Roles: obj(['admin', 'coach', 'athlete'], {
        admin: { type: 'boolean' },
        coach: { type: 'boolean' },
        athlete: { type: 'boolean' },
      }),
      TeamBrand: obj(['name', 'accentHex'], { name: { type: 'string' }, accentHex: nullable({ type: 'string' }) }),
      UserSummary: obj(['id', 'name', 'email', 'roles'], {
        id: uuid,
        name: { type: 'string' },
        email: { type: 'string' },
        roles: ref('Roles'),
      }),
      LoginRequest: obj(['email', 'password', 'client'], {
        email: { type: 'string', minLength: 1, maxLength: 254 },
        password: { type: 'string', minLength: 1, maxLength: 128 },
        client: { type: 'string', enum: ['web', 'mobile'] },
        deviceLabel: { type: 'string', maxLength: 80 },
        deviceId: uuid,
      }),
      LoginResponse: obj(['token', 'user', 'team'], {
        token: { type: 'string' },
        user: ref('UserSummary'),
        team: ref('TeamBrand'),
      }),
      MeResponse: obj(['user', 'roles', 'team', 'termsPending'], {
        user: ref('UserSummary'),
        roles: ref('Roles'),
        team: ref('TeamBrand'),
        termsPending: {
          type: 'array',
          items: obj(['docKind', 'version'], { docKind: { type: 'string', enum: ['terms', 'privacy'] }, version: { type: 'integer' } }),
        },
      }),
      ChangePasswordRequest: obj(['currentPassword', 'newPassword'], {
        currentPassword: { type: 'string', minLength: 1, maxLength: 128 },
        newPassword: { type: 'string', maxLength: 128 },
      }),
      SessionItem: obj(['id', 'client', 'deviceLabel', 'lastUsedAt', 'current'], {
        id: uuid,
        client: { type: 'string', enum: ['web', 'mobile'] },
        deviceLabel: nullable({ type: 'string' }),
        lastUsedAt: dateTime,
        current: { type: 'boolean' },
      }),
      TermsDocument: obj(['docKind', 'version', 'bodyPt', 'publishedAt', 'accepted', 'acceptedAt'], {
        docKind: { type: 'string', enum: ['terms', 'privacy'] },
        version: { type: 'integer' },
        bodyPt: { type: 'string' },
        publishedAt: dateTime,
        accepted: { type: 'boolean' },
        acceptedAt: nullable(dateTime),
      }),
      TermsResponse: obj(['documents'], { documents: { type: 'array', items: ref('TermsDocument') } }),
      TermsAcceptanceRequest: obj(['docKind', 'version'], {
        docKind: { type: 'string', enum: ['terms', 'privacy'] },
        version: { type: 'integer', minimum: 1 },
      }),
      PasswordResetRequest: obj(['email'], { email: { type: 'string', minLength: 1, maxLength: 254 } }),
      PasswordResetConfirm: obj(['token', 'newPassword'], {
        token: { type: 'string', minLength: 1, maxLength: 200 },
        newPassword: { type: 'string', maxLength: 128 },
      }),
      InviteInspectRequest: obj(['token'], { token: { type: 'string', minLength: 1, maxLength: 200 } }),
      InviteDocument: obj(['docKind', 'version', 'bodyPt'], {
        docKind: { type: 'string', enum: ['terms', 'privacy'] },
        version: { type: 'integer' },
        bodyPt: { type: 'string' },
      }),
      InviteInspectResponse: obj(['teamName', 'roles', 'emailMasked', 'documents'], {
        teamName: { type: 'string' },
        roles: ref('Roles'),
        emailMasked: { type: 'string' },
        documents: { type: 'array', items: ref('InviteDocument') },
      }),
      InviteAcceptRequest: obj(['token', 'name', 'password', 'acceptedDocs', 'client'], {
        token: { type: 'string', minLength: 1, maxLength: 200 },
        name: { type: 'string', minLength: 1, maxLength: 120 },
        password: { type: 'string', maxLength: 128 },
        birthDate: { type: 'string', format: 'date' },
        acceptedDocs: {
          type: 'array',
          items: obj(['docKind', 'version'], { docKind: { type: 'string', enum: ['terms', 'privacy'] }, version: { type: 'integer', minimum: 1 } }),
        },
        client: { type: 'string', enum: ['web', 'mobile'] },
        deviceLabel: { type: 'string', maxLength: 80 },
        deviceId: uuid,
      }),
      TeamResponse: obj(['id', 'name', 'accentHex', 'timezone'], {
        id: uuid,
        name: { type: 'string' },
        accentHex: nullable({ type: 'string' }),
        timezone: { type: 'string' },
      }),
      UpdateTeamRequest: obj([], {
        name: { type: 'string', minLength: 1, maxLength: 80 },
        accentHex: nullable({ type: 'string', pattern: '^#[0-9A-Fa-f]{6}$' }),
      }),
      TeamUserItem: obj(['id', 'name', 'email', 'roles', 'status', 'lastLoginAt'], {
        id: uuid,
        name: { type: 'string' },
        email: { type: 'string' },
        roles: ref('Roles'),
        status: { type: 'string', enum: ['active', 'disabled'] },
        lastLoginAt: nullable(dateTime),
      }),
      TeamUsersPage: obj(['items', 'nextCursor'], {
        items: { type: 'array', items: ref('TeamUserItem') },
        nextCursor: nullable({ type: 'string' }),
      }),
      UpdateUserRequest: obj([], {
        roles: obj([], { admin: { type: 'boolean' }, coach: { type: 'boolean' } }),
        status: { type: 'string', enum: ['active', 'disabled'] },
      }),
      CreateInviteRequest: obj(['email', 'roles'], {
        email: { type: 'string', minLength: 1, maxLength: 254 },
        roles: ref('Roles'),
        coachId: uuid,
      }),
      InviteItem: obj(['id', 'email', 'roles', 'coachId', 'state', 'createdAt', 'expiresAt', 'usedAt', 'revokedAt'], {
        id: uuid,
        email: { type: 'string' },
        roles: ref('Roles'),
        coachId: nullable(uuid),
        state: { type: 'string', enum: ['open', 'used', 'revoked', 'expired'] },
        createdAt: dateTime,
        expiresAt: dateTime,
        usedAt: nullable(dateTime),
        revokedAt: nullable(dateTime),
      }),
      TeamInvitesPage: obj(['items', 'nextCursor'], {
        items: { type: 'array', items: ref('InviteItem') },
        nextCursor: nullable({ type: 'string' }),
      }),
      ChangeCoachRequest: obj(['coachId'], { coachId: uuid }),
      AthleteLink: obj(['id', 'athleteId', 'coachId', 'startedAt', 'endedAt'], {
        id: uuid,
        athleteId: uuid,
        coachId: uuid,
        startedAt: dateTime,
        endedAt: nullable(dateTime),
      }),
      CoachRef: obj(['id', 'name'], { id: uuid, name: { type: 'string' } }),
      AthleteListItem: obj(['id', 'name', 'email', 'status', 'coach'], {
        id: uuid,
        name: { type: 'string' },
        email: { type: 'string' },
        status: { type: 'string', enum: ['active', 'disabled'] },
        coach: { anyOf: [ref('CoachRef'), { type: 'null' }] },
      }),
      AthletesPage: obj(['items', 'nextCursor'], {
        items: { type: 'array', items: ref('AthleteListItem') },
        nextCursor: nullable({ type: 'string' }),
      }),
      ConsentState: obj(['kind', 'state', 'stale'], { kind: { type: 'string', enum: consentKinds }, state: { type: 'string', enum: consentStateNames }, stale: { type: 'boolean' } }),
      AthleteSummary: obj(['id', 'name', 'email', 'status', 'coach', 'consents'], {
        id: uuid,
        name: { type: 'string' },
        email: { type: 'string' },
        status: { type: 'string', enum: ['active', 'disabled'] },
        coach: { anyOf: [ref('CoachRef'), { type: 'null' }] },
        consents: { type: 'array', items: ref('ConsentState') },
      }),
      AuditItem: obj(['id', 'occurredAt', 'action', 'actorUserId', 'actorName', 'objectType', 'objectId', 'subjectUserId', 'subjectName', 'meta'], {
        id: uuid,
        occurredAt: dateTime,
        action: { type: 'string', enum: auditActions },
        actorUserId: nullable(uuid),
        actorName: nullable({ type: 'string' }),
        objectType: nullable({ type: 'string' }),
        objectId: nullable(uuid),
        subjectUserId: nullable(uuid),
        subjectName: nullable({ type: 'string' }),
        meta: { type: 'object', additionalProperties: true },
      }),
      AuditPage: obj(['items', 'nextCursor'], {
        items: { type: 'array', items: ref('AuditItem') },
        nextCursor: nullable({ type: 'string' }),
      }),
      // ---- HIST-ET-011 ----
      AthleteProfile: obj(['athleteId', ...Object.keys(profileUpdateProps), 'showOnBoard', 'equipment', 'complete', 'missing', 'bodyweightOnly'], {
        athleteId: uuid,
        ...profileUpdateProps,
        showOnBoard: { type: 'boolean' },
        equipment: { type: 'array', items: { type: 'string' } },
        complete: { type: 'boolean' },
        missing: { type: 'array', items: { type: 'string', enum: profileFields } },
        bodyweightOnly: { type: 'boolean' },
      }),
      PutProfileRequest: obj([...Object.keys(profileUpdateProps), 'equipment'], {
        ...profileUpdateProps,
        equipment: uniqueArray(lookupCode, { maxItems: 17 }),
      }),
      AthleteMark: obj(['exerciseId', 'exerciseNamePt', 'oneRmKg', 'measuredOn', 'source'], {
        exerciseId: uuid,
        exerciseNamePt: { type: 'string' },
        oneRmKg: { type: 'number' },
        measuredOn: date,
        source: { type: 'string', enum: ['tested', 'estimated'] },
      }),
      AthleteMarksResponse: obj(['marks'], { marks: { type: 'array', items: ref('AthleteMark') } }),
      PutMarkRequest: obj(['oneRmKg', 'measuredOn', 'source'], {
        oneRmKg: { type: 'number', exclusiveMinimum: 0, maximum: 999, multipleOf: 0.01 },
        measuredOn: date,
        source: { type: 'string', enum: ['tested', 'estimated'] },
        confirmUnusual: { type: 'boolean' },
      }),
      AthleteInjury: obj(['id', 'region', 'patternCode', 'note', 'status', 'startedOn', 'closedOn', 'recordedBy'], {
        id: uuid,
        region: { type: 'string', enum: injuryRegions },
        patternCode: nullable({ type: 'string' }),
        note: nullable({ type: 'string' }),
        status: { type: 'string', enum: ['active', 'closed'] },
        startedOn: date,
        closedOn: nullable(date),
        recordedBy: uuid,
      }),
      AthleteInjuriesResponse: obj(['injuries', 'hiddenByConsent'], {
        injuries: { type: 'array', items: ref('AthleteInjury') },
        hiddenByConsent: { type: 'boolean' },
      }),
      CreateInjuryRequest: obj(['region', 'startedOn'], {
        region: { type: 'string', enum: injuryRegions },
        patternCode: nullable(lookupCode),
        note: { type: 'string', maxLength: 300 },
        startedOn: date,
      }),
      UpdateInjuryRequest: obj([], {
        status: { type: 'string', enum: ['closed'] },
        note: nullable({ type: 'string', maxLength: 300 }),
        closedOn: date,
      }),
      PreferencesRequest: obj(['showOnBoard'], { showOnBoard: { type: 'boolean' } }),
      // ---- HIST-ET-010 ----
      ConsentTextsResponse: obj(['texts'], {
        texts: {
          type: 'array',
          items: obj(['kind', 'version', 'bodyPt', 'publishedAt'], {
            kind: { type: 'string', enum: consentKinds },
            version: { type: 'integer' },
            bodyPt: { type: 'string' },
            publishedAt: dateTime,
          }),
        },
      }),
      ConsentStatus: obj(['kind', 'state', 'decidedAt', 'textVersion', 'currentTextVersion', 'stale'], {
        kind: { type: 'string', enum: consentKinds },
        state: { type: 'string', enum: consentStateNames },
        decidedAt: nullable(dateTime),
        textVersion: nullable({ type: 'integer' }),
        currentTextVersion: { type: 'integer' },
        stale: { type: 'boolean' },
      }),
      ConsentsResponse: obj(['consents'], { consents: { type: 'array', items: ref('ConsentStatus') } }),
      DecideConsentRequest: obj(['kind', 'textVersion', 'decision'], {
        kind: { type: 'string', enum: consentKinds },
        textVersion: { type: 'integer', minimum: 1 },
        decision: { type: 'string', enum: ['granted', 'declined', 'revoked'] },
        eraseData: { type: 'boolean' },
      }),
      FeaturesResponse: obj(['realPhotoAi', 'bodyFatEstimate'], { realPhotoAi: { type: 'boolean' }, bodyFatEstimate: { type: 'boolean' } }),
      // ---- HIST-ET-009 ----
      CatalogMeta: obj(['methodVersion', 'equipment', 'patterns', 'formats', 'conversions', 'intents'], {
        methodVersion: { type: 'string' },
        equipment: { type: 'array', items: ref('CatalogCodeName') },
        patterns: { type: 'array', items: ref('CatalogCodeName') },
        formats: {
          type: 'array',
          items: obj(['code', 'labelPt', 'params'], {
            code: { type: 'string' },
            labelPt: { type: 'string' },
            params: { type: 'array', items: obj(['name', 'min', 'max'], { name: { type: 'string' }, min: { type: 'integer' }, max: { type: 'integer' } }) },
          }),
        },
        conversions: obj(['lbToKg', 'runEquivalents', 'rpePct', 'duToSu'], {
          lbToKg: { type: 'array', items: obj(['lb', 'kg'], { lb: { type: 'number' }, kg: { type: 'number' } }) },
          runEquivalents: { type: 'array', items: obj(['runM', 'bikeCal', 'rowM', 'doubleUnders'], { runM: { type: 'number' }, bikeCal: tuple2, rowM: nullable({ type: 'number' }), doubleUnders: nullable({ type: 'number' }) }) },
          rpePct: { type: 'array', items: obj(['pct', 'rpe'], { pct: { type: 'number' }, rpe: tuple2 }) },
          duToSu: { type: 'number', const: 2 },
        }),
        intents: { type: 'array', items: obj(['code', 'labelPt'], { code: { type: 'string' }, labelPt: { type: 'string' } }) },
      }),
      CatalogCodeName: obj(['code', 'namePt'], { code: { type: 'string' }, namePt: { type: 'string' } }),
      Exercise: obj(exerciseRequired, exerciseProps),
      ExerciseSubstitute: obj(['missingEquipmentCode', 'substitute'], {
        missingEquipmentCode: { type: 'string' },
        substitute: obj(['id', 'slug', 'namePt'], { id: uuid, slug: { type: 'string' }, namePt: { type: 'string' } }),
      }),
      ExerciseDetail: obj([...exerciseRequired, 'substitutes'], { ...exerciseProps, substitutes: { type: 'array', items: ref('ExerciseSubstitute') } }),
      ExercisesPage: pageOf('Exercise'),
      CreateExerciseRequest: obj(['namePt', 'patternCode', 'kind', 'stressRegions', 'equipment'], {
        namePt: { type: 'string', minLength: 1, maxLength: 80 },
        patternCode: lookupCode,
        kind: { type: 'string', enum: exerciseKinds },
        stressRegions: uniqueArray({ type: 'string', enum: exerciseRegions }, { minItems: 1, maxItems: 8 }),
        videoQuery: { type: 'string', minLength: 1, maxLength: 100 },
        equipment: uniqueArray(lookupCode, { maxItems: 6 }),
        highImpact: { type: 'boolean', default: false },
        isTechnique: { type: 'boolean', default: false },
      }),
      UpdateExerciseRequest: obj([], {
        namePt: { type: 'string', minLength: 1, maxLength: 80 },
        patternCode: lookupCode,
        kind: { type: 'string', enum: exerciseKinds },
        stressRegions: uniqueArray({ type: 'string', enum: exerciseRegions }, { minItems: 1, maxItems: 8 }),
        videoQuery: { type: 'string', minLength: 1, maxLength: 100 },
        equipment: uniqueArray(lookupCode, { maxItems: 6 }),
        highImpact: { type: 'boolean' },
        isTechnique: { type: 'boolean' },
      }),
      SetSubstitutesRequest: obj(['substitutes'], {
        substitutes: { type: 'array', maxItems: 6, items: obj(['missingEquipmentCode', 'substituteId'], { missingEquipmentCode: lookupCode, substituteId: uuid }) },
      }),
      SubstitutesResponse: obj(['substitutes'], { substitutes: { type: 'array', items: ref('ExerciseSubstitute') } }),
      // ---- HIST-ET-012 ----
      AiUsageByKind: obj(['kind', 'calls', 'succeeded', 'failed', 'costMicro'], {
        kind: { type: 'string', enum: ['week', 'meal', 'bodyfat_demo'] },
        calls: { type: 'integer' },
        succeeded: { type: 'integer' },
        failed: { type: 'integer' },
        costMicro: { type: 'integer' },
      }),
      AiUsageResponse: obj(['month', 'limitMicro', 'spentMicro', 'reservedMicro', 'warn80', 'byKind'], {
        month: { type: 'string', pattern: '^[0-9]{4}-(0[1-9]|1[0-2])$' },
        limitMicro: { type: 'integer' },
        spentMicro: { type: 'integer' },
        reservedMicro: { type: 'integer' },
        warn80: { type: 'boolean' },
        byKind: { type: 'array', items: ref('AiUsageByKind') },
      }),
      AiRequestStatus: obj(['id', 'kind', 'status', 'failureCode', 'versionId', 'createdAt', 'finishedAt'], {
        id: uuid,
        kind: { type: 'string', enum: ['week', 'meal', 'bodyfat_demo'] },
        status: { type: 'string', enum: ['queued', 'running', 'succeeded', 'failed'] },
        failureCode: nullable({ type: 'string' }),
        versionId: nullable(uuid),
        createdAt: dateTime,
        finishedAt: nullable(dateTime),
      }),
      // ---- HIST-ET-013: criar, listar e ler a semana (rotas 47 a 50, 55, 58) ----
      EmptyBody: strictObj([], {}, 'Corpo vazio. Também vale não enviar corpo.'),
      IntentOption: obj(['intent', 'allowed', 'disabledReason', 'disabledCode'], {
        intent: enumOf(intentCodes, 'Código da intenção, o do motor.'),
        allowed: desc({ type: 'boolean' }, 'false: a rota 48 recusa esta intenção com WEEK_RULE_VIOLATION.'),
        disabledReason: desc(nullable({ type: 'string' }), 'Texto em português para mostrar ao treinador; nulo quando allowed é true. Nunca cita lesão sem autorização health vigente.'),
        disabledCode: desc(nullable({ type: 'string', enum: intentDisabledCodes }), 'Mesmo motivo em código; nulo quando allowed é true. NO_ONE_RM_FOR_PEAK é a exigência de marca de 1RM do pico.'),
      }),
      IntentOptionsResponse: obj(['startDate', 'today', 'recommended', 'reasons', 'options', 'previousPublished', 'profileMissing', 'restrictionConfirmRequired'], {
        startDate: desc(date, 'Data usada no cálculo: a pedida ou, sem pedido, hoje no fuso da equipe.'),
        today: desc(date, 'Hoje no fuso da equipe.'),
        recommended: enumOf(intentCodes, 'Intenção que o motor recomenda.'),
        reasons: desc({ type: 'array', items: { type: 'string' } }, 'Texto fixo em português que explica a recomendação.'),
        options: desc({ type: 'array', minItems: 7, maxItems: 7, items: ref('IntentOption') }, 'As sete intenções, na ordem do motor.'),
        previousPublished: desc(
          { anyOf: [obj(['weekId', 'versionId', 'startDate', 'intent'], { weekId: uuid, versionId: uuid, startDate: date, intent: enumOf(intentCodes) }), { type: 'null' }] },
          'Versão publicada mais recente com startDate antes de startDate, a que "Da semana anterior" copiaria. Nulo: a opção fica desabilitada.',
        ),
        profileMissing: desc({ type: 'array', items: { type: 'string', enum: profileFields } }, 'Campos da ficha que faltam. Vazio quando a ficha está completa; a rota 48 recusa com PROFILE_INCOMPLETE se não estiver.'),
        restrictionConfirmRequired: desc({ type: 'boolean' }, 'true quando o aluno não tem a autorização health vigente (texto antigo conta como faltando): a tela mostra a caixa "Confirmei com o aluno as restrições dele". Não diz nada sobre lesão.'),
      }),
      CreateWeekRequest: strictObj(['startDate', 'intent', 'startedFrom'], {
        startDate: desc(date, 'Qualquer dia da semana; a data escolhida é o dia 1 (L-60).'),
        intent: enumOf(intentCodes, 'Intenção do motor. A rota 47 diz quais valem.'),
        startedFrom: enumOf(startedFromCodes, 'previous copia a semana anterior publicada; ai pede proposta à IA; empty cria rascunho vazio.'),
        restrictionConfirmed: desc({ type: 'boolean' }, 'true quando o treinador marcou "Confirmei com o aluno as restrições dele". Exigido só sem autorização health vigente; com ela é ignorado.'),
      }),
      CreateWeekResponse: obj(['weekId', 'versionId', 'aiRequestId'], {
        weekId: uuid,
        versionId: desc(uuid, 'Versão 1, em draft. A tela abre /weeks/{versionId}.'),
        aiRequestId: desc(nullable(uuid), 'Pedido de IA para consultar na rota 61; nulo quando startedFrom não é ai.'),
      }),
      WeekListItem: obj(['weekId', 'startDate', 'versionId', 'versionNo', 'state', 'intent', 'publishedAt', 'hasOpenDraft', 'openVersionId', 'openState'], {
        weekId: uuid,
        startDate: desc(date, 'Dia 1 da semana.'),
        versionId: desc(uuid, 'Versão publicada da semana ou, sem ela, a aberta.'),
        versionNo: { type: 'integer', minimum: 1 },
        state: enumOf(versionStates, 'Estado de versionId. Para o aluno é sempre published.'),
        intent: enumOf(intentCodes),
        publishedAt: nullable(dateTime),
        hasOpenDraft: desc({ type: 'boolean' }, 'Há versão draft ou in_review. Para o aluno é sempre false.'),
        openVersionId: desc(nullable(uuid), 'Versão aberta da semana, quando há. Para o aluno é sempre nulo.'),
        openState: desc(nullable({ type: 'string', enum: openStates }), 'Estado de openVersionId. Para o aluno é sempre nulo.'),
      }),
      WeekListPage: pageOf('WeekListItem'),
      // Itens, blocos e dias do treinador. O aluno tem tipos próprios, sem origem da IA, marcas, retest e revisão.
      ItemChange: obj(['field', 'from', 'to', 'state'], {
        field: enumOf(changeFields, 'Campo que a IA mudou em relação à base.'),
        from: desc({ type: 'number', multipleOf: 0.01 }, 'Valor da base, em % do 1RM ou RPE.'),
        to: desc({ type: 'number', multipleOf: 0.01 }, 'Valor proposto, na mesma unidade.'),
        state: enumOf(changeStates, 'pending: falta decidir (a aprovação recusa com R12); confirmed; reverted (o valor voltou para from).'),
      }),
      WeekItemDto: obj(
        ['id', 'position', 'exerciseId', 'exerciseName', 'exerciseArchived', 'videoQuery', 'sets', 'reps', 'perSide', 'durationSec', 'distanceM', 'calories', 'loadKind', 'loadValue', 'rpe', 'note', 'origin', 'change', 'retestRecommended'],
        {
          id: desc(uuid, 'Muda a cada gravação da rota 51.'),
          position: desc({ type: 'integer', minimum: 0 }, 'Ordem dentro do bloco, a partir de 0.'),
          exerciseId: uuid,
          exerciseName: desc({ type: 'string' }, 'Nome do exercício no catálogo visível à equipe.'),
          exerciseArchived: desc({ type: 'boolean' }, 'O exercício foi arquivado depois de entrar na semana. Em rascunho, o motor acusa R10.'),
          videoQuery: desc(nullable({ type: 'string' }), 'Consulta de vídeo do exercício (catálogo); o cliente monta o endereço com a base de vídeo.'),
          sets: nullable({ type: 'integer', minimum: 1, maximum: 20 }),
          reps: nullable({ type: 'integer', minimum: 1, maximum: 200 }),
          perSide: desc({ type: 'boolean' }, 'A repetição vale por lado.'),
          durationSec: nullable({ type: 'integer', minimum: 1, maximum: 7200 }),
          distanceM: nullable({ type: 'integer', minimum: 1, maximum: 100000 }),
          calories: nullable({ type: 'integer', minimum: 1, maximum: 1000 }),
          loadKind: enumOf(loadKinds, 'Unidade de loadValue. kg só aparece em item antigo; não se grava kg novo.'),
          loadValue: desc(nullable({ type: 'number', minimum: 0, maximum: 999, multipleOf: 0.01 }), 'Em kg com 2 casas (peso do motor); em % do 1RM de 1 a 130; em RPE de 1 a 10. Nulo quando loadKind é none ou a carga está sem valor.'),
          rpe: desc(nullable({ type: 'number', minimum: 1, maximum: 10, multipleOf: 0.5 }), 'Esforço percebido alvo, passo de 0,5.'),
          note: desc(nullable({ type: 'string', maxLength: 120 }), 'Instrução do treinador ao aluno. Não leva informação de saúde. Não existe nota interna no contrato.'),
          origin: enumOf(itemOrigins, 'ai: o item veio da proposta da IA; coach: criado ou copiado pelo treinador.'),
          change: desc({ anyOf: [ref('ItemChange'), { type: 'null' }] }, 'Marca de mudança de carga da IA; nulo sem marca.'),
          retestRecommended: desc({ type: 'boolean' }, 'A marca de 1RM do exercício tem mais de 90 dias (decisão do motor).'),
        },
      ),
      WeekBlockDto: obj(['id', 'part', 'position', 'kind', 'title', 'format', 'formatParams', 'description', 'items'], {
        id: uuid,
        part: desc(partSchema, 'PARTE 1 ou PARTE 2 da página do dia.'),
        position: desc({ type: 'integer', minimum: 0 }, 'Ordem do bloco dentro da parte, a partir de 0.'),
        kind: enumOf(blockKinds),
        title: nullable({ type: 'string', maxLength: 60 }),
        format: nullable({ type: 'string', enum: formatCodes }),
        formatParams: desc({ type: 'object', additionalProperties: { type: ['number', 'null'] } }, 'Parâmetros do formato: minutes (amrap, emom, engine), rounds (n_rounds), step (death_by), everyMin e times (intervals), workSec e restSec (usados pela IA).'),
        description: nullable({ type: 'string', maxLength: 200 }),
        items: { type: 'array', items: ref('WeekItemDto') },
      }),
      WeekDayDto: obj(['dayIndex', 'date', 'title', 'parts', 'blocks'], {
        dayIndex: desc(dayIndexSchema, 'Dia 1 a 7. O dia N é startDate + N - 1.'),
        date: desc(date, 'Data do dia (startDate + dayIndex - 1).'),
        title: nullable({ type: 'string', maxLength: 40 }),
        parts: desc(partSchema, 'Quantas partes a página do dia tem.'),
        blocks: { type: 'array', items: ref('WeekBlockDto') },
      }),
      WeekGeneration: obj(['status', 'failureCode', 'finishedAt'], {
        status: enumOf(aiRequestStatuses, 'Mesmo estado da rota 61. A tela trava a edição e consulta de 2 em 2 segundos enquanto for queued ou running.'),
        failureCode: desc(nullable({ type: 'string' }), 'Código AI_* da falha, quando status é failed. A tela mostra a mensagem do código e libera o editor com a semana vazia.'),
        finishedAt: nullable(dateTime),
      }),
      WeekPdfState: obj(['status', 'artifactId', 'generatedAt'], {
        status: enumOf(pdfStatuses, 'Estado do último PDF da versão (HIST-ET-017). none: ainda sem artefato.'),
        artifactId: nullable(uuid),
        generatedAt: nullable(dateTime),
      }),
      WeekVersionDto: obj(
        [
          'view', 'versionId', 'weekId', 'athleteId', 'startDate', 'versionNo', 'state', 'intent', 'phase', 'source', 'startedFrom', 'methodVersion', 'revision', 'updatedAt',
          'createdBy', 'approvedBy', 'approvedByName', 'approvedAt', 'publishedAt', 'deliveredAt', 'changeSummary', 'warningsAck', 'restrictionConfirmedAt', 'aiRequestId',
          'generation', 'pdf', 'pendingChangeCount', 'days',
        ],
        {
          view: { type: 'string', const: 'coach' },
          versionId: uuid,
          weekId: uuid,
          athleteId: uuid,
          startDate: desc(date, 'Dia 1 da semana.'),
          versionNo: { type: 'integer', minimum: 1 },
          state: enumOf(versionStates),
          intent: enumOf(intentCodes),
          phase: enumOf(phaseCodes),
          source: enumOf(versionSources, 'Como a versão nasceu: ai, manual ou copy.'),
          startedFrom: enumOf(startedFromCodes),
          methodVersion: { type: 'string' },
          revision: desc({ type: 'integer', minimum: 1 }, 'Vai em If-Match na rota 51. A rota 55 não muda; a 51 e a 54 sobem 1 por chamada.'),
          updatedAt: desc(dateTime, 'Última gravação da versão.'),
          createdBy: uuid,
          approvedBy: nullable(uuid),
          approvedByName: desc(nullable({ type: 'string' }), 'Nome de quem aprovou, para "Publicada por {nome}".'),
          approvedAt: nullable(dateTime),
          publishedAt: nullable(dateTime),
          deliveredAt: desc(nullable(dateTime), 'Entrega do PDF ao aluno. Nulo depois de publicada: "entrega pendente".'),
          changeSummary: desc(nullable({ type: 'string', maxLength: 2000 }), 'Resumo de mudanças gravado na aprovação; nulo antes.'),
          warningsAck: desc({ type: 'array', items: { type: 'string', enum: warningIds } }, 'Avisos confirmados na aprovação.'),
          restrictionConfirmedAt: desc(nullable(dateTime), 'Quando o treinador marcou a caixa de restrições; nulo sem marca.'),
          aiRequestId: nullable(uuid),
          generation: desc({ anyOf: [ref('WeekGeneration'), { type: 'null' }] }, 'Estado da geração por IA; nulo quando a versão não pediu IA.'),
          pdf: ref('WeekPdfState'),
          pendingChangeCount: desc({ type: 'integer', minimum: 0 }, 'Quantos itens têm change.state pending. Não roda o motor nem lê saúde.'),
          days: { type: 'array', maxItems: 7, items: ref('WeekDayDto') },
        },
      ),
      // ---- HIST-ET-014: edição, validação, diferença e decisões (rotas 51 a 54) ----
      ItemInput: strictObj(
        ['exerciseId', 'sets', 'reps', 'perSide', 'durationSec', 'distanceM', 'calories', 'loadKind', 'loadValue', 'rpe', 'note'],
        {
          id: desc(uuid, 'Id do item como veio da última leitura, para manter a marca de mudança dele. Ausente: item novo (origin coach).'),
          exerciseId: desc(uuid, 'Exercício visível à equipe e não arquivado; senão 422.'),
          sets: nullable({ type: 'integer', minimum: 1, maximum: 20 }),
          reps: nullable({ type: 'integer', minimum: 1, maximum: 200 }),
          perSide: { type: 'boolean' },
          durationSec: nullable({ type: 'integer', minimum: 1, maximum: 7200 }),
          distanceM: nullable({ type: 'integer', minimum: 1, maximum: 100000 }),
          calories: nullable({ type: 'integer', minimum: 1, maximum: 1000 }),
          loadKind: enumOf(loadKindsInput, 'kg não se grava.'),
          loadValue: desc(
            nullable({ type: 'number', minimum: 0, maximum: 999 }),
            'Até 2 casas. pct_1rm: de 1 a 130. rpe: de 1 a 10 em passo de 0,5. none: obrigatoriamente nulo. Nulo com pct_1rm ou rpe grava a carga sem valor; o motor acusa R08 ou R04.',
          ),
          rpe: desc(nullable({ type: 'number', minimum: 1, maximum: 10 }), 'Passo de 0,5.'),
          note: desc(nullable({ type: 'string', maxLength: 120 }), 'Não escreva informação de saúde. A nota não vai para a IA.'),
          changeKeep: desc({ type: 'boolean', default: false }, 'true: manter a marca de mudança do item id. Marca pending nunca some por omissão.'),
        },
      ),
      BlockInput: strictObj(['part', 'kind', 'title', 'format', 'formatParams', 'description', 'items'], {
        part: partSchema,
        kind: enumOf(blockKinds),
        title: nullable({ type: 'string', maxLength: 60 }),
        format: nullable({ type: 'string', enum: formatCodes }),
        formatParams: desc(
          { type: 'object', additionalProperties: { type: ['number', 'null'] }, maxProperties: 8 },
          'Chaves por formato: amrap, emom e engine pedem minutes (1 a 90); n_rounds pede rounds (2 a 20); death_by pede step (1 a 10); intervals pede everyMin (1 a 15) e times (2 a 20). Faixa fora do motor: 422.',
        ),
        description: nullable({ type: 'string', maxLength: 200 }),
        items: { type: 'array', maxItems: 40, items: ref('ItemInput') },
      }),
      DayInput: strictObj(['dayIndex', 'title', 'parts', 'blocks'], {
        dayIndex: dayIndexSchema,
        title: nullable({ type: 'string', maxLength: 40 }),
        parts: partSchema,
        blocks: { type: 'array', maxItems: 12, items: ref('BlockInput') },
      }),
      ContentBody: strictObj(
        ['days'],
        { days: desc({ type: 'array', maxItems: 7, items: ref('DayInput') }, 'A árvore inteira. Dia que não vem é apagado. dayIndex não se repete; no máximo 100 itens ao todo. A ordem da lista define position.') },
        'Árvore completa da semana. Substitui tudo o que estava gravado.',
      ),
      ValidateWeekRequest: strictObj(
        [],
        { days: desc({ type: 'array', maxItems: 7, items: ref('DayInput') }, 'Árvore a validar sem gravar. Ausente: valida a árvore gravada.') },
        'Mesmas regras de formato do ContentBody.',
      ),
      ViolationDto: obj(['rule', 'code', 'severity', 'title', 'dayIndex', 'itemId', 'exerciseName', 'suggestion', 'detail'], {
        rule: enumOf(ruleIds, 'R01 a R12 são erros que bloqueiam a aprovação; W01 a W05 são avisos que o treinador confirma.'),
        code: enumOf(ruleCodes, 'Código da regra no motor.'),
        severity: enumOf(['error', 'warning']),
        title: desc({ type: 'string' }, 'Título em português, o titlePt do motor.'),
        dayIndex: desc(nullable(dayIndexSchema), 'Dia da violação; nulo quando vale para a semana toda.'),
        itemId: desc(nullable(uuid), 'Item da violação; nulo quando vale para o dia ou a semana. O botão "Ir ao item" some nesse caso.'),
        exerciseName: desc(nullable({ type: 'string' }), 'Nome do exercício do item, quando há item.'),
        suggestion: desc(nullable({ type: 'string' }), 'Saída em português: R05 com substituto traz "Troque por {nome}."; R07 e W02 trazem o corte de acessório ou a divisão em Parte 1 e Parte 2. Nulo quando não há saída.'),
        detail: desc(
          { type: 'object', additionalProperties: { type: ['string', 'number', 'boolean', 'null'] } },
          'Dados do motor por regra: R01 e R02 (previousPhase, intent); R03 (reason região, padrão ou sem região; exerciseCode); R04 (reason intent, load, max, kind ou high_impact; intent; exerciseCode); R05 (missing, substituteCode); R06 (reason, exerciseCode, days); R07 e W02 (part, lines); R08, R10 (exerciseCode); R09 (reason); R11 (reps); W01 (intent, reason, value, variation); W03 (previous, current, changePct); W04 (previous, current). ' +
            'A região da lesão (injuryRegion do motor) é removida antes de enviar: a resposta nunca traz lesão nem região. R03 e R04 com reason intent só existem com autorização health vigente do aluno; sem ela o servidor não conhece lesão e essas violações não ocorrem.',
        ),
      }),
      RowsPerDay: obj(['dayIndex', 'part', 'rows', 'max'], {
        dayIndex: dayIndexSchema,
        part: partSchema,
        rows: desc({ type: 'integer', minimum: 0 }, 'Itens fora do bloco warmup nesta parte do dia.'),
        max: desc({ type: 'integer' }, 'Linhas que cabem sem aviso: 13 (RANGES.pageFullLines do motor). 13 linhas dão o aviso W02; 14 ou mais dão o erro R07.'),
      }),
      ValidationDto: obj(['errors', 'warnings', 'rowsPerDay', 'ok', 'pendingChangeCount', 'restrictionConfirmRequired'], {
        errors: desc({ type: 'array', items: ref('ViolationDto') }, 'Erros do motor. Mudança pendente da IA aparece como R12. Nenhuma rota aceita exceção para erro.'),
        warnings: { type: 'array', items: ref('ViolationDto') },
        rowsPerDay: desc({ type: 'array', items: ref('RowsPerDay') }, 'Uma linha por dia e parte que tem item.'),
        ok: desc({ type: 'boolean' }, 'true quando errors está vazio (inclui R12). Avisos não entram: pedem confirmação na rota 56.'),
        pendingChangeCount: desc({ type: 'integer', minimum: 0 }, 'Itens com mudança pending, igual à quantidade de R12.'),
        restrictionConfirmRequired: desc({ type: 'boolean' }, 'true quando a aprovação (rota 56) pedirá a caixa de restrições: o aluno não tem autorização health vigente e a versão não tem restrictionConfirmedAt. Não diz nada sobre lesão.'),
      }),
      ContentSavedResponse: obj(['revision', 'validation', 'version'], {
        revision: desc({ type: 'integer', minimum: 2 }, 'Nova revisão, a anterior mais 1. Vai no próximo If-Match.'),
        validation: ref('ValidationDto'),
        version: desc(ref('WeekVersionDto'), 'A árvore gravada, com os ids novos dos blocos e dos itens (os itemId de validation valem para ela).'),
      }),
      DiffValues: obj(['loadKind', 'loadValue', 'sets', 'reps', 'durationSec', 'distanceM', 'calories'], {
        loadKind: enumOf(loadKinds),
        loadValue: nullable({ type: 'number', multipleOf: 0.01 }),
        sets: nullable({ type: 'integer' }),
        reps: nullable({ type: 'integer' }),
        durationSec: nullable({ type: 'integer' }),
        distanceM: nullable({ type: 'integer' }),
        calories: nullable({ type: 'integer' }),
      }),
      DiffItem: obj(['itemId', 'dayIndex', 'blockKind', 'exerciseName', 'previousExerciseName', 'category', 'before', 'after'], {
        itemId: desc(nullable(uuid), 'Item desta versão; nulo em removed (o item só existe na base).'),
        dayIndex: dayIndexSchema,
        blockKind: enumOf(blockKinds),
        exerciseName: desc({ type: 'string' }, 'Nome do exercício atual; em removed, o do exercício que saiu.'),
        previousExerciseName: desc(nullable({ type: 'string' }), 'Só em swapped: o exercício que saiu.'),
        category: enumOf(changeCategories, 'As 7 categorias da L-1: subiu, desceu, trocado, adicionado, removido, igual, formato ou ordem mudou.'),
        before: desc({ anyOf: [ref('DiffValues'), { type: 'null' }] }, 'Valores na base; nulo em added.'),
        after: desc({ anyOf: [ref('DiffValues'), { type: 'null' }] }, 'Valores nesta versão; nulo em removed.'),
      }),
      DiffCounts: obj(changeCategories, Object.fromEntries(changeCategories.map((c) => [c, { type: 'integer', minimum: 0 }]))),
      DiffResponse: obj(['previousVersionId', 'baseKind', 'previousStartDate', 'counts', 'items', 'summaryText'], {
        previousVersionId: desc(nullable(uuid), 'Versão usada como base, qualquer que seja baseKind.'),
        baseKind: enumOf(['none', 'previous_week', 'previous_version'], 'previous_week: semana anterior (versão 1); previous_version: versão anterior da mesma semana (versão 2 ou maior); none: sem base.'),
        previousStartDate: desc(nullable(date), 'Dia 1 da semana da base.'),
        counts: ref('DiffCounts'),
        items: { type: 'array', items: ref('DiffItem') },
        summaryText: desc({ type: 'string', maxLength: 2000 }, 'Texto do sistema: uma linha de contagens e até 5 destaques. Igual ao changeSummary gravado na aprovação.'),
      }),
      ChangeDecision: strictObj(['itemId', 'decision'], { itemId: uuid, decision: enumOf(['confirm', 'revert']) }),
      ChangeDecisionsRequest: strictObj(['decisions'], { decisions: { type: 'array', minItems: 1, maxItems: 100, items: ref('ChangeDecision') } }),
      PendingChange: obj(['itemId', 'dayIndex', 'exerciseName', 'field', 'from', 'to'], {
        itemId: uuid,
        dayIndex: dayIndexSchema,
        exerciseName: { type: 'string' },
        field: enumOf(changeFields),
        from: { type: 'number', multipleOf: 0.01 },
        to: { type: 'number', multipleOf: 0.01 },
      }),
      ChangeDecisionsResponse: obj(['revision', 'pending', 'validation', 'version'], {
        revision: desc({ type: 'integer', minimum: 2 }, 'Nova revisão.'),
        pending: desc({ type: 'array', items: ref('PendingChange') }, 'O que ainda falta decidir.'),
        validation: ref('ValidationDto'),
        version: desc(ref('WeekVersionDto'), 'A árvore depois das decisões (os valores revertidos já voltaram).'),
      }),
      // ---- HIST-ET-015: aprovação, nova versão e semana do aluno (rotas 56, 57 e 62) ----
      ApproveRequest: strictObj(['confirmedWarnings'], {
        confirmedWarnings: desc(
          { type: 'array', maxItems: 5, uniqueItems: true, items: { type: 'string', enum: warningIds } },
          'Avisos que o treinador confirmou. Só a interseção com os avisos que realmente aparecem é gravada em warningsAck.',
        ),
        restrictionConfirmed: desc({ type: 'boolean' }, 'true quando o treinador marcou "Confirmei com o aluno as restrições dele". Exigido só sem autorização health vigente.'),
      }),
      ApproveResponse: obj(['versionId', 'weekId', 'versionNo', 'state', 'publishedAt', 'approvedAt', 'approvedByName', 'changeSummary', 'warningsAck', 'pdfStatus'], {
        versionId: uuid,
        weekId: uuid,
        versionNo: { type: 'integer', minimum: 1 },
        state: { type: 'string', enum: ['published'] },
        publishedAt: dateTime,
        approvedAt: dateTime,
        approvedByName: { type: 'string' },
        changeSummary: { type: 'string', maxLength: 2000 },
        warningsAck: { type: 'array', items: { type: 'string', enum: warningIds } },
        pdfStatus: enumOf(['pending', 'none'], 'pending: o PDF foi pedido; none: ainda não há geração de PDF.'),
      }),
      NewVersionResponse: obj(['weekId', 'versionId', 'versionNo', 'revision', 'state'], {
        weekId: uuid,
        versionId: desc(uuid, 'Novo rascunho. A tela abre /weeks/{versionId}.'),
        versionNo: { type: 'integer', minimum: 2 },
        revision: desc({ type: 'integer', minimum: 1, maximum: 1 }, 'Sempre 1.'),
        state: { type: 'string', enum: ['draft'] },
      }),
      // O aluno só recebe versão publicada e este formato: sem violação, pendência, origem da IA (source, startedFrom, origin), marca de mudança,
      // reteste, revisão, autor, aprovador, confirmação de restrições, avisos, fase, método nem identificador de pedido de IA.
      AthleteItemDto: obj(['id', 'position', 'exerciseId', 'exerciseName', 'videoQuery', 'sets', 'reps', 'perSide', 'durationSec', 'distanceM', 'calories', 'loadKind', 'loadValue', 'rpe', 'note'], {
        id: uuid,
        position: { type: 'integer', minimum: 0 },
        exerciseId: uuid,
        exerciseName: { type: 'string' },
        videoQuery: desc(nullable({ type: 'string' }), 'O aplicativo abre a base de vídeo mais encodeURIComponent desta consulta.'),
        sets: nullable({ type: 'integer', minimum: 1, maximum: 20 }),
        reps: nullable({ type: 'integer', minimum: 1, maximum: 200 }),
        perSide: { type: 'boolean' },
        durationSec: nullable({ type: 'integer', minimum: 1, maximum: 7200 }),
        distanceM: nullable({ type: 'integer', minimum: 1, maximum: 100000 }),
        calories: nullable({ type: 'integer', minimum: 1, maximum: 1000 }),
        loadKind: enumOf(loadKinds),
        loadValue: nullable({ type: 'number', minimum: 0, maximum: 999, multipleOf: 0.01 }),
        rpe: nullable({ type: 'number', minimum: 1, maximum: 10, multipleOf: 0.5 }),
        note: desc(nullable({ type: 'string', maxLength: 120 }), 'Instrução do treinador ao aluno.'),
      }),
      AthleteBlockDto: obj(['id', 'part', 'position', 'kind', 'title', 'format', 'formatParams', 'description', 'items'], {
        id: uuid,
        part: partSchema,
        position: { type: 'integer', minimum: 0 },
        kind: enumOf(blockKinds),
        title: nullable({ type: 'string', maxLength: 60 }),
        format: nullable({ type: 'string', enum: formatCodes }),
        formatParams: { type: 'object', additionalProperties: { type: ['number', 'null'] } },
        description: nullable({ type: 'string', maxLength: 200 }),
        items: { type: 'array', items: ref('AthleteItemDto') },
      }),
      AthleteDayDto: obj(['dayIndex', 'date', 'title', 'parts', 'blocks'], {
        dayIndex: dayIndexSchema,
        date: desc(date, 'startDate + dayIndex - 1.'),
        title: nullable({ type: 'string', maxLength: 40 }),
        parts: partSchema,
        blocks: { type: 'array', items: ref('AthleteBlockDto') },
      }),
      AthleteWeekDto: obj(['view', 'versionId', 'weekId', 'startDate', 'versionNo', 'intent', 'publishedAt', 'deliveredAt', 'changeSummary', 'days'], {
        view: { type: 'string', const: 'athlete' },
        versionId: desc(uuid, 'Sempre de versão publicada.'),
        weekId: uuid,
        startDate: desc(date, 'Dia 1 da semana.'),
        versionNo: { type: 'integer', minimum: 1 },
        intent: enumOf(intentCodes, 'Em readaptacao, o aplicativo mostra "Retorno gradual" (L-51), nunca o código.'),
        publishedAt: dateTime,
        deliveredAt: desc(nullable(dateTime), 'Preenchido quando o PDF fica pronto. O aluno vê a semana mesmo com nulo.'),
        changeSummary: desc(nullable({ type: 'string', maxLength: 2000 }), 'Resumo de mudanças em texto simples.'),
        days: { type: 'array', maxItems: 7, items: ref('AthleteDayDto') },
      }),
      AthleteCurrentWeekResponse: obj(['current', 'next', 'republished', 'today', 'timezone', 'todayDayIndex'], {
        current: desc(nullableRef('AthleteWeekDto'), 'Publicada de maior startDate até hoje.'),
        next: desc(nullableRef('AthleteWeekDto'), 'Publicada com startDate depois de hoje, a mais próxima.'),
        republished: desc({ type: 'boolean' }, 'current tem versionNo maior que 1 e publishedAt há menos de 7 dias: mostrar "Seu treinador republicou a semana. Confira as mudanças.".'),
        today: desc(date, 'Hoje no fuso da equipe.'),
        timezone: desc({ type: 'string' }, 'Fuso da equipe (nome IANA).'),
        todayDayIndex: desc(nullable(dayIndexSchema), 'Dia de current que é hoje; nulo quando current é nulo ou hoje passa de 7 dias depois de startDate.'),
      }),
      // ---- HIST-ET-017: PDF da semana (rotas 59 e 60) ----
      RequestPdfResponse: obj(['artifactId', 'status'], {
        artifactId: desc(uuid, 'O artefato do PDF. A tela acompanha pela rota 60 com meta=1.'),
        status: enumOf(requestedPdfStatuses, 'pending: acabou de entrar na fila. rendering: já estava sendo gerado e o pedido devolve o mesmo artefato.'),
      }),
      PdfProblem: obj(['code', 'page', 'detail', 'suggestion'], {
        code: desc({ type: 'string', minLength: 1, maxLength: 40 }, 'Código da checagem de qualidade, por exemplo LINES_OVER_LIMIT, PAGE_OVERFLOW, PAGE_SLACK_LOW, PAGE_COUNT_MISMATCH, LINK_COUNT_MISMATCH ou LINK_HAS_ENTITY. O serviço pode acrescentar códigos novos; a tela mostra a sugestão, não o código.'),
        page: desc(nullable({ type: 'integer', minimum: 1, maximum: 20 }), 'Página do problema; nulo quando o problema é do documento inteiro.'),
        detail: desc({ type: 'string', maxLength: 300 }, 'Explicação curta em português, por exemplo "17 linhas; o máximo é 13".'),
        suggestion: desc({ type: 'string', minLength: 1, maxLength: 300 }, 'O que o treinador faz. Sempre preenchida; código sem sugestão própria recebe a orientação de gerar de novo e avisar o suporte.'),
      }),
      PdfMeta: obj(['artifactId', 'status', 'fileName', 'pages', 'bytes', 'generatedAt', 'failureCode', 'problems', 'deliveredAt'], {
        artifactId: desc(nullable(uuid), 'Último artefato da versão. Nulo quando status é none.'),
        status: enumOf(pdfStatuses, 'none: a versão ainda não tem PDF pedido. pending e rendering: em geração. ready: pronto para baixar. qa_failed: não passou na checagem de qualidade (só o treinador vê; o aluno recebe failed). failed: a geração falhou.'),
        fileName: desc(nullable({ type: 'string', pattern: '^[A-Za-z0-9_]{1,80}\\.pdf$' }), 'Nome do arquivo, por exemplo Aluno_Exemplo_Sem_3.pdf. Preenchido só em ready.'),
        pages: nullable({ type: 'integer', minimum: 1, maximum: 20 }),
        bytes: nullable({ type: 'integer', minimum: 1 }),
        generatedAt: desc(nullable(dateTime), 'Hora do servidor em que o PDF ficou pronto.'),
        failureCode: desc(nullable({ type: 'string', enum: pdfFailureCodes }), 'Só para o treinador, em qa_failed e failed. Para o aluno é sempre nulo.'),
        problems: desc({ type: 'array', maxItems: 50, items: ref('PdfProblem') }, 'Só para o treinador, em qa_failed. Em todos os outros casos, e sempre para o aluno, é lista vazia.'),
        deliveredAt: desc(nullable(dateTime), 'Entrega da versão ao aluno: só com o PDF ready e com resumo de mudanças.'),
      }),
      // ---- HIST-ET-018: sincronização (rota 64) ----
      SyncOp: strictObj(['seq', 'entity', 'id', 'rev', 'deleted', 'data'], {
        seq: desc({ type: 'integer', minimum: 0 }, 'Número da operação na fila do aparelho. Não pode se repetir no lote: o segundo com o mesmo seq volta rejected com code VALIDATION.'),
        entity: desc({ type: 'string', minLength: 1, maxLength: 30 }, 'session, set, pain_alert, wod_result, meal ou measurement. Entidade sem tratador no servidor volta rejected com code ENTITY_UNSUPPORTED.'),
        id: desc(uuid, 'Identificador do registro, gerado no aparelho (UUID v7). O servidor não cria ids.'),
        rev: desc({ type: 'integer', minimum: 1 }, 'Revisão do registro no aparelho; sobe a cada alteração. Rev igual à do servidor: duplicate. Menor: stale. Maior ou registro novo: applied.'),
        deleted: desc({ type: 'boolean' }, 'true apaga o registro nas telas (o servidor guarda deleted_at).'),
        data: desc({}, 'Conteúdo da entidade (ver x-entity-data). Campo a mais ou tipo errado em data volta rejected com code VALIDATION; o resto do lote segue.'),
      }),
      SyncSessionData: strictObj(['weekVersionId', 'dayIndex', 'deviceId', 'startedAt', 'finishedAt', 'effortRpe', 'note'], {
        weekVersionId: desc(uuid, 'Versão da semana em que o aluno treinou: do próprio aluno e published ou archived. Outra: PARENT_MISSING.'),
        dayIndex: dayIndexSchema,
        deviceId: uuid,
        startedAt: desc(dateTime, 'Hora do aparelho. Mais de 24 horas à frente do servidor vira a hora do servidor (clamped).'),
        finishedAt: desc(nullable(dateTime), 'Hora do aparelho, mesma regra de startedAt. Antes de startedAt: VALIDATION.'),
        effortRpe: desc(nullable(rpeSchema), 'De 1 a 10, de meio em meio ponto.'),
        note: desc(nullable({ type: 'string', maxLength: 500 }), 'Texto livre. O aplicativo avisa para não escrever informação de saúde.'),
      }, 'data da entidade session.'),
      SyncSetData: strictObj(['sessionId', 'weekItemId', 'exerciseId', 'setNo', 'loadKg', 'reps', 'rpe', 'done', 'performedAt'], {
        sessionId: desc(uuid, 'Sessão do próprio aluno e não apagada. Outra: PARENT_MISSING.'),
        weekItemId: desc(nullable(uuid), 'Item da semana da sessão. Item de outra versão: VALIDATION.'),
        exerciseId: desc(uuid, 'Exercício visível à equipe. Outro: VALIDATION.'),
        setNo: setNoSchema,
        loadKg: nullable(loadKgSchema),
        reps: nullable(repsSchema),
        rpe: desc(nullable(rpeSchema), 'De 1 a 10, de meio em meio ponto.'),
        done: { type: 'boolean' },
        performedAt: desc(dateTime, 'Hora do aparelho. Mais de 24 horas à frente do servidor vira a hora do servidor (clamped).'),
      }, 'data da entidade set. Outra série ativa com o mesmo (sessionId, weekItemId, setNo) e id diferente: rejected com code DUPLICATE_RESULT.'),
      SyncPainAlertData: strictObj(['sessionId', 'exerciseId', 'note'], {
        sessionId: desc(uuid, 'Sessão do próprio aluno e não apagada. Outra: PARENT_MISSING.'),
        exerciseId: desc(uuid, 'Exercício visível à equipe. Outro: VALIDATION.'),
        note: desc(nullable({ type: 'string', maxLength: 300 }), 'Texto livre. Só é gravado com a autorização health em vigor.'),
      }, 'data da entidade pain_alert. O servidor confere a autorização health antes de ler ou gravar qualquer coisa; sem ela nada é gravado, nem sem a nota.'),
      SyncBatchRequest: {
        ...strictObj(['ops'], {
          deviceId: desc(uuid, 'Aparelho que envia. Só para registro; não muda o resultado de nenhuma operação.'),
          ops: desc({ type: 'array', minItems: 1, maxItems: 100, items: ref('SyncOp') }, 'De 1 a 100 operações, em até 524288 bytes de corpo. Lote vazio: 422. Mais de 100 ou corpo maior: 413. O servidor ordena por seq.'),
        }),
        'x-entity-data': { session: ref('SyncSessionData'), set: ref('SyncSetData'), pain_alert: ref('SyncPainAlertData') },
      },
      SyncApplied: obj(['seq', 'entity', 'id', 'result', 'action', 'serverRev'], {
        seq: { type: 'integer', minimum: 0 },
        entity: { type: 'string', minLength: 1, maxLength: 30 },
        id: uuid,
        result: { type: 'string', const: 'applied' },
        action: { type: 'string', const: 'remove' },
        serverRev: desc({ type: 'integer', minimum: 1 }, 'Revisão que o servidor tem agora.'),
        clamped: optionalFlag('O servidor trocou uma hora do aparelho que estava mais de 24 horas no futuro pela hora dele.'),
        photoDropped: optionalFlag('O servidor gravou o registro sem a foto, porque ela era inválida ou já tinha sido apagada. O aparelho avisa o aluno.'),
        supersededVersion: optionalFlag('Só em session. A sessão foi feita numa versão da semana que já foi substituída por outra publicação. O treino vale e foi gravado.'),
      }),
      SyncDuplicate: obj(['seq', 'entity', 'id', 'result', 'action', 'serverRev'], {
        seq: { type: 'integer', minimum: 0 },
        entity: { type: 'string', minLength: 1, maxLength: 30 },
        id: uuid,
        result: { type: 'string', const: 'duplicate' },
        action: { type: 'string', const: 'remove' },
        serverRev: desc({ type: 'integer', minimum: 1 }, 'Revisão que o servidor já tinha. Nada mudou.'),
        supersededVersion: optionalFlag('Só em session; mesmo sentido de applied.'),
      }),
      SyncStale: obj(['seq', 'entity', 'id', 'result', 'action', 'serverRev'], {
        seq: { type: 'integer', minimum: 0 },
        entity: { type: 'string', minLength: 1, maxLength: 30 },
        id: uuid,
        result: { type: 'string', const: 'stale' },
        action: { type: 'string', const: 'remove' },
        serverRev: desc({ type: 'integer', minimum: 1 }, 'Revisão mais nova que o servidor já tem. Nada mudou; o aparelho descarta a pendência.'),
      }),
      SyncRejected: obj(['seq', 'entity', 'id', 'result', 'action', 'code'], {
        seq: { type: 'integer', minimum: 0 },
        entity: { type: 'string', minLength: 1, maxLength: 30 },
        id: uuid,
        result: { type: 'string', const: 'rejected' },
        action: enumOf(syncRejectActions, 'O que o aparelho faz: ver a descrição da rota. Cada code tem uma ação fixa.'),
        code: enumOf(
          syncRejectionCodes,
          'PARENT_MISSING (retry): o registro pai não existe, foi apagado, é de outro aluno ou a versão da semana não vale. ' +
            'VALIDATION (give_up): dado fora do formato, seq repetido, fim antes do início ou exercício ou item que não pertence. ' +
            'PERMISSION (give_up): o aluno não pode gravar isto. ' +
            'CONSENT_REQUIRED (retry_after_consent): falta a autorização do aluno na versão vigente do texto; nada foi gravado. ' +
            'DUPLICATE_RESULT (give_up): já existe um registro ativo igual naquela posição; o aparelho decide por entidade se guarda ou descarta o valor local. ' +
            'ID_CONFLICT (retry_with_new_id): o id pertence a outro registro. ' +
            'ENTITY_UNSUPPORTED (retry_after_update): o servidor ainda não conhece a entidade.',
        ),
      }),
      SyncItemResult: {
        description: 'Resultado de uma operação. result escolhe a forma; action diz o que o aparelho faz.',
        oneOf: [ref('SyncApplied'), ref('SyncDuplicate'), ref('SyncStale'), ref('SyncRejected')],
        discriminator: {
          propertyName: 'result',
          mapping: { applied: '#/components/schemas/SyncApplied', duplicate: '#/components/schemas/SyncDuplicate', stale: '#/components/schemas/SyncStale', rejected: '#/components/schemas/SyncRejected' },
        },
      },
      SyncBatchResponse: obj(['results'], { results: desc({ type: 'array', items: ref('SyncItemResult') }, 'Um item por operação recebida, em ordem crescente de seq.') }),
      // ---- HIST-ET-018: pacote sem internet (rota 63) ----
      OfflinePackTeam: obj(['name', 'accentHex', 'timezone'], { name: { type: 'string' }, accentHex: nullable({ type: 'string' }), timezone: desc({ type: 'string' }, 'Fuso da equipe (nome IANA).') }),
      OfflinePackAthlete: obj(['id', 'name'], { id: uuid, name: { type: 'string' } }),
      OfflinePackProfile: obj(['goal', 'level', 'daysPerWeek', 'minutesPerSession'], {
        goal: nullable({ type: 'string', enum: goalCodes }),
        level: nullable({ type: 'string', enum: levelCodes }),
        daysPerWeek: nullable({ type: 'integer', minimum: 1, maximum: 7 }),
        minutesPerSession: nullable({ type: 'integer', minimum: 20, maximum: 180 }),
      }),
      OfflinePackConsents: obj(
        consentKinds,
        Object.fromEntries(consentKinds.map((k) => [k, enumOf(packConsentStates, 'granted: concedida no texto vigente. stale: concedida em texto antigo e vale como não concedida. none: o aluno nunca decidiu. declined e revoked: como o nome diz.')])),
      ),
      OfflinePackExercise: obj(['id', 'name', 'videoQuery'], { id: uuid, name: { type: 'string' }, videoQuery: desc(nullable({ type: 'string' }), 'Consulta de busca do vídeo; nulo quando o exercício não tem.') }),
      OfflinePackSet: obj(['id', 'weekItemId', 'exerciseId', 'setNo', 'loadKg', 'reps', 'rpe', 'done', 'performedAt', 'receivedAt'], {
        id: uuid,
        weekItemId: nullable(uuid),
        exerciseId: uuid,
        setNo: setNoSchema,
        loadKg: nullable(loadKgSchema),
        reps: nullable(repsSchema),
        rpe: nullable(rpeSchema),
        done: { type: 'boolean' },
        performedAt: desc(dateTime, 'Hora do aparelho.'),
        receivedAt: desc(dateTime, 'Hora do servidor. Ordena a "última carga" do aluno.'),
      }),
      OfflinePackSession: obj(['id', 'weekVersionId', 'dayIndex', 'startedAt', 'finishedAt', 'effortRpe', 'sets'], {
        id: uuid,
        weekVersionId: uuid,
        dayIndex: dayIndexSchema,
        startedAt: desc(dateTime, 'Hora do aparelho.'),
        finishedAt: desc(nullable(dateTime), 'Hora do aparelho.'),
        effortRpe: nullable(rpeSchema),
        sets: { type: 'array', items: ref('OfflinePackSet') },
      }),
      OfflinePack: {
        ...obj(['schemaVersion', 'generatedAt', 'team', 'athlete', 'profile', 'consents', 'weeks', 'exercises', 'recentSessions'], {
          schemaVersion: { type: 'number', const: 1 },
          generatedAt: desc(dateTime, 'Hora do servidor. Fica fora do ETag.'),
          team: ref('OfflinePackTeam'),
          athlete: ref('OfflinePackAthlete'),
          profile: ref('OfflinePackProfile'),
          consents: desc(ref('OfflinePackConsents'), 'Só o estado de cada autorização. Nunca o dado a que ela se refere.'),
          weeks: obj(['current', 'next'], {
            current: desc(nullableRef('AthleteWeekDto'), 'Publicada de maior startDate até hoje, como na rota 62.'),
            next: desc(nullableRef('AthleteWeekDto'), 'Publicada com startDate depois de hoje, a mais próxima.'),
          }),
          exercises: desc({ type: 'array', items: ref('OfflinePackExercise') }, 'Só os exercícios que aparecem em weeks.current e weeks.next. Vazia sem semana.'),
          recentSessions: desc({ type: 'array', maxItems: 5, items: ref('OfflinePackSession') }, 'As 5 últimas por receivedAt, sem apagadas e sem nota.'),
        }),
        additionalProperties: true,
        description: 'Chaves além destas entram pelo registro de seções de cada módulo (por exemplo wods). As chaves acima são reservadas.',
      },
      // ---- HIST-ET-018: leitura de sessões e alertas de dor (rotas 65 a 68) ----
      SessionListItem: obj(['id', 'weekVersionId', 'dayIndex', 'startedAt', 'finishedAt', 'effortRpe', 'setsDone', 'madeOnSupersededVersion', 'receivedAt'], {
        id: uuid,
        weekVersionId: uuid,
        dayIndex: dayIndexSchema,
        startedAt: desc(dateTime, 'Hora do aparelho.'),
        finishedAt: desc(nullable(dateTime), 'Hora do aparelho.'),
        effortRpe: nullable(rpeSchema),
        setsDone: desc({ type: 'integer', minimum: 0 }, 'Séries não apagadas com done true.'),
        madeOnSupersededVersion: desc({ type: 'boolean' }, 'true: o aluno treinou numa versão que foi republicada depois. O treino vale.'),
        receivedAt: desc(dateTime, 'Hora do servidor em que a sessão chegou.'),
      }),
      SessionPage: pageOf('SessionListItem'),
      SessionSet: obj(['id', 'weekItemId', 'exerciseId', 'exerciseName', 'setNo', 'loadKg', 'reps', 'rpe', 'done', 'performedAt', 'receivedAt'], {
        id: uuid,
        weekItemId: nullable(uuid),
        exerciseId: uuid,
        exerciseName: { type: 'string' },
        setNo: setNoSchema,
        loadKg: nullable(loadKgSchema),
        reps: nullable(repsSchema),
        rpe: nullable(rpeSchema),
        done: { type: 'boolean' },
        performedAt: desc(dateTime, 'Hora do aparelho.'),
        receivedAt: desc(dateTime, 'Hora do servidor.'),
      }),
      SessionDetail: obj(['id', 'athleteId', 'weekVersionId', 'dayIndex', 'startedAt', 'finishedAt', 'effortRpe', 'note', 'madeOnSupersededVersion', 'receivedAt', 'sets'], {
        id: uuid,
        athleteId: uuid,
        weekVersionId: uuid,
        dayIndex: dayIndexSchema,
        startedAt: desc(dateTime, 'Hora do aparelho.'),
        finishedAt: desc(nullable(dateTime), 'Hora do aparelho.'),
        effortRpe: nullable(rpeSchema),
        note: desc(nullable({ type: 'string', maxLength: 500 }), 'Anotação do aluno.'),
        madeOnSupersededVersion: { type: 'boolean' },
        receivedAt: desc(dateTime, 'Hora do servidor em que a sessão chegou.'),
        sets: { type: 'array', items: ref('SessionSet') },
      }),
      PainAlertItem: obj(['id', 'athleteId', 'athleteName', 'sessionId', 'exerciseId', 'exerciseName', 'createdAt', 'seenAt', 'note'], {
        id: uuid,
        athleteId: uuid,
        athleteName: { type: 'string' },
        sessionId: uuid,
        exerciseId: uuid,
        exerciseName: { type: 'string' },
        createdAt: desc(dateTime, 'Hora do servidor em que o alerta foi gravado.'),
        seenAt: desc(nullable(dateTime), 'Hora do servidor em que o treinador marcou como visto. Nulo enquanto não visto.'),
        note: desc(nullable({ type: 'string', maxLength: 300 }), 'Anotação do aluno, só com a autorização health em vigor.'),
      }),
      PainAlertPage: pageOf('PainAlertItem'),

      // ---- HIST-ET-021 ----
      CohortMember: obj(['athleteId', 'name'], { athleteId: uuid, name: { type: 'string' } }),
      Cohort: obj(['id', 'name', 'memberCount', 'members', 'archivedAt', 'createdAt'], {
        id: uuid,
        name: { type: 'string' },
        memberCount: { type: 'integer' },
        members: { type: 'array', items: ref('CohortMember') },
        archivedAt: nullable(dateTime),
        createdAt: dateTime,
      }),
      CohortsPage: pageOf('Cohort'),
      CreateCohortRequest: obj(['name', 'athleteIds'], {
        name: { type: 'string', minLength: 1, maxLength: 80 },
        athleteIds: uniqueArray(uuid, { maxItems: 200 }),
      }),
      UpdateCohortRequest: obj([], { name: { type: 'string', minLength: 1, maxLength: 80 } }),
      SetCohortMembersRequest: obj(['athleteIds'], { athleteIds: uniqueArray(uuid, { maxItems: 200 }) }),
      WodRequest: obj(['title', 'format', 'formatParams', 'timeCapSec', 'modality', 'pairSplit', 'cohortId', 'notes', 'blocks'], {
        title: { type: 'string', minLength: 1, maxLength: 80 },
        format: { type: 'string', enum: wodFormats },
        formatParams: obj(['minutes', 'rounds', 'step', 'everyMin', 'times'], {
          minutes: intField(1, 999), rounds: intField(1, 999), step: intField(1, 999), everyMin: intField(1, 999), times: intField(1, 999),
        }),
        timeCapSec: intField(60, 7200),
        modality: { type: 'string', enum: wodModalities },
        pairSplit: nullable({ type: 'string', enum: ['alternate', 'free'] }),
        cohortId: nullable(uuid),
        notes: nullable({ type: 'string', maxLength: 300 }),
        blocks: {
          type: 'array',
          minItems: 1,
          maxItems: 5,
          items: obj(['title', 'description', 'movements'], {
            title: nullable({ type: 'string', maxLength: 60 }),
            description: nullable({ type: 'string', maxLength: 200 }),
            movements: {
              type: 'array',
              minItems: 1,
              maxItems: 12,
              items: obj(['exerciseId', 'reps', 'durationSec', 'distanceM', 'calories', 'rxText', 'scaledExerciseId', 'scaledText'], {
                exerciseId: uuid,
                reps: intField(1, 999),
                durationSec: intField(1, 7200),
                distanceM: intField(1, 100000),
                calories: intField(1, 999),
                rxText: nullable({ type: 'string', maxLength: 60 }),
                scaledExerciseId: nullable(uuid),
                scaledText: nullable({ type: 'string', maxLength: 60 }),
              }),
            },
          }),
        },
      }),
      PublishWodRequest: obj([], { cohortId: nullable(uuid) }),
      Wod: obj(
        ['id', 'title', 'format', 'formatParams', 'timeCapSec', 'modality', 'pairSplit', 'state', 'cohortId', 'cohortName', 'notes', 'publishedAt', 'authorId', 'createdAt', 'updatedAt', 'footerSplit', 'blocks'],
        {
          id: uuid,
          title: { type: 'string' },
          format: { type: 'string', enum: wodFormats },
          formatParams: obj(['minutes', 'rounds', 'step', 'everyMin', 'times'], {
            minutes: nullable({ type: 'integer' }), rounds: nullable({ type: 'integer' }), step: nullable({ type: 'integer' }),
            everyMin: nullable({ type: 'integer' }), times: nullable({ type: 'integer' }),
          }),
          timeCapSec: nullable({ type: 'integer' }),
          modality: { type: 'string', enum: wodModalities },
          pairSplit: nullable({ type: 'string', enum: ['alternate', 'free'] }),
          state: { type: 'string', enum: wodStates },
          cohortId: nullable(uuid),
          cohortName: nullable({ type: 'string' }),
          notes: nullable({ type: 'string' }),
          publishedAt: nullable(dateTime),
          authorId: uuid,
          createdAt: dateTime,
          updatedAt: dateTime,
          footerSplit: nullable({ type: 'string' }),
          blocks: {
            type: 'array',
            items: obj(['id', 'position', 'title', 'description', 'movements'], {
              id: uuid,
              position: { type: 'integer' },
              title: nullable({ type: 'string' }),
              description: nullable({ type: 'string' }),
              movements: {
                type: 'array',
                items: obj(
                  ['id', 'position', 'exerciseId', 'exerciseName', 'videoQuery', 'reps', 'durationSec', 'distanceM', 'calories', 'rxText', 'scaledExerciseId', 'scaledExerciseName', 'scaledText'],
                  {
                    id: uuid,
                    position: { type: 'integer' },
                    exerciseId: uuid,
                    exerciseName: { type: 'string' },
                    videoQuery: { type: 'string' },
                    reps: nullable({ type: 'integer' }),
                    durationSec: nullable({ type: 'integer' }),
                    distanceM: nullable({ type: 'integer' }),
                    calories: nullable({ type: 'integer' }),
                    rxText: nullable({ type: 'string' }),
                    scaledExerciseId: nullable(uuid),
                    scaledExerciseName: nullable({ type: 'string' }),
                    scaledText: nullable({ type: 'string' }),
                  },
                ),
              },
            }),
          },
        },
      ),
      WodListItem: obj(['id', 'title', 'format', 'modality', 'state', 'cohortId', 'cohortName', 'publishedAt', 'updatedAt'], {
        id: uuid,
        title: { type: 'string' },
        format: { type: 'string', enum: wodFormats },
        modality: { type: 'string', enum: wodModalities },
        state: { type: 'string', enum: wodStates },
        cohortId: nullable(uuid),
        cohortName: nullable({ type: 'string' }),
        publishedAt: nullable(dateTime),
        updatedAt: dateTime,
      }),
      WodsPage: pageOf('WodListItem'),
      ConversionSuggestion: obj(['blockPosition', 'movementPosition', 'exerciseId', 'missingEquipment', 'athletesMissing', 'conversion'], {
        blockPosition: { type: 'integer' },
        movementPosition: { type: 'integer' },
        exerciseId: uuid,
        missingEquipment: { type: 'string' },
        athletesMissing: { type: 'integer' },
        conversion: nullable({ type: 'string' }),
      }),
      WodDetail: obj(['wod', 'conversions'], { wod: ref('Wod'), conversions: { type: 'array', items: ref('ConversionSuggestion') } }),
      WodBoard: obj(['wodId', 'groups'], {
        wodId: uuid,
        groups: {
          type: 'array',
          items: obj(['scale', 'resultKind', 'entries'], {
            scale: { type: 'string', enum: ['rx', 'scaled'] },
            resultKind: { type: 'string', enum: ['time', 'rounds_reps', 'load'] },
            entries: {
              type: 'array',
              items: obj(['position', 'athleteId', 'athleteName', 'isMe', 'timeMs', 'rounds', 'extraReps', 'loadKg', 'performedAt'], {
                position: { type: 'integer', minimum: 1 },
                athleteId: uuid,
                athleteName: nullable({ type: 'string' }),
                isMe: { type: 'boolean' },
                timeMs: nullable({ type: 'integer' }),
                rounds: nullable({ type: 'integer' }),
                extraReps: nullable({ type: 'integer' }),
                loadKg: nullable({ type: 'number' }),
                performedAt: dateTime,
              }),
            },
          }),
        },
      }),
    },
  },
};
const text = `${JSON.stringify(doc, null, 2)}\n`;
const file = join(root, 'contract', 'openapi.json');
if (process.argv.includes('--check')) {
  if (readFileSync(file, 'utf8') !== text) { console.error('contract/openapi.json desatualizado: rode yarn openapi:build'); process.exit(1); }
} else writeFileSync(file, text);
