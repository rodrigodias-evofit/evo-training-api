/**
 * Nome de arquivo aceito em `Content-Disposition`: só letras sem acento, dígitos, `_` e `-`, de 1 a 80, e uma extensão conhecida.
 * Os PDFs (semana e WOD) e o CSV da auditoria usam esta mesma regra. Sem aspas, barra, espaço, CR nem LF: o cabeçalho não precisa de escape.
 */
export const ATTACHMENT_NAME = /^[A-Za-z0-9_-]{1,80}\.(pdf|csv|zip)$/;

/**
 * Monta `attachment; filename="<nome>"` só depois de conferir o nome. Nome fora da regra lança erro antes de qualquer cabeçalho:
 * a rota responde 500 e nada do nome vai para a resposta.
 */
export function attachmentDisposition(fileName: string): string {
  if (!ATTACHMENT_NAME.test(fileName)) throw new Error('ATTACHMENT_NAME_INVALID');
  return `attachment; filename="${fileName}"`;
}
