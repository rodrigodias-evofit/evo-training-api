import { z } from 'zod';

// Palavras-chave que o modo estrito do fornecedor não aceita. A validação completa é do Zod, depois da resposta.
const DROP = new Set(['$schema', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'pattern', 'maxLength', 'minLength', 'minItems', 'maxItems', 'format', 'default', 'multipleOf']);

export function toStrictSchema(schema: z.ZodType): Record<string, unknown> {
  const walk = (n: unknown): unknown => {
    if (Array.isArray(n)) return n.map(walk);
    if (n === null || typeof n !== 'object') return n;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(n as Record<string, unknown>)) if (!DROP.has(k)) out[k] = walk(v);
    if (out.type === 'object' && out.properties) {
      out.required = Object.keys(out.properties as object); // todo campo obrigatório; opcional já vem como anyOf [tipo, null]
      out.additionalProperties = false;
    }
    return out;
  };
  return walk(z.toJSONSchema(schema, { target: 'draft-7', io: 'output', reused: 'inline' })) as Record<string, unknown>;
}
