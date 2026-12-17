import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { messages } from './messages.pt-BR.js';

// Lê a união ErrorCode do código-fonte para não depender de lista duplicada.
const src = readFileSync(new URL('./app-error.ts', import.meta.url), 'utf8');
const union = src.match(/export type ErrorCode =([\s\S]*?);/)![1]!;
const codes = [...union.matchAll(/'([A-Z0-9_]+)'/g)].map((m) => m[1]!);

describe('mensagens de erro', () => {
  it('a união tem códigos', () => expect(codes.length).toBeGreaterThanOrEqual(10));
  it.each(codes)('%s tem mensagem em português', (code) => {
    const msg = (messages as Record<string, string>)[code];
    expect(msg, code).toBeTruthy();
    expect(msg!.length).toBeGreaterThan(10);
    expect(msg).toMatch(/[.]$/);
  });
  it('não há mensagem sem código', () => {
    expect(Object.keys(messages).sort()).toEqual([...codes].sort());
  });
});
