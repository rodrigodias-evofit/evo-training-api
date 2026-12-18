/**
 * Nome de exercício: letras de qualquer alfabeto (com acento, também em forma decomposta), números, espaço comum e a pontuação . , ; : ! ? ( ) ' / -.
 * Sem quebra de linha, tabulação, caractere de controle, aspas duplas, chaves ou sinais de marcação. O nome vai à IA como dado
 * (`allowed[].name`), então o cadastro (rotas 43 e 44), o arquivo do catálogo base e o pedido à IA usam esta mesma regra.
 */
export const EXERCISE_NAME_RE = /^[\p{L}\p{M}\p{N} .,;:!?()'/-]+$/u;

const OUTSIDE = /[^\p{L}\p{M}\p{N} .,;:!?()'/-]+/gu;

/**
 * Nome como vai à IA: o que estiver fora da regra vira espaço, espaços seguidos viram um e o total fica em 80 caracteres.
 * Serve para nome gravado antes da regra. Nome que fica vazio vira `fallback`.
 */
export function exerciseNameForAi(name: string, fallback: string): string {
  const clean = name.replace(OUTSIDE, ' ').replace(/ {2,}/g, ' ').trim().slice(0, 80).trim();
  return clean.length > 0 && EXERCISE_NAME_RE.test(clean) ? clean : fallback;
}
