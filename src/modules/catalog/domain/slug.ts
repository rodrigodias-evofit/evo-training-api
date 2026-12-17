/** Texto do nome em `slug`: minúsculas sem acento, só `a-z0-9_`, sem `_` nas pontas e repetido, até 60 caracteres. */
export const SLUG_MAX = 60;
export const SLUG_RE = /^[a-z0-9_]{2,60}$/;

export function slugify(namePt: string, max: number = SLUG_MAX): string {
  return namePt
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, max)
    .replace(/_+$/g, '');
}

/** Primeiro `slug` livre: `base`, `base_2`, `base_3`, até `base_20`. Devolve null quando todos estão ocupados ou a base não vale. */
export function freeSlug(base: string, taken: ReadonlySet<string>): string | null {
  if (base.length < 2) return null;
  if (!taken.has(base)) return base;
  for (let n = 2; n <= 20; n += 1) {
    const suffix = `_${n}`;
    const candidate = `${base.slice(0, SLUG_MAX - suffix.length).replace(/_+$/g, '')}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
  return null;
}

/** `%`, `_` e `\` do usuário viram texto comum na busca (LIKE ... ESCAPE '\'). */
export const escapeLike = (q: string): string => q.replace(/[\\%_]/g, (c) => `\\${c}`);
