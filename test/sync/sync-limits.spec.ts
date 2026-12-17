import { describe, expect, it } from 'vitest';
import { Clock, SystemClock } from '../../src/platform/clock/index.js';
import { SYNC_LIMITS, SyncRateLimiter, checkBatchSize } from '../../src/platform/sync/index.js';

class FakeClock extends Clock {
  constructor(public t = Date.parse('2027-03-01T10:00:00Z')) { super(); }
  now(): Date { return new Date(this.t); }
}

describe('checkBatchSize', () => {
  it('100 operações e 524288 bytes passam; 101 operações ou 524289 bytes não', () => {
    expect(checkBatchSize(524_288, 100)).toBeNull();
    expect(checkBatchSize(1000, 101)).toEqual({ problem: 'too_many_ops' });
    expect(checkBatchSize(524_289, 5)).toEqual({ problem: 'too_many_bytes' });
  });
  it('lote vazio é um problema à parte (422, não 413)', () => {
    expect(checkBatchSize(20, 0)).toEqual({ problem: 'empty' });
  });
  it('tamanho vence quantidade: corpo grande com 101 operações é 413 por bytes', () => {
    expect(checkBatchSize(600_000, 101)).toEqual({ problem: 'too_many_bytes' });
  });
});

describe('SyncRateLimiter', () => {
  it('30 lotes por minuto passam e o 31º recebe retryAfterSec', () => {
    const clock = new FakeClock();
    const rl = new SyncRateLimiter(clock);
    for (let i = 0; i < SYNC_LIMITS.maxBatches; i++) expect(rl.take('u1'), `lote ${i + 1}`).toEqual({ ok: true });
    const r = rl.take('u1');
    expect(r).toEqual({ ok: false, retryAfterSec: 60 });
  });
  it('o limite é por usuário, e não por IP nem global', () => {
    const rl = new SyncRateLimiter(new FakeClock());
    for (let i = 0; i < 30; i++) rl.take('u1');
    expect(rl.take('u1').ok).toBe(false);
    expect(rl.take('u2')).toEqual({ ok: true });
  });
  it('a janela desliza: depois de 40 s ainda bloqueia e informa 20 s; depois de 60 s libera', () => {
    const clock = new FakeClock();
    const rl = new SyncRateLimiter(clock);
    for (let i = 0; i < 30; i++) rl.take('u1');
    clock.t += 40_000;
    expect(rl.take('u1')).toEqual({ ok: false, retryAfterSec: 20 });
    clock.t += 20_000;
    expect(rl.take('u1')).toEqual({ ok: true });
  });
  it('só o lote aceito entra na janela: o recusado com 429 não prolonga a espera', () => {
    const clock = new FakeClock();
    const rl = new SyncRateLimiter(clock);
    for (let i = 0; i < 30; i++) rl.take('u1');
    for (let i = 0; i < 20; i++) { clock.t += 1000; rl.take('u1'); }
    clock.t += 40_001;
    expect(rl.take('u1')).toEqual({ ok: true });
  });
  it('lotes espalhados em mais de um minuto não bloqueiam', () => {
    const clock = new FakeClock();
    const rl = new SyncRateLimiter(clock);
    for (let i = 0; i < 100; i++) { clock.t += 3000; expect(rl.take('u1').ok, `lote ${i}`).toBe(true); }
  });
  it('usa o relógio do sistema por padrão', () => {
    expect(new SyncRateLimiter().take('u')).toEqual({ ok: true });
    expect(new SystemClock().now()).toBeInstanceOf(Date);
  });
});
