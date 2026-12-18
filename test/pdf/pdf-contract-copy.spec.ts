import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// A cópia do contrato do PDF é byte a byte a do repositório do serviço (HIST-ET-017, critério 2; HIST-ET-022, critério 6, L-107).
const file = new URL('../../contract/pdf-render.v1.schema.json', import.meta.url);
const sha = (u: URL) => createHash('sha256').update(readFileSync(u)).digest('hex');
/** O repositório irmão que fala a mesma versão do contrato: o que já tem o exemplo do WOD (antes da junção, a pasta da HIST-ET-022). */
const sibling = ['evo-training-pdf', 'evo-training-pdf-w022']
  .map((n) => new URL(`../../../${n}/contract/`, import.meta.url))
  .find((u) => existsSync(new URL('examples/wod.json', u)) && existsSync(new URL('pdf-render.v1.schema.json', u)));

interface Branch { additionalProperties: boolean; properties: Record<string, unknown>; required: string[] }
const healthKey = /injur|lesao|measure|meal|photo|consent|health|medida/i;

describe('contract/pdf-render.v1.schema.json', () => {
  const s = JSON.parse(readFileSync(file, 'utf8')) as { $id: string; oneOf: Array<{ $ref: string }>; $defs: Record<string, Branch> };

  it('é o contrato pdf-render.v1 com união por kind (week e wod)', () => {
    expect(s.$id).toBe('pdf-render.v1');
    expect(s.oneOf).toEqual([{ $ref: '#/$defs/week' }, { $ref: '#/$defs/wod' }]);
  });
  it('os dois ramos recusam campo a mais e não têm campo de saúde', () => {
    for (const k of ['week', 'wod']) {
      const b = s.$defs[k]!;
      expect(b.additionalProperties, k).toBe(false);
      expect(Object.keys(b.properties).filter((p) => healthKey.test(p)), k).toEqual([]);
    }
    for (const k of ['schema_version', 'request_id', 'kind', 'file_name', 'video_base_url', 'expected', 'theme', 'cover', 'index_page', 'days', 'reference_page', 'tracking_page']) {
      expect(s.$defs.week!.required).toContain(k);
    }
    for (const k of ['schema_version', 'request_id', 'kind', 'locale', 'file_name', 'video_base_url', 'expected', 'theme', 'wod']) expect(s.$defs.wod!.required).toContain(k);
  });
  it('a base do vídeo é uma definição só, usada pelos dois ramos (L-70)', () => {
    const raw = readFileSync(file, 'utf8');
    expect(raw.match(/\^https:\/\//g)).toHaveLength(1);
    expect(s.$defs.week!.properties.video_base_url).toEqual({ $ref: '#/$defs/video_base_url' });
    expect(s.$defs.wod!.properties.video_base_url).toEqual({ $ref: '#/$defs/video_base_url' });
  });
  it('o hash é igual ao do repositório irmão', ({ skip }) => {
    if (!sibling) return skip();
    expect(sha(file)).toBe(sha(new URL('pdf-render.v1.schema.json', sibling)));
  });
  it('o hash esperado desta versão (L-107)', () => {
    expect(sha(file)).toBe('8ee1e265bc6b016337d1cd63e6687c4aac41df1006f5bb2b58f62d44a0c24065');
  });
});
