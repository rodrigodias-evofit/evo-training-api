import { beforeEach, describe, expect, it } from 'vitest';
import { validateWeek } from '../validate.js';
import { ctx, day, item, resetIds, week } from '../testing/fixtures.js';

const w = () => week([day(1, [item()])]);
beforeEach(resetIds);

describe('R01 PEAK_AFTER_PEAK', () => {
  it('passa: fase anterior progressao com intenção pico', () => {
    const r = validateWeek(w(), ctx({ previousPhase: 'progressao', intent: 'pico' }));
    expect(r.errors.filter(v => v.rule === 'R01')).toEqual([]);
  });
  it('falha: pico depois de pico, com código e severidade', () => {
    const r = validateWeek(w(), ctx({ previousPhase: 'pico', intent: 'pico' }));
    const v = r.errors.filter(x => x.rule === 'R01');
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ code: 'PEAK_AFTER_PEAK', severity: 'error', dayIndex: null, itemId: null });
  });
  it('limite: sem histórico e recomeco não disparam', () => {
    expect(validateWeek(w(), ctx({ previousPhase: null, intent: 'pico' })).errors.filter(v => v.rule === 'R01')).toEqual([]);
    expect(validateWeek(w(), ctx({ previousPhase: 'recomeco', intent: 'pico' })).errors.filter(v => v.rule === 'R01')).toEqual([]);
  });
  it('dispara também com semana vazia (na dúvida, bloqueia)', () => {
    expect(validateWeek(week([]), ctx({ previousPhase: 'pico', intent: 'pico' })).errors.map(v => v.rule)).toEqual(['R01']);
  });
});
