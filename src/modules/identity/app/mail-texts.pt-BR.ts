/** Textos dos e-mails de convite e de redefinição (chave `mail.*`). O token só aparece aqui, no corpo do e-mail. */
export const mailTexts = {
  invite: {
    subject: (team: string) => `Convite para a equipe ${team}`,
    body: (team: string, webBaseUrl: string, token: string) =>
      `Você foi convidado para a equipe ${team} no Evo-Training. Abra o link em até 72 horas e crie a sua senha: ${webBaseUrl}/invite/${token}. No aplicativo, use este código: ${token}. Se você não esperava este convite, ignore esta mensagem.`,
  },
  reset: {
    subject: 'Redefinir senha do Evo-Training',
    body: (webBaseUrl: string, token: string) =>
      `Para criar uma nova senha, abra o link em até 1 hora: ${webBaseUrl}/reset?token=${token}. No aplicativo, use este código: ${token}. Se não foi você, ignore esta mensagem.`,
  },
} as const;
