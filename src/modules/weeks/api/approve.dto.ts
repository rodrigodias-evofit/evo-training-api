import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { blockKindSchema, formatParamsSchema, formatSchema, intentSchema, loadKindSchema, warningIdSchema } from './dto.js';

// Rotas 56, 57 e 62 (HIST-ET-015). O formato do aluno (AthleteWeekDto) é separado do do treinador para que nenhum campo de revisão
// possa vazar: sem origem da IA (source, startedFrom, origin), marca de mudança, reteste, revisão, autor, aprovador, avisos,
// confirmação de restrições, fase, método, pedido de IA, violações, pendências e identificador de rascunho.

const dayIndexSchema = z.number().int().min(1).max(7);
const partSchema = z.number().int().min(1).max(2);
const dateSchema = z.iso.date();
const instantSchema = z.iso.datetime();

// ---- Rota 56 ----
export const approveRequestSchema = z.object({
  confirmedWarnings: z.array(warningIdSchema).max(5).refine((a) => new Set(a).size === a.length, 'aviso repetido'),
  restrictionConfirmed: z.boolean().optional(), // L-17
}).strict();
export const approveResponseSchema = z.object({
  versionId: z.uuid(),
  weekId: z.uuid(),
  versionNo: z.number().int().min(1),
  state: z.enum(['published']),
  publishedAt: instantSchema,
  approvedAt: instantSchema,
  approvedByName: z.string(),
  changeSummary: z.string().max(2000),
  warningsAck: z.array(warningIdSchema),
  pdfStatus: z.enum(['pending', 'none']),
});

// ---- Rota 57 (corpo vazio: emptyBodySchema de dto.ts) ----
export const newVersionResponseSchema = z.object({
  weekId: z.uuid(),
  versionId: z.uuid(),
  versionNo: z.number().int().min(2),
  revision: z.number().int().min(1).max(1),
  state: z.enum(['draft']),
});

// ---- Rotas 50 (aluno) e 62 ----
export const athleteItemSchema = z.object({
  id: z.uuid(),
  position: z.number().int().min(0),
  exerciseId: z.uuid(),
  exerciseName: z.string(),
  videoQuery: z.string().nullable(),
  sets: z.number().int().min(1).max(20).nullable(),
  reps: z.number().int().min(1).max(200).nullable(),
  perSide: z.boolean(),
  durationSec: z.number().int().min(1).max(7200).nullable(),
  restSec: z.number().int().min(1).max(3600).nullable().optional(),
  distanceM: z.number().int().min(1).max(100000).nullable(),
  calories: z.number().int().min(1).max(1000).nullable(),
  loadKind: loadKindSchema,
  loadValue: z.number().min(0).max(999).nullable(),
  rpe: z.number().min(1).max(10).nullable(),
  note: z.string().max(120).nullable(),
});
export const athleteBlockSchema = z.object({
  id: z.uuid(),
  part: partSchema,
  position: z.number().int().min(0),
  kind: blockKindSchema,
  title: z.string().max(60).nullable(),
  format: formatSchema.nullable(),
  formatParams: formatParamsSchema,
  description: z.string().max(200).nullable(),
  items: z.array(athleteItemSchema),
});
export const athleteDaySchema = z.object({
  dayIndex: dayIndexSchema,
  date: dateSchema,
  title: z.string().max(40).nullable(),
  parts: partSchema,
  blocks: z.array(athleteBlockSchema),
});
export const athleteWeekSchema = z.object({
  view: z.literal('athlete'),
  versionId: z.uuid(),
  weekId: z.uuid(),
  startDate: dateSchema,
  versionNo: z.number().int().min(1),
  intent: intentSchema,
  publishedAt: instantSchema,
  deliveredAt: instantSchema.nullable(),
  changeSummary: z.string().max(2000).nullable(),
  days: z.array(athleteDaySchema).max(7),
});
export const athleteCurrentWeekSchema = z.object({
  current: athleteWeekSchema.nullable(),
  next: athleteWeekSchema.nullable(),
  republished: z.boolean(),
  today: dateSchema,
  timezone: z.string(),
  todayDayIndex: dayIndexSchema.nullable(),
});

export class ApproveDto extends createZodDto(approveRequestSchema) {}
