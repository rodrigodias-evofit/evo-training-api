/** Chave de comparação de nomes: sem acento, minúsculas, espaços únicos. Usada por `teams` e, depois, por `catalog`. */
export const nameKey = (s: string): string =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
