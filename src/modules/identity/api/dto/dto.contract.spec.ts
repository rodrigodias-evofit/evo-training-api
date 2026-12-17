import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { loginRequestSchema, loginResponseSchema, rolesSchema, teamBrandSchema, userSummarySchema } from './auth.dto.js';
import {
  changePasswordRequestSchema,
  meResponseSchema,
  sessionItemSchema,
  termsAcceptanceRequestSchema,
  termsDocumentSchema,
  termsResponseSchema,
} from './me.dto.js';

type Json = Record<string, unknown>;
const openapi = JSON.parse(readFileSync(new URL('../../../../../contract/openapi.json', import.meta.url), 'utf8')) as {
  components: { schemas: Record<string, Json> };
};

/** Reduz um esquema JSON ao que importa para quem gera tipos: tipo, obrigatórios, campos, enum, limites. */
function norm(node: unknown, schemas: Record<string, Json>): unknown {
  if (node === null || typeof node !== 'object') return node;
  let n = node as Json;
  if (typeof n.$ref === 'string') n = schemas[(n.$ref as string).split('/').pop()!]!;
  if (Array.isArray(n.anyOf)) {
    const rest = (n.anyOf as Json[]).filter((x) => x.type !== 'null');
    if (rest.length === 1 && rest.length !== n.anyOf.length) {
      const inner = norm(rest[0], schemas) as Json;
      return { ...inner, type: [inner.type as string, 'null'].sort() };
    }
  }
  const out: Json = {};
  if (n.type !== undefined) out.type = Array.isArray(n.type) ? [...(n.type as string[])].sort() : n.type;
  if (n.format && n.format !== 'email') out.format = n.format;
  if (n.enum) out.enum = n.enum;
  for (const k of ['minLength', 'maxLength', 'minimum'] as const) {
    if (n[k] !== undefined && n[k] !== -Number.MAX_SAFE_INTEGER) out[k] = n[k]; // o limite de inteiro seguro do Zod não é regra
  }
  if (n.required) out.required = [...(n.required as string[])].sort();
  if (n.properties) {
    out.properties = Object.fromEntries(
      Object.entries(n.properties as Json).map(([k, v]) => [k, norm(v, schemas)]),
    );
  }
  if (n.items && Object.keys(n.items as Json).length) out.items = norm(n.items, schemas);
  return out;
}

const fromZod = (schema: z.ZodType, io: 'input' | 'output') => {
  const js = z.toJSONSchema(schema, { io, unrepresentable: 'any' }) as Json;
  return norm(js, {});
};
const fromContract = (name: string) => norm({ $ref: `#/components/schemas/${name}` }, openapi.components.schemas);

// A API só valida o corpo que recebe (input) e só produz o que o contrato promete (output).
const cases: Array<[string, z.ZodType, 'input' | 'output']> = [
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
];

describe('contrato OpenAPI diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(fromContract(name)).toEqual(fromZod(schema, io));
  });
  it('o formato do login segue o contrato provisório da web (campos e obrigatórios)', () => {
    const login = openapi.components.schemas.LoginRequest as { required: string[]; properties: Json };
    expect([...login.required].sort()).toEqual(['client', 'email', 'password']);
    expect(Object.keys(login.properties).sort()).toEqual(['client', 'deviceId', 'deviceLabel', 'email', 'password']);
    const resp = openapi.components.schemas.LoginResponse as { required: string[] };
    expect([...resp.required].sort()).toEqual(['team', 'token', 'user']);
  });
});
