// Ajuda dos testes de contrato: reduz um esquema JSON ao que importa e compara Zod com contract/openapi.json.
import { readFileSync } from 'node:fs';
import { z } from 'zod';

export type Json = Record<string, unknown>;
export const openapi = JSON.parse(readFileSync(new URL('../../contract/openapi.json', import.meta.url), 'utf8')) as {
  paths: Record<string, Record<string, Json>>;
  components: { schemas: Record<string, Json> };
};

const SAFE = Number.MAX_SAFE_INTEGER;

/** Reduz um esquema JSON ao que importa para quem gera tipos: tipo, obrigatórios, campos, enum, limites, padrão. */
export function norm(node: unknown, schemas: Record<string, Json>): unknown {
  if (node === null || typeof node !== 'object') return node;
  let n = node as Json;
  if (typeof n.$ref === 'string') n = schemas[(n.$ref as string).split('/').pop()!]!;
  if (Array.isArray(n.anyOf)) {
    const rest = (n.anyOf as Json[]).filter((x) => x.type !== 'null');
    if (rest.length === 1 && rest.length !== n.anyOf.length) {
      const inner = norm(rest[0], schemas) as Json;
      // O contrato lista `null` também no enum; sem isso, o tipo gerado na web e no aplicativo não aceita nulo.
      return { ...inner, type: [inner.type as string, 'null'].sort(), ...(inner.enum ? { enum: [...(inner.enum as unknown[]), null] } : {}) };
    }
  }
  const out: Json = {};
  if (n.type !== undefined) out.type = Array.isArray(n.type) ? [...(n.type as string[])].sort() : n.type;
  if (n.format && n.format !== 'email') out.format = n.format;
  if (n.enum) out.enum = n.enum;
  for (const k of ['minLength', 'maxLength', 'minimum', 'maximum', 'pattern'] as const) {
    const v = n[k];
    if (k === 'pattern' && n.format) continue; // o padrão que o Zod escreve para uuid e datas já está no format
    if (v !== undefined && v !== -SAFE && v !== SAFE) out[k] = v; // o limite de inteiro seguro do Zod não é regra
  }
  if (n.required) out.required = [...(n.required as string[])].sort();
  if (n.properties) {
    out.properties = Object.fromEntries(Object.entries(n.properties as Json).map(([k, v]) => [k, norm(v, schemas)]));
  }
  if (n.items && Object.keys(n.items as Json).length) out.items = norm(n.items, schemas);
  return out;
}

export const fromZod = (schema: z.ZodType, io: 'input' | 'output') =>
  norm(z.toJSONSchema(schema, { io, unrepresentable: 'any' }) as Json, {});
export const fromContract = (name: string) => norm({ $ref: `#/components/schemas/${name}` }, openapi.components.schemas);

export type ContractCase = [name: string, schema: z.ZodType, io: 'input' | 'output'];

/** Parâmetros `in: query` ou `in: path` de uma operação, no mesmo formato que o Zod produz para um objeto. */
export function paramsFromContract(path: string, method: string, where: 'query' | 'path'): unknown {
  const params = ((openapi.paths[path]?.[method]?.parameters ?? []) as Json[]).filter((p) => p.in === where);
  const required = params.filter((p) => p.required).map((p) => p.name);
  return norm(
    {
      type: 'object',
      ...(required.length ? { required } : {}),
      properties: Object.fromEntries(params.map((p) => [p.name, p.schema])),
    },
    openapi.components.schemas,
  );
}
