/** Mês de cobrança `AAAA-MM` no fuso da equipe. Nunca o mês em UTC: o dia 1 às 01:00Z ainda é o mês anterior em Brasília. */
export function periodOf(now: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit' }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  if (!year || !month) throw new Error('fuso inválido');
  return `${year}-${month}`;
}

export const PERIOD_RE = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
