import { describe, expect, it } from 'vitest';
import { BLOCK_KINDS, FORMAT_CODES, INTENTS } from '../../src/method/index.js';
import { acceptWeekDraft } from '../../src/modules/ai/app/accept-week-draft.js';
import { ExerciseAliases } from '../../src/modules/ai/contracts/exercise-aliases.js';
import { WEEK_SYSTEM_PROMPT } from '../../src/modules/ai/infra/chat-body.js';
import { BlockKindSchema, FormatSchema, IntentSchema, WeekDraftSchema } from '../../src/modules/ai/contracts/week.js';

const block = (over: Record<string, unknown> = {}) => ({
  part: 1, kind: 'skill', format: 'n_rounds', formatParams: { minutes: null, rounds: 5, step: null, everyMin: null, times: null },
  items: [{ exercise: 'e1', sets: null, reps: 5, perSide: false, durationSec: null, distanceM: null, calories: null, load: { kind: 'none', value: null }, change: null }],
  ...over,
});
const week = (b: unknown, dayIndex = 1) => ({ schemaVersion: 1, days: [{ dayIndex, focus: 'mixed', parts: 1, blocks: [b] }] });
const accept = (raw: unknown) => acceptWeekDraft(raw, { aliases: ExerciseAliases.from(['real-1']), base: [], validate: () => [] });

describe('vocabulário único (L-36)', () => {
  it('as listas do contrato da IA são as de src/method', () => {
    expect([...BlockKindSchema.options]).toEqual([...BLOCK_KINDS]);
    expect([...FormatSchema.options]).toEqual([...FORMAT_CODES]);
    expect([...IntentSchema.options]).toEqual([...INTENTS]);
  });
  it('bloco skill e formato n_rounds passam; rounds_for_time e emom_ascending não', () => {
    expect(WeekDraftSchema.safeParse(week(block())).success).toBe(true);
    expect(WeekDraftSchema.safeParse(week(block({ format: 'rounds_for_time' }))).success).toBe(false);
    expect(WeekDraftSchema.safeParse(week(block({ format: 'emom_ascending' }))).success).toBe(false);
  });
  it('dayIndex 0 e part 3 são rejeitados pelo aceite', () => {
    const r0 = accept(week(block(), 0));
    expect(r0.ok).toBe(false);
    expect(!r0.ok && r0.reasons).toContain('DAY_INDEX:0');
    const r3 = accept(week(block({ part: 3 })));
    expect(!r3.ok && r3.reasons).toContain('PART:1:3');
  });
  it.each([
    ['intervals', { everyMin: 3, times: 5 }, true], ['intervals', { everyMin: 3 }, false], ['intervals', { everyMin: 16, times: 5 }, false],
    ['death_by', { step: 2 }, true], ['death_by', {}, false], ['amrap', { minutes: 12 }, true], ['amrap', {}, false], ['tabata', {}, true], [null, {}, true],
  ])('formato %s com %j: aceito = %s (o motor exige o parâmetro e a faixa)', (format, params, ok) => {
    const r = accept(week(block({ format, formatParams: { minutes: null, rounds: null, step: null, everyMin: null, times: null, ...params } })));
    expect(r.ok).toBe(ok);
    if (!r.ok) expect(r.reasons).toEqual([`FORMAT_PARAMS:1:${format}`]);
  });
  it('a instrução enviada à IA cita todo formato do motor e todo parâmetro do esquema', () => {
    for (const f of FORMAT_CODES) expect(WEEK_SYSTEM_PROMPT).toContain(f);
    for (const k of ['minutes', 'rounds', 'step', 'everyMin', 'times']) expect(WEEK_SYSTEM_PROMPT).toContain(`"${k}"`);
  });
  it('chave a mais na resposta reprova (esquema fechado)', () => {
    const w = week(block());
    (w.days[0] as Record<string, unknown>).nota = 'texto livre da IA';
    const r = accept(w);
    expect(r).toEqual({ ok: false, reasons: ['SCHEMA'] });
  });
});
