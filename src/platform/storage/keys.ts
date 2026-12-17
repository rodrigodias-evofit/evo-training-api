// Chave de objeto: `<equipe>/<tipo>/<id>.<extensão>`. Só letras minúsculas, algarismos e hífen: nada de `..`, barra a mais ou caminho absoluto.
export const KEY_RE = /^[0-9a-f-]{36}\/[a-z]+\/[0-9a-f-]{36}\.(bin|pdf)$/;
export const pdfKey = (tenantId: string, artifactId: string): string => `${tenantId}/pdf/${artifactId}.pdf`;
export function assertKey(key: string): void {
  if (!KEY_RE.test(key) || key.includes('..')) throw new Error('chave de armazenamento inválida');
}
