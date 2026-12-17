import { parseArgs } from 'node:util';

/** Lê `--nome valor` com lista fechada de opções. Opção desconhecida ou sem valor lança erro. */
export function parseFlags<T extends string>(args: string[], names: readonly T[]): Record<T, string | undefined> {
  const options = Object.fromEntries(names.map((n) => [n, { type: 'string' as const }]));
  const { values } = parseArgs({ args, options, allowPositionals: false, strict: true });
  return values as Record<T, string | undefined>;
}
