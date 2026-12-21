export type Phase = 'readaptacao' | 'base' | 'progressao' | 'pico' | 'deload' | 'recomeco';
export type Intent = 'progredir' | 'segurar' | 'renovar' | 'progredir_carga_volume' | 'pico' | 'deload' | 'readaptacao';
export const INTENTS: readonly Intent[] = ['progredir','segurar','renovar','progredir_carga_volume','pico','deload','readaptacao'];
export type BlockKind = 'warmup' | 'core' | 'skill' | 'strength' | 'metcon' | 'accessory' | 'cooldown' | 'recovery';
export const BLOCK_KINDS: readonly BlockKind[] = ['warmup','core','skill','strength','metcon','accessory','cooldown','recovery'];
export type Format = 'amrap' | 'emom' | 'for_time' | 'ladder_21_15_9' | 'chipper' | 'n_rounds' | 'death_by' | 'intervals' | 'tabata' | 'engine';
export type LoadKind = 'none' | 'pct_1rm' | 'rpe' | 'kg';
export const LOAD_KINDS: readonly LoadKind[] = ['none','pct_1rm','rpe','kg'];
export type GroupMode = 'solo' | 'pair' | 'trio';
export type ExerciseKind = 'strength' | 'gymnastics' | 'cardio' | 'accessory';   // os 4 valores do CHECK de exercises.kind
export type Region = 'neck' | 'shoulder' | 'elbow_wrist' | 'upper_back' | 'lower_back' | 'hip' | 'knee' | 'ankle_foot' | 'other';
export const REGIONS: readonly Region[] = ['neck','shoulder','elbow_wrist','upper_back','lower_back','hip','knee','ankle_foot','other'];

export interface ExerciseRef {
  code: string;                    // no sistema real é o id (uuid) do exercício
  namePt: string;
  pattern: string;                 // código do padrão de movimento, ex.: 'squat'
  kind: ExerciseKind;
  isTechnique: boolean;
  highImpact: boolean;             // saltos, corrida em velocidade, burpee, levantamento olímpico (decisão L-33)
  stressRegions: Region[];         // regiões do corpo que o movimento carrega (decisão L-30); vazio = não classificado
  equipment: string[];             // códigos de equipamento exigidos; [] = só peso do corpo
  substitutes: Record<string, string | null>; // equipamento ausente -> código do exercício substituto (ou null)
  visible: boolean;                // false = arquivado ou escondido
}

export interface Load { kind: LoadKind; value: number | null; retestRecommended?: boolean }   // 'none' tem value null

export interface WeekItem {
  id: string;
  exercise: ExerciseRef;
  blockKind: BlockKind;
  part: 1 | 2;                     // PARTE 1 ou 2 da página do dia
  position: number;                // ordem dentro do bloco, começa em 0
  sets: number | null;
  reps: number | null;
  durationSec: number | null;
  restSec?: number | null | undefined;
  distanceM: number | null;
  calories: number | null;
  load: Load;
  format: Format | null;
  formatParams: Record<string, string | number>;
  groupMode: GroupMode;
  videoQuery: string | null;
  changeState: 'pending' | 'confirmed' | 'reverted' | null;   // decisão L-36
}
export interface WeekDay { dayIndex: number; items: WeekItem[] }      // dayIndex de 1 a 7; dia N = startDate + N - 1 (L-60)
export interface WeekTree { days: WeekDay[] }

export interface InjuryRef { region: Region; pattern: string | null; active: boolean }
export interface AthleteContext {
  intent: Intent;
  previousPhase: Phase | null;      // fase da última versão publicada anterior; null = sem histórico
  previousTree: WeekTree | null;
  injuries: InjuryRef[];
  equipment: string[];
  marks: Record<string, number>;    // exerciseCode -> 1RM em kg
}
export type Severity = 'error' | 'warning';
export interface Violation { rule: string; code: string; severity: Severity; dayIndex: number | null; itemId: string | null; detail: Record<string, string | number | boolean | null> }
export interface ValidationResult { errors: Violation[]; warnings: Violation[] }
export interface RuleInfo { id: string; code: string; severity: Severity; titlePt: string }
