/** Texto do erro do banco (mensagem e metadados do Prisma), para reconhecer restrição violada ou RAISE do gatilho. Nunca vai à resposta. */
export function dbErrorText(e: unknown): string {
  const err = e as { message?: string; meta?: unknown; cause?: unknown };
  let meta = '';
  try {
    meta = JSON.stringify(err?.meta ?? {}) + JSON.stringify(err?.cause ?? {});
  } catch {
    /* ciclo: ignora */
  }
  return `${err?.message ?? ''} ${meta}`;
}
/** Violação de unicidade (23505) da restrição ou do índice com este nome. */
export const isUniqueViolation = (e: unknown, name: string): boolean => {
  const t = dbErrorText(e);
  return t.includes(name) && /23505|unique/i.test(t);
};
/** O gatilho ou a restrição levantou este texto (por exemplo, AGE_UNDER_18). */
export const raisedText = (e: unknown, text: string): boolean => dbErrorText(e).includes(text);
