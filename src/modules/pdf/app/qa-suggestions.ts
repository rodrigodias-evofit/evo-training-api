import type { PdfKind } from '../infra/pdf-artifacts.repository.js';

const CUT: Record<PdfKind, string> = {
  week: 'Corte um acessório ou divida o dia em Parte 1 e Parte 2.',
  wod: 'Corte um movimento ou reduza os blocos.', // o WOD tem 1 página e não divide em partes (N14)
};
const RETRY = 'Gere o PDF de novo; se repetir, avise o suporte.';

export const QA_SUGGESTIONS = (kind: PdfKind): Record<string, string> => ({
  PAGE_OVERFLOW: `A página estourou. ${CUT[kind]}`,
  LINES_OVER_LIMIT: `O dia tem mais de 13 linhas. ${CUT[kind]}`,
  PAGE_SLACK_LOW: `A página está cheia demais. ${CUT[kind]}`,
  PAGE_COUNT_MISMATCH: `O número de páginas não bateu. ${RETRY}`,
  LINK_COUNT_MISMATCH: `O número de links de vídeo não bateu. ${RETRY}`,
  LINK_HAS_ENTITY: `Há um link de vídeo com texto inválido. ${RETRY}`,
});

/** Sugestão de um código; código que a tabela não conhece recebe o texto de nova tentativa (a rota 60 sempre devolve texto). */
export const suggestionFor = (kind: PdfKind, code: string): string => QA_SUGGESTIONS(kind)[code] ?? RETRY;
