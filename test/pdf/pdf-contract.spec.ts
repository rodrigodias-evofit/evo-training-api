// HIST-ET-017, critério 2: o contrato é o mesmo nos dois repositórios, e o esquema equivalente em Zod aceita o exemplo e recusa campo de saúde.
// HIST-ET-022, critério 6: a união por `kind`. O exemplo do WOD vale no ramo `wod` do esquema JSON e no Zod da API (`wodBodySchema`).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { wodBodySchema } from '../../src/modules/pdf/index.js';
import { buildBody, buildPdfWorld, contractSchema, customWeek, type PdfWorld } from './support.js';

const mine = new URL('../../contract/pdf-render.v1.schema.json', import.meta.url);
/** O repositório irmão que fala a mesma versão do contrato: o que já tem o exemplo do WOD (antes da junção, a pasta da HIST-ET-022). */
const siblingDir = ['evo-training-pdf', 'evo-training-pdf-w022']
  .map((n) => new URL(`../../../${n}/contract/`, import.meta.url))
  .find((u) => existsSync(new URL('examples/wod.json', u)) && existsSync(new URL('pdf-render.v1.schema.json', u)));
const sha = (u: URL) => createHash('sha256').update(readFileSync(u)).digest('hex');
const exampleOf = (name: string) => (siblingDir ? new URL(`examples/${name}`, siblingDir) : null);
const readJson = (u: URL) => JSON.parse(readFileSync(u, 'utf8'));

let w: PdfWorld;
beforeAll(async () => { w = await buildPdfWorld('pdfcontract'); });
afterAll(async () => { await w?.close(); });

describe('contract/pdf-render.v1.schema.json', () => {
  it('o SHA-256 é igual ao do repositório irmão quando ele existe', ({ skip }) => {
    if (!siblingDir) return skip();
    expect(sha(mine)).toBe(sha(new URL('pdf-render.v1.schema.json', siblingDir)));
  });
  it('o Zod equivalente aceita examples/week-ok.json e recusa o mesmo corpo com `injury`', ({ skip }) => {
    const example = exampleOf('week-ok.json');
    if (!example || !existsSync(example)) return skip();
    const ok = readJson(example);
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

describe('ramo wod do contrato (HIST-ET-022)', () => {
  /** Valida pelo esquema JSON e pelo Zod da API; os dois precisam dar a mesma resposta. */
  const both = (body: unknown): [boolean, boolean] => [contractSchema.safeParse(body).success, wodBodySchema.safeParse(body).success];

  it('examples/wod.json vale no esquema JSON e no Zod da API; a terceira linha não tem vídeo', ({ skip }) => {
    const example = exampleOf('wod.json');
    if (!example) return skip();
    const wod = readJson(example);
    expect(both(wod)).toEqual([true, true]);
    expect(wod.wod.blocks[0].rows[2].video_query).toBeNull();
    expect(wod.expected).toEqual({ pages: 1, links: 2 });
  });
  it('recusa nos dois lados: pages 4, campo de saúde, base http, base com aspas, espaço ou <, linha com campo a mais e video_query com &', ({ skip }) => {
    const example = exampleOf('wod.json');
    if (!example) return skip();
    const wod = readJson(example);
    const row0 = wod.wod.blocks[0].rows[0];
    const withRow = (row: unknown) => ({ ...wod, wod: { ...wod.wod, blocks: [{ ...wod.wod.blocks[0], rows: [row] }] } });
    const bad: Array<[string, unknown]> = [
      ['pages 4', { ...wod, expected: { pages: 4, links: 2 } }],
      ['injury', { ...wod, injury: 'joelho' }],
      ['photo no wod', { ...wod, wod: { ...wod.wod, photo: 'x' } }],
      ['consent', { ...wod, consent: true }],
      ['http', { ...wod, video_base_url: 'http://www.youtube.com/results?search_query=' }],
      ['aspas', { ...wod, video_base_url: 'https://exemplo.test/"x' }],
      ['espaço', { ...wod, video_base_url: 'https://exemplo.test/ x' }],
      ['menor', { ...wod, video_base_url: 'https://exemplo.test/<x' }],
      ['linha com nota', withRow({ ...row0, note: 'Dor no joelho' })],
      ['video_query com &', withRow({ ...row0, video_query: 'wall & ball execucao' })],
      ['video_query com entidade', withRow({ ...row0, video_query: 'wall&amp;ball execucao' })],
      ['nome vazio', withRow({ ...row0, name: '' })],
    ];
    for (const [label, body] of bad) expect(both(body), label).toEqual([false, false]);
  });
  it('aceita nos dois lados: video_query nulo e cor nula', ({ skip }) => {
    const example = exampleOf('wod.json');
    if (!example) return skip();
    const wod = readJson(example);
    expect(both({ ...wod, theme: { ...wod.theme, accent_hex: null } })).toEqual([true, true]);
    const noVideo = { ...wod, expected: { pages: 1, links: 0 }, wod: { ...wod.wod, blocks: [{ ...wod.wod.blocks[0], rows: wod.wod.blocks[0].rows.map((r: object) => ({ ...r, video_query: null })) }] } };
    expect(both(noVideo)).toEqual([true, true]);
  });
  it('a semana não passa pelo Zod do WOD, e o WOD não passa como semana', ({ skip }) => {
    const week = exampleOf('week-ok.json');
    const wodFile = exampleOf('wod.json');
    if (!week || !wodFile) return skip();
    const ok = readJson(week);
    expect(wodBodySchema.safeParse(ok).success).toBe(false);
    expect(contractSchema.safeParse({ ...readJson(wodFile), kind: 'week' }).success).toBe(false);
  });
});
