/**
 * Aviso de conta parada (trabalho diário de retenção). Linguagem simples, sem dado de saúde, sem nome da pessoa e sem token.
 * `deadline` já vem escrita como data (dd/mm/aaaa, horário de Brasília).
 */
export const inactivityMail = {
  subject: 'A sua conta no Evo-Training está parada',
  body: (webBaseUrl: string, months: number, deadline: string) =>
    [
      `A sua conta no Evo-Training não é usada há mais de ${months} meses.`,
      `Para manter a conta, entre no aplicativo até ${deadline}: ${webBaseUrl}/login.`,
      `Se você não entrar até essa data, a conta e os dados dela serão apagados. Depois disso, não há como recuperar.`,
      'Se você não conseguir entrar, fale com a sua equipe.',
      'Se você não quer mais a conta, não precisa fazer nada.',
    ].join('\n\n'),
} as const;

/** Data no formato dd/mm/aaaa, no horário de Brasília. */
export const brDate = (d: Date): string =>
  new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
