/** Data de hoje (AAAA-MM-DD) no fuso da equipe. O relógio entra por parâmetro: os testes passam um valor fixo. */
export function todayInZone(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
