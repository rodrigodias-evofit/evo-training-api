import type { Format } from '../../../method/index.js';

export const WOD_MODALITIES = ['solo', 'pair', 'trio'] as const;
export type WodModality = (typeof WOD_MODALITIES)[number];
export type WodState = 'draft' | 'published' | 'archived';
export const PAIR_SPLITS = ['alternate', 'free'] as const;
export type PairSplit = (typeof PAIR_SPLITS)[number];
export type ResultKind = 'time' | 'rounds_reps' | 'load';
export type Scale = 'rx' | 'scaled';

export interface FormatParams {
  minutes: number | null;
  rounds: number | null;
  step: number | null;
  everyMin: number | null;
  times: number | null;
}
export interface MovementInput {
  exerciseId: string;
  reps: number | null;
  durationSec: number | null;
  distanceM: number | null;
  calories: number | null;
  rxText: string | null;
  scaledExerciseId: string | null;
  scaledText: string | null;
}
export interface BlockInput {
  title: string | null;
  description: string | null;
  movements: MovementInput[];
}
/** Estrutura que o treinador envia e que as regras avaliam. */
export interface WodInput {
  title: string;
  format: Format;
  formatParams: FormatParams;
  timeCapSec: number | null;
  modality: WodModality;
  pairSplit: PairSplit | null;
  cohortId: string | null;
  notes: string | null;
  blocks: BlockInput[];
}

export type RuleCode = 'R07' | 'R10' | 'R11' | 'FORMAT';
export interface Violation {
  rule: RuleCode;
  path: string;
}

export interface WodMovementDto {
  id: string;
  position: number;
  exerciseId: string;
  exerciseName: string;
  videoQuery: string;
  reps: number | null;
  durationSec: number | null;
  distanceM: number | null;
  calories: number | null;
  rxText: string | null;
  scaledExerciseId: string | null;
  scaledExerciseName: string | null;
  scaledText: string | null;
}
export interface WodBlockDto {
  id: string;
  position: number;
  title: string | null;
  description: string | null;
  movements: WodMovementDto[];
}
export interface WodDto {
  id: string;
  title: string;
  format: Format;
  formatParams: FormatParams;
  timeCapSec: number | null;
  modality: WodModality;
  pairSplit: PairSplit | null;
  state: WodState;
  cohortId: string | null;
  cohortName: string | null;
  notes: string | null;
  publishedAt: string | null;
  authorId: string;
  createdAt: string;
  updatedAt: string;
  footerSplit: string | null;
  blocks: WodBlockDto[];
}

export interface ConversionSuggestionDto {
  blockPosition: number;
  movementPosition: number;
  exerciseId: string;
  missingEquipment: string;
  athletesMissing: number;
  conversion: string | null;
}

export interface BoardEntryDto {
  position: number;
  /** Nulo na linha de um colega quando quem pede é aluno. O treinador recebe todos. */
  athleteId: string | null;
  athleteName: string | null;
  isMe: boolean;
  timeMs: number | null;
  rounds: number | null;
  extraReps: number | null;
  loadKg: number | null;
  performedAt: string;
}
export interface BoardGroupDto {
  scale: Scale;
  resultKind: ResultKind;
  entries: BoardEntryDto[];
}
export interface BoardDto {
  wodId: string;
  groups: BoardGroupDto[];
}
