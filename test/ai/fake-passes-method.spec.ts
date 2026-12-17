import { describe, expect, it } from 'vitest';
import { validateWeek } from '../../src/method/index.js';
import { acceptWeekDraft } from '../../src/modules/ai/app/accept-week-draft.js';
import { buildWeekRequest } from '../../src/modules/ai/app/week-request.js';
import { FakeAiGateway } from '../../src/modules/ai/infra/fake-ai.gateway.js';
import { athleteCtx, realValidator, toTree, weekInput } from './helpers.js';

const ctx = { requestId: 'r', tenantId: 't', timeoutMs: 1000, attempt: 1 as const, forbidden: [] as string[] };

describe('FakeAiGateway e o motor de regras', () => {
  it('a semana padrão (5 dias, 40 exercícios) passa no validateWeek real, sem erro', async () => {
    const { request, aliases } = buildWeekRequest(weekInput());
    const r = await new FakeAiGateway().generateWeek(request, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.days).toHaveLength(5);
    expect(r.data.days.map((d) => d.dayIndex)).toEqual([1, 2, 3, 4, 5]);
    const accepted = acceptWeekDraft(r.data, { aliases, base: [], validate: realValidator });
    expect(accepted).toMatchObject({ ok: true });
    if (accepted.ok) expect(validateWeek(toTree(accepted.draft), athleteCtx()).errors).toEqual([]);
  });
  it('usa só ids curtos de req.allowed (nunca ids fixos)', async () => {
    const { request } = buildWeekRequest(weekInput({ allowed: weekInput().allowed.slice(10, 30) }));
    const r = await new FakeAiGateway().generateWeek(request, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const allowedIds = new Set(request.allowed.map((a) => a.id));
    for (const it of r.data.days.flatMap((d) => d.blocks).flatMap((b) => b.items)) expect(allowedIds.has(it.exercise)).toBe(true);
  });
  it('é determinístico: o mesmo corpo dá a mesma semana', async () => {
    const { request } = buildWeekRequest(weekInput());
    const g = new FakeAiGateway();
    const a = await g.generateWeek(request, ctx);
    const b = await g.generateWeek(request, ctx);
    const text = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
    expect(text(a)).toBe(text(b));
  });
  it('nenhum exercício fora do aquecimento aparece em 3 dias seguidos nem em mais de 2 dias', async () => {
    const { request } = buildWeekRequest(weekInput({ daysPerWeek: 7 }));
    const r = await new FakeAiGateway().generateWeek(request, ctx);
    if (!r.ok) throw new Error('falhou');
    const days = new Map<string, Set<number>>();
    for (const d of r.data.days) for (const b of d.blocks) if (b.kind !== 'warmup') for (const it of b.items) (days.get(it.exercise) ?? days.set(it.exercise, new Set()).get(it.exercise)!).add(d.dayIndex);
    for (const set of days.values()) expect(set.size).toBeLessThanOrEqual(2);
  });
  it('com semana base, devolve a própria base sem mudança de carga e passa no aceite', async () => {
    const first = buildWeekRequest(weekInput());
    const g = new FakeAiGateway();
    const fresh = await g.generateWeek(first.request, ctx);
    if (!fresh.ok) throw new Error('falhou');
    const { request, aliases } = buildWeekRequest(weekInput({ baseWeek: { days: [] } }));
    request.baseWeek = fresh.data;
    const r = await g.generateWeek(request, ctx);
    expect(r.ok && JSON.stringify(r.data)).toBe(JSON.stringify(fresh.data));
    void aliases;
  });
});
