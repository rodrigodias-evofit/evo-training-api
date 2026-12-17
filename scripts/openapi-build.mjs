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
const nullable = (schema) => ({ ...schema, type: [schema.type, 'null'] });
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
      ConsentState: obj(['kind', 'state'], { kind: { type: 'string', enum: consentKinds }, state: { type: 'string' } }),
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
    },
  },
};
const text = `${JSON.stringify(doc, null, 2)}\n`;
const file = join(root, 'contract', 'openapi.json');
if (process.argv.includes('--check')) {
  if (readFileSync(file, 'utf8') !== text) { console.error('contract/openapi.json desatualizado: rode yarn openapi:build'); process.exit(1); }
} else writeFileSync(file, text);
