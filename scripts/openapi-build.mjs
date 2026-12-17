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
