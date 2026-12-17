import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// A cópia do contrato do PDF é byte a byte a do repositório do serviço (HIST-ET-017, critério 2).
const file = new URL('../../contract/pdf-render.v1.schema.json', import.meta.url);
const sha = (u: URL) => createHash('sha256').update(readFileSync(u)).digest('hex');
const sibling = ['evo-training-pdf', 'evo-training-pdf-w016'].map((n) => new URL(`../../../${n}/contract/pdf-render.v1.schema.json`, import.meta.url)).find((u) => existsSync(u));

describe('contract/pdf-render.v1.schema.json', () => {
  it('é um esquema JSON do contrato pdf-render.v1 que recusa campo a mais e não tem campo de saúde', () => {
    const s = JSON.parse(readFileSync(file, 'utf8')) as { $id: string; additionalProperties: boolean; properties: Record<string, unknown>; required: string[] };
    expect(s.$id).toBe('pdf-render.v1');
    expect(s.additionalProperties).toBe(false);
    expect(Object.keys(s.properties).filter((k) => /injur|lesao|measure|meal|photo|consent|health|medida/i.test(k))).toEqual([]);
    for (const k of ['schema_version', 'request_id', 'kind', 'file_name', 'video_base_url', 'expected', 'theme', 'cover', 'index_page', 'days', 'reference_page', 'tracking_page']) expect(s.required).toContain(k);
  });
  it('o hash é igual ao do repositório irmão', ({ skip }) => {
    if (!sibling) return skip();
    expect(sha(file)).toBe(sha(sibling));
  });
  it('o hash esperado desta versão', () => {
    expect(sha(file)).toBe('708e0791210aea028f25cfaad76c268df0898773f953783fec2584abd5a838b0');
  });
});
