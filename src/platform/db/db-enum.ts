/**
 * Valor de texto lido do banco fora da lista fechada do código. A restrição CHECK da coluna deveria impedir isso.
 * A mensagem leva só o nome da coluna, nunca o valor: a coluna pode guardar dado de saúde (por exemplo, a região da lesão).
 */
export class UnknownDbValueError extends Error {
  readonly code = 'DB_VALUE_UNKNOWN';
  constructor(readonly column: string) {
    super(`DB_VALUE_UNKNOWN: valor desconhecido em ${column}`);
  }
}

const isOneOf = <T extends string>(allowed: readonly T[], value: string): value is T => (allowed as readonly string[]).includes(value);

/** Confere o valor lido do banco contra a lista fechada. Valor desconhecido: UnknownDbValueError (vira 500 INTERNAL na resposta). */
export function dbEnum<T extends string>(allowed: readonly T[], value: string, column: string): T {
  if (isOneOf(allowed, value)) return value;
  throw new UnknownDbValueError(column);
}

/** Como `dbEnum`, para coluna que aceita nulo. */
export function dbEnumOrNull<T extends string>(allowed: readonly T[], value: string | null, column: string): T | null {
  return value === null ? null : dbEnum(allowed, value, column);
}

/** Como `dbEnum`, para coluna de lista (`text[]`). */
export function dbEnumList<T extends string>(allowed: readonly T[], values: readonly string[], column: string): T[] {
  return values.map((v) => dbEnum(allowed, v, column));
}
