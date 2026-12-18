import type { Region } from '../../../method/index.js';

export const GOALS = ['strength', 'hypertrophy', 'conditioning', 'weight_loss', 'general'] as const;
export type Goal = (typeof GOALS)[number];
export const LEVELS = ['beginner', 'intermediate', 'advanced'] as const;
export type Level = (typeof LEVELS)[number];
export const PROFILE_FIELDS = ['goal', 'level', 'daysPerWeek', 'minutesPerSession'] as const;
export type ProfileField = (typeof PROFILE_FIELDS)[number];

export interface ProfileDto {
  athleteId: string;
  goal: Goal | null;
  level: Level | null;
  daysPerWeek: number | null;
  minutesPerSession: number | null;
  showOnBoard: boolean;
  equipment: string[];
  complete: boolean;
  missing: ProfileField[];
  bodyweightOnly: boolean;
}
export interface MarkDto {
  exerciseId: string;
  exerciseNamePt: string;
  oneRmKg: number;
  measuredOn: string;
  source: 'tested' | 'estimated';
}
export interface InjuryDto {
  id: string;
  region: Region;
  patternCode: string | null;
  note: string | null;
  status: 'active' | 'closed';
  startedOn: string;
  closedOn: string | null;
  recordedBy: string;
}
/** Mesma forma de `InjuryRef` de src/method. */
export interface InjuryRestriction {
  region: Region;
  pattern: string | null;
  active: true;
}
