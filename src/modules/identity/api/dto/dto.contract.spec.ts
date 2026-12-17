import { describe, expect, it } from 'vitest';
import { fromContract, fromZod, openapi, paramsFromContract, type ContractCase, type Json } from '../../../../testing/contract-compare.js';
import {
  inviteAcceptRequestSchema,
  inviteInspectRequestSchema,
  inviteInspectResponseSchema,
  passwordResetConfirmSchema,
  passwordResetRequestSchema,
} from './auth-flows.dto.js';
import { createInviteRequestSchema, inviteItemSchema, teamInvitesPageSchema, teamInvitesQuerySchema } from './team-invites.dto.js';
import {
  teamUserItemSchema,
  teamUsersPageSchema,
  teamUsersQuerySchema,
  updateUserRequestSchema,
  userIdParamSchema,
} from './team-users.dto.js';
import { loginRequestSchema, loginResponseSchema, rolesSchema, teamBrandSchema, userSummarySchema } from './auth.dto.js';
import {
  changePasswordRequestSchema,
  meResponseSchema,
  sessionItemSchema,
  termsAcceptanceRequestSchema,
  termsDocumentSchema,
  termsResponseSchema,
} from './me.dto.js';

// A API só valida o corpo que recebe (input) e só produz o que o contrato promete (output).
const cases: ContractCase[] = [
  ['LoginRequest', loginRequestSchema, 'input'],
  ['LoginResponse', loginResponseSchema, 'output'],
  ['Roles', rolesSchema, 'output'],
  ['TeamBrand', teamBrandSchema, 'output'],
  ['UserSummary', userSummarySchema, 'output'],
  ['MeResponse', meResponseSchema, 'output'],
  ['ChangePasswordRequest', changePasswordRequestSchema, 'input'],
  ['SessionItem', sessionItemSchema, 'output'],
  ['TermsDocument', termsDocumentSchema, 'output'],
  ['TermsResponse', termsResponseSchema, 'output'],
  ['TermsAcceptanceRequest', termsAcceptanceRequestSchema, 'input'],
  // HIST-ET-005
  ['PasswordResetRequest', passwordResetRequestSchema, 'input'],
  ['PasswordResetConfirm', passwordResetConfirmSchema, 'input'],
  ['InviteInspectRequest', inviteInspectRequestSchema, 'input'],
  ['InviteInspectResponse', inviteInspectResponseSchema, 'output'],
  ['InviteAcceptRequest', inviteAcceptRequestSchema, 'input'],
  ['TeamUserItem', teamUserItemSchema, 'output'],
  ['TeamUsersPage', teamUsersPageSchema, 'output'],
  ['UpdateUserRequest', updateUserRequestSchema, 'input'],
  ['CreateInviteRequest', createInviteRequestSchema, 'input'],
  ['InviteItem', inviteItemSchema, 'output'],
  ['TeamInvitesPage', teamInvitesPageSchema, 'output'],
];

describe('contrato OpenAPI diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(fromContract(name)).toEqual(fromZod(schema, io));
  });
  it('os parâmetros de consulta e de caminho dizem o mesmo que os esquemas Zod', () => {
    expect(paramsFromContract('/v1/team/users', 'get', 'query')).toEqual(fromZod(teamUsersQuerySchema, 'input'));
    expect(paramsFromContract('/v1/team/invites', 'get', 'query')).toEqual(fromZod(teamInvitesQuerySchema, 'input'));
    expect(paramsFromContract('/v1/team/users/{userId}', 'patch', 'path')).toEqual(fromZod(userIdParamSchema, 'input'));
  });
  it('nenhum esquema de resposta guarda token de convite', () => {
    for (const name of ['InviteItem', 'TeamInvitesPage', 'InviteInspectResponse']) {
      expect(JSON.stringify(openapi.components.schemas[name])).not.toMatch(/token/i);
    }
  });
  it('o formato do login segue o contrato provisório da web (campos e obrigatórios)', () => {
    const login = openapi.components.schemas.LoginRequest as { required: string[]; properties: Json };
    expect([...login.required].sort()).toEqual(['client', 'email', 'password']);
    expect(Object.keys(login.properties).sort()).toEqual(['client', 'deviceId', 'deviceLabel', 'email', 'password']);
    const resp = openapi.components.schemas.LoginResponse as { required: string[] };
    expect([...resp.required].sort()).toEqual(['team', 'token', 'user']);
  });
});
