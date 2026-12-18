import type { ConsentKind } from './consent-kind.js';

export type Need = { link?: true; consent?: ConsentKind[]; board?: true; adminOk?: true };
/** Cada história acrescenta os seus no fim. */
export type AccessReason = 'athlete.list' | 'athlete.summary' | 'link.change' | 'health.read' | 'health.write' | 'consent.state' | 'meal.photo'
  | 'athlete.profile' | 'athlete.marks' | 'injury.read' | 'injury.write' | 'generation.context' | 'week.read' | 'week.write'
  | 'week.validate' | 'week.approve'
  // HIST-ET-023: refeições e foto (link e conteúdo).
  | 'meal.list' | 'meal.summary' | 'photo.link' | 'photo.content'
  // HIST-ET-024: o trabalho `ai.meal` confere (b) e (f) antes e depois da chamada à IA.
  | 'meal.analyze'
  // HIST-ET-025: medidas corporais (rota 92).
  | 'measurement.list'
  // HIST-ET-026: lista do álbum (rota 93) e comparação (rota 94).
  | 'album.list' | 'album.compare';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
