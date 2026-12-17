/** Datas da semana (L-60: o dia N é `startDate + N - 1`). Tudo em texto AAAA-MM-DD, sem fuso: o dia civil não muda com o relógio. */
const DAY_MS = 86_400_000;
const toMs = (iso: string): number => {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y!, m! - 1, d!);
};
export const addDays = (iso: string, n: number): string => new Date(toMs(iso) + n * DAY_MS).toISOString().slice(0, 10);
export const dayDate = (startDate: string, dayIndex: number): string => addDays(startDate, dayIndex - 1);
export const daysBetween = (a: string, b: string): number => Math.round((toMs(b) - toMs(a)) / DAY_MS);
/** Duas semanas colidem quando os dias 1 distam menos de 7 dias (a mesma data também colide). */
export const weeksOverlap = (a: string, b: string): boolean => Math.abs(daysBetween(a, b)) < 7;
/** Dia 1 a 7 de hoje dentro da semana, ou null quando hoje está fora dela. */
export const todayIndexIn = (startDate: string, today: string): number | null => {
  const i = daysBetween(startDate, today) + 1;
  return i >= 1 && i <= 7 ? i : null;
};
