import { describe, expect, it } from 'vitest';
import { ExerciseAliases } from '../../src/modules/ai/contracts/exercise-aliases.js';
import { acceptWeekDraft } from '../../src/modules/ai/app/accept-week-draft.js';
import { buildWeekRequest } from '../../src/modules/ai/app/week-request.js';
import { fakeWeek } from '../../src/modules/ai/infra/fake-ai.gateway.js';
import { realId, weekInput } from './helpers.js';

const withSlug = () => weekInput({ allowed: weekInput().allowed.map((a, i) => ({ ...a, name: `Nome ${i}` })) });

describe('ids curtos (L-39)', () => {
  it('numera e1..eN na ordem de entrada e ignora repetido', () => {
    const a = ExerciseAliases.from(['u-b', 'u-a', 'u-b', 'u-c']);
    expect(a.toShort('u-b')).toBe('e1');
    expect(a.toShort('u-a')).toBe('e2');
    expect(a.toShort('u-c')).toBe('e3');
    expect(a.toReal('e3')).toBe('u-c');
    expect(a.toReal('e99')).toBeNull();
    expect([...a.shortIds()]).toEqual(['e1', 'e2', 'e3']);
  });
  it('o JSON do pedido não contém id real nem slug', () => {
    const { request } = buildWeekRequest(withSlug());
    const text = JSON.stringify(request);
    for (let i = 1; i <= 40; i++) expect(text).not.toContain(realId(i));
    expect(text).toContain('"id":"e3"');
  });
  it('resposta com e3 volta traduzida para o id real de e3', () => {
    const { request, aliases } = buildWeekRequest(withSlug());
    const r = acceptWeekDraft(fakeWeek(request), { aliases, base: [], validate: () => [] });
    expect(r.ok).toBe(true);
    if (r.ok) {
      const ids = r.draft.days.flatMap((d) => d.blocks).flatMap((b) => b.items).map((i) => i.exercise);
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) expect(id).toMatch(/^0190a1b2-/);
      expect(ids).toContain(realId(3));
    }
  });
  it.each([['e99'], ['back-squat'], ['0190a1b2-c3d4-7e5f-8a9b-000000000003']])('resposta com o código %s reprova a resposta inteira', (code) => {
    const { request, aliases } = buildWeekRequest(withSlug());
    const w = fakeWeek(request);
    w.days[2]!.blocks[1]!.items[0]!.exercise = code;
    const r = acceptWeekDraft(w, { aliases, base: [], validate: () => [] });
    expect(r).toEqual({ ok: false, reasons: [`FORBIDDEN_EXERCISE:${code}`] });
  });
  it('código desconhecido com texto livre vira INVALID, nunca eco do texto da IA', () => {
    const { request, aliases } = buildWeekRequest(withSlug());
    const w = fakeWeek(request);
    w.days[0]!.blocks[1]!.items[0]!.exercise = 'joao@exemplo.test mandou isto';
    const r = acceptWeekDraft(w, { aliases, base: [], validate: () => [] });
    expect(r).toEqual({ ok: false, reasons: ['FORBIDDEN_EXERCISE:INVALID'] });
  });
  it('a mesma tradução vale para baseWeek, oneRmFor e change', () => {
    const { request, aliases } = buildWeekRequest(
      weekInput({
        oneRmFor: [realId(2), realId(500)],
        baseWeek: {
          days: [{ dayIndex: 1, focus: 'mixed', parts: 1, blocks: [{ part: 1, kind: 'strength', format: null, formatParams: { minutes: null, rounds: null, step: null, everyMin: null, times: null },
            items: [{ exercise: realId(2), sets: 4, reps: 5, perSide: false, durationSec: null, distanceM: null, calories: null, load: { kind: 'pct_1rm', value: 70 } }] }] }],
        },
      }),
    );
    expect(request.oneRmFor).toEqual(['e2']); // id fora da lista permitida some
    expect(request.baseWeek!.days[0]!.blocks[0]!.items[0]!.exercise).toBe('e2');
    const w = { schemaVersion: 1 as const, days: [{ dayIndex: 1, focus: 'mixed' as const, parts: 1, blocks: [{ ...request.baseWeek!.days[0]!.blocks[0]!, items: [{ ...request.baseWeek!.days[0]!.blocks[0]!.items[0]!, load: { kind: 'pct_1rm' as const, value: 72 }, change: { field: 'pct_1rm' as const, from: 70, to: 72 } }] }] }] };
    const r = acceptWeekDraft(w, { aliases, base: [{ dayIndex: 1, blockKind: 'strength', exercise: 'e2', loadKind: 'pct_1rm', loadValue: 70 }], validate: () => [] });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.draft.days[0]!.blocks[0]!.items[0]!.exercise).toBe(realId(2));
  });
});
