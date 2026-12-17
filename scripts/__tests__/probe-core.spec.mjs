// Critério 17: tetos da sonda checados ANTES da chamada; custo desconhecido conta a estimativa; pickModel aplica os três limites.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HARD_MAX_CALLS, HARD_MAX_USD, draftToTree, fixtureToInput, formatTable, pickModel, runProbe, summarize } from '../lib/probe-core.mjs';

const ok = (costUsd, latencyMs = 1000, approved = true) => async () => ({ ok: true, approved, costUsd, latencyMs });
const counting = (f) => { const c = { n: 0 }; return { c, fn: async (a) => { c.n++; return f(a); } }; };

describe('runProbe', () => {
  it('custo falso de US$ 0,50: 4 chamadas e para por max_usd (o teto vale antes da chamada)', async () => {
    const { c, fn } = counting(ok(0.5));
    const r = await runProbe({ models: ['a', 'b', 'c', 'd'], callsPerModel: 5, callOnce: fn });
    expect(r).toMatchObject({ calls: 4, stoppedBy: 'max_usd' });
    expect(c.n).toBe(4); // nenhuma chamada a mais depois de estourar
    expect(r.spentUsd).toBeLessThanOrEqual(HARD_MAX_USD);
  });
  it('custo de US$ 0,01: 20 chamadas e para por max_calls', async () => {
    const { c, fn } = counting(ok(0.01));
    const r = await runProbe({ models: ['a', 'b', 'c', 'd'], callsPerModel: 10, callOnce: fn });
    expect(r).toMatchObject({ calls: 20, stoppedBy: 'max_calls' });
    expect(c.n).toBe(20);
  });
  it('--max-calls 99 e --max-usd 99 não passam dos tetos fixos', async () => {
    const { c, fn } = counting(ok(0.001));
    const r = await runProbe({ models: ['a'], callsPerModel: 50, maxCalls: 99, maxUsd: 99, callOnce: fn });
    expect(c.n).toBe(HARD_MAX_CALLS);
    expect(r.stoppedBy).toBe('max_calls');
  });
  it('as opções só reduzem os tetos', async () => {
    const { c, fn } = counting(ok(0.01));
    expect((await runProbe({ models: ['a'], callsPerModel: 50, maxCalls: 3, callOnce: fn })).calls).toBe(3);
    expect(c.n).toBe(3);
    const r2 = await runProbe({ models: ['a'], callsPerModel: 50, maxUsd: 0.35, estimateUsd: 0.1, callOnce: ok(0.1) });
    expect(r2).toMatchObject({ calls: 3, stoppedBy: 'max_usd' });
  });
  it('custo desconhecido conta a estimativa (e o resultado diz que o custo não é conhecido)', async () => {
    const { c, fn } = counting(ok(null));
    const r = await runProbe({ models: ['a'], callsPerModel: 50, estimateUsd: 0.15, callOnce: fn });
    expect(c.n).toBe(13); // 13 x 0,15 = 1,95; a 14ª passaria de US$ 2
    expect(r.stoppedBy).toBe('max_usd');
    expect(r.results.every((x) => x.costKnown === false)).toBe(true);
    expect(r.spentUsd).toBeCloseTo(1.95, 5);
  });
  it('a estimativa de uma chamada que ainda não aconteceu já conta (teto antes, não depois)', async () => {
    const r = await runProbe({ models: ['a'], callsPerModel: 5, maxUsd: 0.1, estimateUsd: 0.15, callOnce: ok(0.01) });
    expect(r.calls).toBe(0);
    expect(r.stoppedBy).toBe('max_usd');
  });
  it('percorre os modelos na ordem e termina com done quando cabe', async () => {
    const seen = [];
    const r = await runProbe({ models: ['a', 'b'], callsPerModel: 2, callOnce: async ({ model, index }) => { seen.push(`${model}${index}`); return { ok: true, approved: true, costUsd: 0.01, latencyMs: 5 }; } });
    expect(seen).toEqual(['a0', 'a1', 'b0', 'b1']);
    expect(r.stoppedBy).toBe('done');
  });
  it('interrupção (SIGINT) devolve o parcial', async () => {
    let n = 0;
    const r = await runProbe({ models: ['a'], callsPerModel: 10, callOnce: ok(0.01), shouldStop: () => n++ >= 2 });
    expect(r).toMatchObject({ calls: 2, stoppedBy: 'interrupted' });
  });
});

describe('summarize e pickModel', () => {
  const mk = (model, n, approved, lat, cost) => Array.from({ length: n }, (_, i) => ({ model, ok: true, approved: i < approved, latencyMs: lat + i, costUsd: cost }));
  const results = [...mk('rapido-barato', 5, 4, 10000, 0.05), ...mk('lento', 5, 5, 70000, 0.05), ...mk('caro', 5, 5, 8000, 0.4), ...mk('reprova', 5, 2, 5000, 0.01), ...mk('empate', 5, 4, 10000, 0.02)];
  const s = summarize(results);
  it('calcula n, taxa, p50, p95 e custos por modelo', () => {
    const a = s.find((x) => x.model === 'rapido-barato');
    expect(a).toMatchObject({ n: 5, approvedRate: 0.8, p50: 10002, p95: 10004 });
    expect(a.avgUsd).toBeCloseTo(0.05, 6);
    expect(a.totalUsd).toBeCloseTo(0.25, 6);
    expect(formatTable(s)).toContain('rapido-barato');
  });
  it('aplica os três limites: aprovação, p95 e custo médio', () => {
    const chosen = pickModel(s);
    expect(['rapido-barato', 'empate']).toContain(chosen);
    expect(chosen).not.toBe('lento'); // p95 acima de 60 s
    expect(chosen).not.toBe('caro'); // custo médio acima de US$ 0,15
    expect(chosen).not.toBe('reprova'); // aprovação abaixo de 80%
  });
  it('empate de p95: o de menor custo médio', () => {
    expect(pickModel(s)).toBe('empate');
  });
  it('nenhum cumpre: null; limites podem ser trocados', () => {
    expect(pickModel(s, { minApproval: 1.01 })).toBeNull();
    expect(pickModel([])).toBeNull();
    expect(pickModel(s, { maxAvgUsd: 1, maxP95Ms: 100000, minApproval: 1 })).toBe('caro');
  });
  it('custo desconhecido entra com a estimativa na média', () => {
    const [x] = summarize([{ model: 'm', ok: true, approved: true, costUsd: null, latencyMs: 1 }], { estimateUsd: 0.2 });
    expect(x.avgUsd).toBeCloseTo(0.2, 6);
  });
});

describe('fixture da sonda', () => {
  const fx = JSON.parse(readFileSync(new URL('../fixtures/ai-probe.json', import.meta.url), 'utf8'));
  it('é um aluno fictício: intermediário, 5 dias, 60 minutos, 12 marcas, 40 exercícios, intenção progredir e fase progressao', () => {
    expect(fx).toMatchObject({ level: 'intermediate', daysPerWeek: 5, minutesPerSession: 60, intent: 'progredir', phase: 'progressao' });
    expect(Object.keys(fx.marks)).toHaveLength(12);
    expect(fx.exercises).toHaveLength(40);
  });
  it('não tem nome, e-mail, telefone nem data', () => {
    const text = JSON.stringify(fx).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'ID'); // os ids fictícios têm forma de uuid
    expect(text).not.toMatch(/@/);
    expect(text).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/);
    expect(text).not.toMatch(/\d{8,}/);
    expect(Object.keys(fx).sort()).toEqual(['_nota', 'baseWeek', 'equipment', 'exercises', 'intent', 'level', 'marks', 'minutesPerSession', 'phase', 'daysPerWeek'].sort());
  });
  it('vira o argumento do pedido e a semana base vira árvore', () => {
    const input = fixtureToInput(fx);
    expect(input.allowed).toHaveLength(40);
    expect(input.oneRmFor).toHaveLength(12);
    const tree = draftToTree(fx.baseWeek, fx.exercises);
    expect(tree.days).toHaveLength(5);
    expect(tree.days[0].items[0].exercise.code).toBe(fx.exercises[35 + 1].id);
  });
});
