/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-017, critérios 11 e 19: o corpo montado valida no esquema e as contagens esperadas batem; `scheme` e `video_base_url`.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseEnv } from '../../src/platform/config/index.js';
import { buildPdfBody, schemeOf, type PdfBodyInput } from '../../src/modules/weeks/app/pdf-body.js';
import type { TreeDay, TreeItem } from '../../src/modules/weeks/domain/week.types.js';
import { TEST_AUTH_HMAC_KEY } from '../support/env.js';
import { buildBody, buildPdfWorld, contractSchema, customWeek, type CDay, type PdfWorld } from './support.js';

const BASE = { DATABASE_URL: 'postgresql://x', AUTH_HMAC_KEY: TEST_AUTH_HMAC_KEY };
let w: PdfWorld;
beforeAll(async () => { w = await buildPdfWorld('pdfpayload'); });
afterAll(async () => { await w?.close(); });

const count = (body: any) => {
  const pages = 2 + body.days.reduce((n: number, d: any) => n + d.pages.length, 0) + 2;
  const links = body.days.flatMap((d: any) => d.pages.flatMap((p: any) => p.blocks.flatMap((b: any) => b.rows))).filter((r: any) => r.video_query !== null).length;
  return { pages, links };
};

describe('corpo do provedor da semana (3 semanas de teste)', () => {
  it('semana simples, semana com dia em duas partes e semana com 7 dias: valida no esquema e expected.pages e expected.links batem com a contagem real', async () => {
    const [a, b, c] = w.ex;
    const simple: CDay[] = [
      { dayIndex: 1, title: 'Peito', blocks: [{ kind: 'warmup', items: [{ ex: a!, sets: 2, reps: 10 }] }, { kind: 'strength', format: 'amrap', params: { minutes: 12 }, description: 'Siga o ritmo', items: [{ ex: b!, sets: 3, reps: 8, loadKind: 'kg', loadValue: 40 }] }] },
    ];
    const twoParts: CDay[] = [
      { dayIndex: 1, parts: 2, blocks: [{ part: 1, kind: 'strength', items: [{ ex: a!, sets: 4, reps: 5 }] }, { part: 2, kind: 'accessory', items: [{ ex: b!, sets: 3, reps: 12, perSide: true }, { ex: c!, durationSec: 45 }] }] },
      { dayIndex: 3, blocks: [{ kind: 'metcon', format: 'emom', params: { minutes: 10 }, items: [{ ex: c!, distanceM: 400 }] }] },
    ];
    const full: CDay[] = [1, 2, 3, 4, 5, 6, 7].map((d) => ({ dayIndex: d, blocks: [{ kind: 'core', items: [{ ex: w.ex[d]!, sets: 3, reps: 10 }] }] }));
    const weeks = [await customWeek(w, '2034-01-02', simple), await customWeek(w, '2034-01-09', twoParts), await customWeek(w, '2034-01-16', full)];
    const expectedPages = [5, 7, 11]; // 2 + dias/partes + 2
    for (const [i, v] of weeks.entries()) {
      const { body, fileName } = await buildBody(w, v.versionId);
      const parsed = contractSchema.safeParse(body);
      expect(parsed.success, JSON.stringify(parsed.error?.issues.slice(0, 3))).toBe(true);
      expect(body.expected).toEqual(count(body));
      expect(body.expected.pages).toBe(expectedPages[i]);
      expect(fileName).toBe(body.file_name);
      expect(body.request_id).toBe('req-corpo');
      expect(body.kind).toBe('week');
    }
  });

  it('dia com 2 partes gera 2 páginas com "Parte 1" e "Parte 2"; dia com 1 parte tem part_label nulo', async () => {
    const [a, b] = w.ex;
    const v = await customWeek(w, '2034-01-23', [
      { dayIndex: 1, parts: 2, blocks: [{ part: 1, kind: 'strength', items: [{ ex: a! }] }, { part: 2, kind: 'accessory', items: [{ ex: b! }] }] },
      { dayIndex: 2, blocks: [{ kind: 'core', items: [{ ex: a! }] }] },
    ]);
    const { body } = await buildBody(w, v.versionId);
    expect(body.days[0].pages.map((p: any) => p.part_label)).toEqual(['Parte 1', 'Parte 2']);
    expect(body.days[1].pages.map((p: any) => p.part_label)).toEqual([null]);
    expect(body.days.map((d: any) => d.label)).toEqual(['Dia 1', 'Dia 2']);
    expect(body.days[1].title).toBe('Treino 2');
  });

  it('rótulos: tipo, formato com minutos, selo do aquecimento, intenção, fase, resumo, capa e tema', async () => {
    const [a] = w.ex;
    const v = await customWeek(w, '2034-02-06', [
      { dayIndex: 1, blocks: [
        { kind: 'warmup', items: [{ ex: a! }] },
        { kind: 'metcon', format: 'for_time', items: [{ ex: a! }] },
        { kind: 'metcon', title: 'Final', format: 'amrap', params: { minutes: 8 }, items: [{ ex: a! }] },
      ] },
    ], { intent: 'deload', phase: 'deload', summary: 'Subiu: 1\nlinha dois\n\nlinha três' });
    const { body } = await buildBody(w, v.versionId);
    const blocks = body.days[0].pages[0].blocks;
    expect(blocks.map((b: any) => [b.tag, b.name, b.badge, b.warmup])).toEqual([
      ['Aquecimento', 'Aquecimento', null, true], ['Condicionamento', 'Condicionamento', 'For time', false], ['Condicionamento', 'Final', 'AMRAP 8 min', false],
    ]);
    expect(body.index_page).toEqual({ summary: 'Alívio (deload)', cards: [{ title: 'Fase', text: 'Alívio (deload)' }, { title: 'Dias', text: '1 dias de treino' }], changes: ['Subiu: 1', 'linha dois', 'linha três'] });
    expect(body.cover.kicker).toMatch(/^Semana \d+$/);
    expect(body.cover.title).toBe('Plano de treino');
    expect(body.cover.period_label).toBe('06/02 a 12/02');
    expect(body.theme).toEqual({ team_name: w.A.name, accent_hex: '#1A73E8' });
    expect(body.tracking_page).toEqual({ title: 'Acompanhamento da semana', subhead: null, lines: 12 });
  });

  it('o aquecimento entra na conta de links e video_query é o do catálogo', async () => {
    const [a] = w.ex;
    const v = await customWeek(w, '2034-02-13', [{ dayIndex: 1, blocks: [{ kind: 'warmup', items: [{ ex: a! }, { ex: w.ex[1]! }] }] }]);
    const { body } = await buildBody(w, v.versionId);
    expect(body.expected.links).toBe(2);
    expect(body.days[0].pages[0].blocks[0].rows.map((r: any) => r.video_query)).toEqual(['ex a 00 execucao', 'ex a 01 execucao']);
  });

  it('marcas de 1RM: só os exercícios da semana com carga em % do 1RM, com data dd/MM/AAAA; sem marcas, rows vazio', async () => {
    const [a, b, c] = w.ex;
    await w.admin.query(
      "INSERT INTO athlete_marks (tenant_id, athlete_id, exercise_id, one_rm_kg, measured_on, source) VALUES ($1, $2, $3, 100, '2034-01-10', 'tested'), ($1, $2, $4, 60, '2034-01-11', 'tested')",
      [w.A.tenantId, w.A.athleteId, a, c],
    );
    const withPct = await customWeek(w, '2034-02-20', [{ dayIndex: 1, blocks: [{ kind: 'strength', items: [{ ex: a!, sets: 3, reps: 5, loadKind: 'pct_1rm', loadValue: 80 }, { ex: b!, sets: 3, reps: 5, loadKind: 'kg', loadValue: 30 }] }] }]);
    const { body } = await buildBody(w, withPct.versionId);
    expect(body.reference_page.columns).toEqual(['Exercício', 'Marca (kg)', 'Data']);
    expect(body.reference_page.rows).toEqual([[expect.stringContaining('ex_a_00'), '100', '10/01/2034']]); // c tem marca, mas não aparece na semana com %
    expect(body.days[0].pages[0].blocks[0].rows[0].scheme).toBe('3x5 · 80% do 1RM');
    expect(body.days[0].pages[0].blocks[0].rows[1].scheme).toBe('3x5 · 30 kg');
    const noPct = await customWeek(w, '2034-02-27', [{ dayIndex: 1, blocks: [{ kind: 'core', items: [{ ex: a! }] }] }]);
    expect((await buildBody(w, noPct.versionId)).body.reference_page.rows).toEqual([]);
  });

  it('video_base_url do corpo é a VIDEO_SEARCH_BASE_URL do ambiente', async () => {
    const v = await customWeek(w, '2034-03-06', [{ dayIndex: 1, blocks: [{ kind: 'core', items: [{ ex: w.ex[0]! }] }] }]);
    const { body } = await buildBody(w, v.versionId);
    expect(body.video_base_url).toBe('https://www.youtube.com/results?search_query=');
    expect(body.video_base_url).toBe(parseEnv(BASE).VIDEO_SEARCH_BASE_URL);
  });
});

describe('construtor puro', () => {
  const item = (over: Partial<TreeItem> = {}): TreeItem => ({
    id: 'i', position: 0, exerciseId: 'e1', sets: null, reps: null, perSide: false, durationSec: null, distanceM: null, calories: null, loadKind: 'none', loadValue: null, rpe: null,
    note: null, origin: 'coach', change: null, retestRecommended: false, ...over,
  });
  const day = (items: TreeItem[]): TreeDay => ({ dayIndex: 1, title: null, parts: 1, blocks: [{ id: 'b', part: 1, position: 0, kind: 'strength', title: null, format: null, formatParams: {}, description: null, items }] });
  const input = (items: TreeItem[], ex: Record<string, string>): PdfBodyInput => ({
    requestId: 'r', videoBaseUrl: 'https://v.exemplo.test/?q=', weekNo: 1, startDate: '2034-01-02', athleteName: 'Aluno Exemplo', team: { name: 'Equipe', accentHex: null }, intent: 'progredir', phase: 'base',
    changeSummary: null, days: [day(items)], exercises: new Map(Object.entries(ex).map(([id, q]) => [id, { namePt: `Nome ${id}`, videoQuery: q }])), marks: new Map(),
  });

  it('video_query inválido vira null e sai da conta de links', () => {
    const body = buildPdfBody(input([item({ exerciseId: 'e1' }), item({ exerciseId: 'e2', id: 'j', position: 1 }), item({ exerciseId: 'e3', id: 'k', position: 2 })], { e1: 'agachamento execucao', e2: 'Agachamento!! execucao', e3: 'sem sufixo' }));
    expect(body.days[0]!.pages[0]!.blocks[0]!.rows.map((r) => r.video_query)).toEqual(['agachamento execucao', null, null]);
    expect(body.expected.links).toBe(1);
    expect(contractSchema.safeParse(body).success).toBe(true);
  });

  it('scheme: as 5 partes cabem em 80; acima de 80 o provedor corta em 79 e põe "…" no fim', () => {
    const five = schemeOf(item({ sets: 10, reps: 12, perSide: true, durationSec: 3600, distanceM: 10000, calories: 500, loadKind: 'pct_1rm', loadValue: 105.5 }));
    expect(five).toBe('10x12 por lado · 3600 s · 10000 m · 500 cal · 105.5% do 1RM');
    expect(five!.length).toBeLessThanOrEqual(80);
    const long = schemeOf(item({ sets: 10, reps: 12, perSide: true, durationSec: 999999999999999900000, distanceM: 999999999999999900000, calories: 500, loadKind: 'kg', loadValue: 105 }))!;
    expect(long.length).toBe(80);
    expect(long.endsWith('…')).toBe(true);
    expect(schemeOf(item())).toBeNull();
  });

  it('a nota do item (note) nunca vai para o corpo: cond sai nulo (L-107)', () => {
    const body = buildPdfBody(input([item({ note: 'NOTA-SECRETA dói o joelho' })], { e1: 'agachamento execucao' }));
    expect(body.days[0]!.pages[0]!.blocks[0]!.rows[0]!.cond).toBeNull();
    expect(JSON.stringify(body)).not.toContain('NOTA-SECRETA');
  });

  it('emoji e ideograma saem do texto livre (L-100)', () => {
    const d = day([item()]);
    d.title = 'Treino 💪 forte 日本';
    const body = buildPdfBody({ ...input([item()], { e1: 'agachamento execucao' }), days: [d], athleteName: 'Aluno 😀 Exemplo' });
    expect(body.days[0]!.title).toBe('Treino forte');
    expect(body.cover.athlete_name).toBe('Aluno Exemplo');
  });
});

describe('video_base_url e o ambiente', () => {
  it('o ambiente recusa VIDEO_SEARCH_BASE_URL que não seja https e valor vazio cai no padrão https; o esquema do contrato recusa http', () => {
    expect(() => parseEnv({ ...BASE, VIDEO_SEARCH_BASE_URL: 'http://video.exemplo.test/?q=' })).toThrow();
    expect(parseEnv({ ...BASE, VIDEO_SEARCH_BASE_URL: '' }).VIDEO_SEARCH_BASE_URL.startsWith('https://')).toBe(true);
    const body = buildPdfBody({
      requestId: 'r', videoBaseUrl: 'http://video.exemplo.test/', weekNo: 1, startDate: '2034-01-02', athleteName: 'A', team: { name: 'E', accentHex: null }, intent: 'progredir', phase: 'base', changeSummary: null,
      days: [{ dayIndex: 1, title: null, parts: 1, blocks: [{ id: 'b', part: 1, position: 0, kind: 'core', title: null, format: null, formatParams: {}, description: null, items: [] }] }], exercises: new Map(), marks: new Map(),
    });
    expect(contractSchema.safeParse(body).success).toBe(false);
  });
});
