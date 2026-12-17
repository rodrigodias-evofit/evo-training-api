import { describe, expect, it } from 'vitest';
import { nextPhase } from './phases.js';
import { INTENTS, type Phase } from './types.js';

// Enumera todas as sequências de intenções de comprimento 1 a 6 (7^1 + ... + 7^6 = 137.256).
// Cada sequência segue nextPhase a partir de null, sem lesão; ao chegar numa intenção proibida, a sequência é descartada.
describe('propriedade da máquina de fases', () => {
  it('137.256 sequências: nunca pico depois de pico e nunca outra fase que não deload depois de pico', { timeout: 5000 }, () => {
    const n = INTENTS.length;
    let total = 0; let discarded = 0; let completed = 0; let length6 = 0; let checkedAfterPeak = 0;
    for (let len = 1; len <= 6; len++) {
      const count = n ** len;
      for (let k = 0; k < count; k++) {
        total += 1;
        if (len === 6) length6 += 1;
        let prev: Phase | null = null;
        let rest = k;
        let ok = true;
        for (let step = 0; step < len; step++) {
          const intent = INTENTS[rest % n];
          rest = Math.floor(rest / n);
          const next = nextPhase(prev, intent, false);
          if (next === null) { ok = false; break; }
          if (prev === 'pico') {
            checkedAfterPeak += 1;
            if (next === 'pico') throw new Error(`pico depois de pico na sequência ${k} (comprimento ${len})`);
            if (next !== 'deload') throw new Error(`fase ${next} depois de pico na sequência ${k} (comprimento ${len})`);
          }
          prev = next;
        }
        if (ok) completed += 1; else discarded += 1;
      }
    }
    expect(total).toBe(137_256);
    expect(length6).toBe(117_649);
    expect(completed + discarded).toBe(total);
    expect(completed).toBeGreaterThan(0);
    expect(checkedAfterPeak).toBeGreaterThan(0);
  });
});
