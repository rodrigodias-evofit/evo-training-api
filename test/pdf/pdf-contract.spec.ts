// HIST-ET-017, critério 2: o contrato é o mesmo nos dois repositórios, e o esquema equivalente em Zod aceita o exemplo e recusa campo de saúde.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildBody, buildPdfWorld, contractSchema, customWeek, type PdfWorld } from './support.js';

const mine = new URL('../../contract/pdf-render.v1.schema.json', import.meta.url);
const sibling = ['evo-training-pdf', 'evo-training-pdf-w016'].map((n) => new URL(`../../../${n}/contract/pdf-render.v1.schema.json`, import.meta.url)).find((u) => existsSync(u));
const sha = (u: URL) => createHash('sha256').update(readFileSync(u)).digest('hex');
const example = sibling ? new URL('examples/week-ok.json', sibling) : null;

let w: PdfWorld;
beforeAll(async () => { w = await buildPdfWorld('pdfcontract'); });
afterAll(async () => { await w?.close(); });

describe('contract/pdf-render.v1.schema.json', () => {
  it('o SHA-256 é igual ao do repositório irmão quando ele existe', ({ skip }) => {
    if (!sibling) return skip();
    expect(sha(mine)).toBe(sha(sibling));
  });
  it('o Zod equivalente aceita examples/week-ok.json e recusa o mesmo corpo com `injury`', ({ skip }) => {
    if (!example || !existsSync(example)) return skip();
    const ok = JSON.parse(readFileSync(example, 'utf8'));
    expect(contractSchema.safeParse(ok).success).toBe(true);
    expect(contractSchema.safeParse({ ...ok, injury: 'joelho' }).success).toBe(false);
    expect(contractSchema.safeParse({ ...ok, cover: { ...ok.cover, injury: 'x' } }).success).toBe(false);
  });
  it('o corpo montado pelo provedor é aceito, e o mesmo corpo com lesão, medida, refeição, foto ou consentimento é recusado', async () => {
    const v = await customWeek(w, '2039-01-03', [{ dayIndex: 1, blocks: [{ kind: 'core', items: [{ ex: w.ex[0]!, sets: 3, reps: 10 }] }] }]);
    const { body } = await buildBody(w, v.versionId);
    expect(contractSchema.safeParse(body).success).toBe(true);
    for (const k of ['injury', 'injuries', 'measure', 'meal', 'photo', 'consent']) expect(contractSchema.safeParse({ ...body, [k]: 'x' }).success, k).toBe(false);
    expect(contractSchema.safeParse({ ...body, video_base_url: 'http://exemplo.test/' }).success).toBe(false);
    expect(contractSchema.safeParse({ ...body, kind: 'wod' }).success).toBe(false);
  });
});
