/**
 * Texto que vai ao PDF (L-100): a fonte do PDF não tem emoji nem ideograma, e eles sairiam como quadrado.
 * Troca emoji, ideograma e caractere de controle por espaço e junta os espaços. Função única da semana (HIST-ET-017) e do WOD (HIST-ET-022).
 * O texto original no banco não muda: só o corpo do pedido passa por aqui.
 */
export const pdfSafeText = (s: string): string =>
  s.replace(/[\p{Extended_Pictographic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim();
