export class PiiLeakError extends Error {
  readonly code = 'PII_LEAK_BLOCKED';
  constructor() {
    super('corpo com dado pessoal bloqueado'); // nunca o trecho achado nem o corpo
  }
}
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE = /(?:\+?\d{2}[\s-]?)?\(?\d{2}\)?[\s-]?\d{4,5}[\s-]?\d{4}\b/;
/** Minúsculas e sem acento: "JOÃO" e "joao" são a mesma pessoa para o guarda. */
const fold = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Escapes do JSON (quebra de linha, aspas) viram espaço, para não grudar na palavra seguinte. */
const unescape = (s: string): string => s.replace(/\\+(?:u[0-9a-fA-F]{4}|[nrtbf"/])/g, ' ');
const ONLY_WORDS = /^[\p{L}\s'.-]+$/u;
/** Nome vale como palavra inteira: "Ana" não é achada dentro de "semana", mas é achada em "treino da Ana". */
const hasWords = (hay: string, words: string): boolean =>
  new RegExp(`(?<![a-z0-9])${words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?![a-z0-9])`).test(hay);

/**
 * Última barreira antes do envio: recebe a string exata que seria enviada. Na dúvida, barra.
 * Compara texto (mínimo de 3 caracteres) e dígitos (mínimo de 8) dos itens proibidos e procura e-mail e telefone em qualquer corpo.
 */
export function assertClean(serialized: string, forbidden: string[]): void {
  const hay = fold(serialized);
  const text = fold(unescape(serialized));
  const digits = serialized.replace(/\D/g, '');
  for (const f of forbidden) {
    const v = fold(f.trim());
    if (v.length >= 3 && (ONLY_WORDS.test(v) ? hasWords(text, v) : hay.includes(v))) throw new PiiLeakError();
    const d = f.replace(/\D/g, '');
    if (d.length >= 8 && digits.includes(d)) throw new PiiLeakError();
  }
  if (EMAIL.test(serialized) || PHONE.test(serialized)) throw new PiiLeakError();
}
