export const VERSION_STATES = ['draft', 'in_review', 'published', 'archived'] as const;
export type VersionState = (typeof VERSION_STATES)[number];
/** Só `draft` e `in_review` aceitam alteração (a árvore publicada ou arquivada é imutável). */
export const isOpenState = (s: string): boolean => s === 'draft' || s === 'in_review';
export type GenerationStatus = 'queued' | 'running' | 'succeeded' | 'failed';
export const isGenerating = (s: GenerationStatus | null | undefined): boolean => s === 'queued' || s === 'running';
