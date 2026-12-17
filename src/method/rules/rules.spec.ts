import { beforeEach, describe, expect, it } from 'vitest';
import { RULES } from '../index.js';
import { validateWeek } from '../validate.js';
import { ctx, day, EX, item, resetIds, week } from '../testing/fixtures.js';

beforeEach(resetIds);

describe('critério 1: semana-base e árvore vazia', () => {
  it('um dia, um item válido, contexto padrão: zero erros e zero avisos', () => {
    // progredir sem semana anterior: nada para comparar
    expect(validateWeek(week([day(1, [item()])]), ctx())).toEqual({ errors: [], warnings: [] });
  });
  it('árvore vazia devolve listas vazias', () => {
    expect(validateWeek(week([]), ctx())).toEqual({ errors: [], warnings: [] });
    expect(validateWeek(week([day(1, [])]), ctx())).toEqual({ errors: [], warnings: [] });
  });
  it('não altera a entrada', () => {
    const t = week([day(1, [item({ changeState: 'pending' })])]);
    const c = ctx({ injuries: [{ region: 'knee', pattern: null, active: true }] });
    const before = JSON.stringify([t, c]);
    deepFreeze(t); deepFreeze(c);
    validateWeek(t, c);
    expect(JSON.stringify([t, c])).toBe(before);
  });
});

function deepFreeze(o: unknown): void {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); }
}

describe('critério 3: R01 e R02 não duplicam', () => {
  const w = () => week([day(1, [item()])]);
  const rules = (c: ReturnType<typeof ctx>) => validateWeek(w(), c).errors.filter(v => v.rule === 'R01' || v.rule === 'R02').map(v => v.rule);
  it('pico depois de pico gera só R01', () => { expect(rules(ctx({ previousPhase: 'pico', intent: 'pico' }))).toEqual(['R01']); });
  it('progredir depois de pico gera só R02', () => { expect(rules(ctx({ previousPhase: 'pico', intent: 'progredir' }))).toEqual(['R02']); });
  it('readaptacao depois de pico com lesão ativa não gera nenhuma', () => {
    expect(rules(ctx({ previousPhase: 'pico', intent: 'readaptacao', injuries: [{ region: 'other', pattern: null, active: true }] }))).toEqual([]);
  });
});

describe('critério 6: ordem estável e tabela RULES', () => {
  it('ordena por regra, dia e item', () => {
    const t = week([
      day(3, [item({ changeState: 'pending' })]),
      day(1, [item({ changeState: 'pending' }), item({ changeState: 'pending' })]),
    ]);
    const v = validateWeek(t, ctx()).errors;
    expect(v.map(x => [x.rule, x.dayIndex, x.itemId])).toEqual([['R12', 1, 'i2'], ['R12', 1, 'i3'], ['R12', 3, 'i1']]);
  });
  it('mesma entrada, mesma saída', () => {
    const t = week([day(1, [item({ exercise: EX.thruster, changeState: 'pending' })])]);
    const c = ctx({ injuries: [{ region: 'shoulder', pattern: null, active: true }] });
    expect(validateWeek(t, c)).toEqual(validateWeek(t, c));
  });
  it('RULES tem 17 linhas, R01..R12 como erro e W01..W05 como aviso', () => {
    expect(RULES).toHaveLength(17);
    expect(RULES.slice(0, 12).map(r => r.id)).toEqual(Array.from({ length: 12 }, (_, i) => `R${String(i + 1).padStart(2, '0')}`));
    expect(RULES.slice(12).map(r => r.id)).toEqual(['W01', 'W02', 'W03', 'W04', 'W05']);
    expect(RULES.slice(0, 12).every(r => r.severity === 'error')).toBe(true);
    expect(RULES.slice(12).every(r => r.severity === 'warning')).toBe(true);
  });
  it('o código de cada violação bate com a linha de RULES', () => {
    const t = week([day(1, [item({ changeState: 'pending', videoQuery: null, exercise: { equipment: ['x'] } })])]);
    const r = validateWeek(t, ctx({ previousPhase: 'pico', intent: 'pico' }));
    for (const v of [...r.errors, ...r.warnings]) {
      const info = RULES.find(x => x.id === v.rule);
      expect(info, v.rule).toBeDefined();
      expect([info?.code, info?.severity]).toEqual([v.code, v.severity]);
    }
  });
});
