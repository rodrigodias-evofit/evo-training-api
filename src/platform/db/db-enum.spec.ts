import { describe, expect, it } from 'vitest';
import { dbEnum, dbEnumList, dbEnumOrNull, UnknownDbValueError } from './db-enum.js';

const COLORS = ['red', 'blue'] as const;

describe('dbEnum: valor do banco fora da lista falha com erro claro', () => {
  it('valor conhecido passa com o tipo da lista', () => {
    expect(dbEnum(COLORS, 'red', 't.color')).toBe('red');
    expect(dbEnumOrNull(COLORS, null, 't.color')).toBeNull();
    expect(dbEnumList(COLORS, ['blue', 'red'], 't.colors')).toEqual(['blue', 'red']);
  });
  it('valor desconhecido lança DB_VALUE_UNKNOWN com a coluna e sem o valor', () => {
    let err: unknown;
    try {
      dbEnum(COLORS, 'segredo-de-saude', 't.color');
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(UnknownDbValueError);
    expect((err as UnknownDbValueError).code).toBe('DB_VALUE_UNKNOWN');
    expect((err as UnknownDbValueError).column).toBe('t.color');
    expect(String(err)).not.toContain('segredo-de-saude');
    expect(() => dbEnumOrNull(COLORS, 'green', 't.color')).toThrow('DB_VALUE_UNKNOWN');
    expect(() => dbEnumList(COLORS, ['red', 'green'], 't.colors')).toThrow('DB_VALUE_UNKNOWN');
  });
});
