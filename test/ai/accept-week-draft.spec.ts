import { describe, expect, it } from 'vitest';
import { acceptWeekDraft, type BaseItem } from '../../src/modules/ai/app/accept-week-draft.js';
import { ExerciseAliases } from '../../src/modules/ai/contracts/exercise-aliases.js';
import type { WeekDraft } from '../../src/modules/ai/contracts/week.js';

const aliases = ExerciseAliases.from(['real-a', 'real-b', 'real-c']);
const noParams = { minutes: null, rounds: null, step: null, everyMin: null, times: null };
const item = (exercise: string, load = { kind: 'pct_1rm' as 'none' | 'pct_1rm' | 'rpe', value: 70 as number | null }, change: WeekDraft['days'][number]['blocks'][number]['items'][number]['change'] = null) => ({
  exercise, sets: 4, reps: 5, perSide: false, durationSec: null, distanceM: null, calories: null, load, change,
});
const day = (dayIndex: number, items: ReturnType<typeof item>[], kind: 'strength' | 'metcon' = 'strength') => ({
  dayIndex, focus: 'mixed' as const, parts: 1, blocks: [{ part: 1, kind, format: null, formatParams: noParams, items }],
});
const week = (...days: ReturnType<typeof day>[]): WeekDraft => ({ schemaVersion: 1, days });
const base: BaseItem[] = [{ dayIndex: 1, blockKind: 'strength', exercise: 'e1', loadKind: 'pct_1rm', loadValue: 70 }];
const run = (raw: unknown, over: Partial<{ base: BaseItem[]; validate: (d: WeekDraft) => string[] }> = {}) =>
  acceptWeekDraft(raw, { aliases, base: over.base ?? base, validate: over.validate ?? (() => []) });

describe('acceptWeekDraft', () => {
  it('aceita carga igual à base e devolve ids reais', () => {
    const r = run(week(day(1, [item('e1'), item('e2')])));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.draft.days[0]!.blocks[0]!.items.map((i) => i.exercise)).toEqual(['real-a', 'real-b']);
  });
  it('aceita carga alterada com change correto', () => {
    const r = run(week(day(1, [item('e1', { kind: 'pct_1rm', value: 72 }, { field: 'pct_1rm', from: 70, to: 72 })])));
    expect(r.ok).toBe(true);
  });
  it('reprova carga alterada sem change', () => {
    expect(run(week(day(1, [item('e1', { kind: 'pct_1rm', value: 72 })])))).toEqual({ ok: false, reasons: ['UNMARKED_CHANGE:1:strength:e1'] });
  });
  it('reprova change.from diferente da base', () => {
    const r = run(week(day(1, [item('e1', { kind: 'pct_1rm', value: 72 }, { field: 'pct_1rm', from: 68, to: 72 })])));
    expect(r).toEqual({ ok: false, reasons: ['UNMARKED_CHANGE:1:strength:e1'] });
  });
  it('reprova change.to diferente da carga nova e change em campo errado', () => {
    expect(run(week(day(1, [item('e1', { kind: 'pct_1rm', value: 72 }, { field: 'pct_1rm', from: 70, to: 75 })]))).ok).toBe(false);
    expect(run(week(day(1, [item('e1', { kind: 'pct_1rm', value: 72 }, { field: 'rpe', from: 70, to: 72 })]))).ok).toBe(false);
  });
  it('reprova change sem mudança de fato e change sem item na base', () => {
    expect(run(week(day(1, [item('e1', { kind: 'pct_1rm', value: 70 }, { field: 'pct_1rm', from: 70, to: 70 })]))).ok).toBe(false);
    expect(run(week(day(1, [item('e2', { kind: 'rpe', value: 8 }, { field: 'rpe', from: 7, to: 8 })])))).toEqual({ ok: false, reasons: ['CHANGE_WITHOUT_BASE:1:e2'] });
  });
  it('olha todos os itens, não só o primeiro', () => {
    const r = run(week(day(1, [item('e2'), item('e3'), item('e1', { kind: 'pct_1rm', value: 99 })])));
    expect(r).toEqual({ ok: false, reasons: ['UNMARKED_CHANGE:1:strength:e1'] });
  });
  it('reprova exercício fora do mapa de ids curtos, mesmo no último item', () => {
    expect(run(week(day(1, [item('e1'), item('e2'), item('e99')])))).toEqual({ ok: false, reasons: ['FORBIDDEN_EXERCISE:e99'] });
  });
  it('reprova dayIndex repetido', () => {
    expect(run(week(day(2, [item('e2')]), day(2, [item('e3')])))).toEqual({ ok: false, reasons: ['DAY_INDEX:2'] });
  });
  it('reprova quando uma regra dura do método fica aberta (uma só basta)', () => {
    const r = run(week(day(1, [item('e1')])), { validate: () => ['R06', 'R01'] });
    expect(r).toEqual({ ok: false, reasons: ['HARD:R06', 'HARD:R01'] });
  });
  it('o validador recebe o rascunho já traduzido para ids reais', () => {
    let seen: string[] = [];
    run(week(day(1, [item('e1'), item('e3')])), { validate: (d) => { seen = d.days[0]!.blocks[0]!.items.map((i) => i.exercise); return []; } });
    expect(seen).toEqual(['real-a', 'real-c']);
  });
  it('não roda o validador quando o aceite já reprovou antes', () => {
    let called = false;
    run(week(day(1, [item('e99')])), { validate: () => { called = true; return []; } });
    expect(called).toBe(false);
  });
  it('JSON que não é a semana reprova por SCHEMA', () => {
    expect(run('lixo')).toEqual({ ok: false, reasons: ['SCHEMA'] });
    expect(run({ schemaVersion: 2, days: [] })).toEqual({ ok: false, reasons: ['SCHEMA'] });
  });
});
