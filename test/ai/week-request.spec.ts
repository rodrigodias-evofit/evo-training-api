import { describe, expect, it } from 'vitest';
import { buildWeekRequest, type WeekAiInput } from '../../src/modules/ai/app/week-request.js';
import { WeekAiRequestSchema } from '../../src/modules/ai/contracts/week.js';
import { realId, weekInput } from './helpers.js';

describe('buildWeekRequest', () => {
  it('devolve só as chaves da lista fechada, mesmo com campo extra no objeto de entrada', () => {
    const dirty = { ...weekInput(), name: 'Pessoa Exemplo', email: 'pessoa@exemplo.test', birthDate: '1990-05-17', injuries: [{ region: 'knee' }] } as unknown as WeekAiInput;
    const { request } = buildWeekRequest(dirty);
    expect(Object.keys(request).sort()).toEqual(['allowed', 'baseWeek', 'daysPerWeek', 'equipment', 'intent', 'level', 'minutesPerSession', 'oneRmFor', 'phase', 'schemaVersion']);
    const text = JSON.stringify(request);
    for (const leak of ['Pessoa Exemplo', 'pessoa@exemplo.test', '1990-05-17', 'injuries', 'knee']) expect(text).not.toContain(leak);
    for (let i = 1; i <= 40; i++) expect(text).not.toContain(realId(i));
    expect(WeekAiRequestSchema.safeParse(request).success).toBe(true);
  });
  it('campo extra em item de allowed também não passa', () => {
    const input = weekInput();
    (input.allowed[0] as Record<string, unknown>).email = 'pessoa@exemplo.test';
    const { request } = buildWeekRequest(input);
    expect(Object.keys(request.allowed[0]!).sort()).toEqual(['equipment', 'id', 'kind', 'name', 'pattern']);
  });
  it('um pedido montado à mão com chave a mais não passa na forma fechada', () => {
    const { request } = buildWeekRequest(weekInput());
    expect(WeekAiRequestSchema.safeParse({ ...request, athleteName: 'Pessoa Exemplo' }).success).toBe(false);
    expect(WeekAiRequestSchema.safeParse({ ...request, allowed: [{ ...request.allowed[0]!, note: 'dor no joelho' }] }).success).toBe(false);
    expect(WeekAiRequestSchema.safeParse({ ...request, retryHints: ['texto livre da IA com espaço'] }).success).toBe(false);
  });
  it('carga em quilos na semana base chega como none', () => {
    const { request } = buildWeekRequest(
      weekInput({
        baseWeek: { days: [{ dayIndex: 1, focus: 'mixed', parts: 1, blocks: [{ part: 1, kind: 'strength', format: null, formatParams: { minutes: null, rounds: null, step: null, everyMin: null, times: null },
          items: [{ exercise: realId(1), sets: 3, reps: 5, perSide: false, durationSec: null, distanceM: null, calories: null, load: { kind: 'kg', value: 80 } }] }] }] },
      }),
    );
    expect(request.baseWeek!.days[0]!.blocks[0]!.items[0]!.load).toEqual({ kind: 'none', value: null });
    expect(JSON.stringify(request)).not.toContain('"kg"');
  });
});
