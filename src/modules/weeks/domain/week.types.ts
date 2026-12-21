import type { Intent, Phase } from '../../../method/index.js';
import type { VersionState } from './states.js';

export type StartedFrom = 'previous' | 'ai' | 'empty';
export type VersionSource = 'ai' | 'manual' | 'copy';
export type ItemOrigin = 'ai' | 'coach';
export type StoredLoadKind = 'none' | 'pct_1rm' | 'rpe' | 'kg';

/** Uma versão com os dados da semana dona. */
export interface VersionRow {
  versionId: string;
  weekId: string;
  tenantId: string;
  athleteId: string;
  coachId: string;
  startDate: string; // AAAA-MM-DD
  versionNo: number;
  state: VersionState;
  intent: Intent;
  phase: Phase;
  source: VersionSource;
  startedFrom: StartedFrom;
  methodVersion: string;
  revision: number;
  createdAt: Date;
  updatedAt: Date;
  createdBy: string;
  approvedBy: string | null;
  approvedAt: Date | null;
  publishedAt: Date | null;
  deliveredAt: Date | null;
  changeSummary: string | null;
  warningsAck: string[];
  restrictionConfirmedAt: Date | null;
  aiRequestId: string | null;
}

export interface TreeItem {
  id: string;
  position: number;
  exerciseId: string;
  sets: number | null;
  reps: number | null;
  perSide: boolean;
  durationSec: number | null;
  restSec?: number | null | undefined;
  distanceM: number | null;
  calories: number | null;
  loadKind: StoredLoadKind;
  loadValue: number | null;
  rpe: number | null;
  note: string | null;
  origin: ItemOrigin;
  change: { field: 'pct_1rm' | 'rpe'; from: number; to: number; state: 'pending' | 'confirmed' | 'reverted' } | null;
  retestRecommended: boolean;
}
export interface TreeBlock {
  id: string;
  part: 1 | 2;
  position: number;
  kind: string;
  title: string | null;
  format: string | null;
  formatParams: Record<string, number | null>;
  description: string | null;
  items: TreeItem[];
}
export interface TreeDay {
  dayIndex: number;
  title: string | null;
  parts: 1 | 2;
  blocks: TreeBlock[];
}

/** Item para gravar (sem id: o banco gera). */
export type NewItem = Omit<TreeItem, 'id' | 'position'>;
export interface NewBlock extends Omit<TreeBlock, 'id' | 'position' | 'items'> {
  items: NewItem[];
}
export interface NewDay extends Omit<TreeDay, 'blocks'> {
  blocks: NewBlock[];
}
