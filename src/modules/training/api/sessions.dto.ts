import { z } from 'zod';
import { cursorSchema, pageLimitSchema } from '../../../platform/http/index.js';

// Rotas 65, 66, 67 e 68 (HIST-ET-018): leitura das sessões pelo treinador (ou pelo próprio aluno) e fila de alertas de dor.
// Rotas 65 e 66: @NoHealth() (sessão e série são dado de treino, L-10).
// Rotas 67 e 68: @HealthRoute('health'). O alerta de dor só aparece com a autorização (a) `health` do aluno em vigor, no texto vigente.
// Nenhuma resposta destas rotas diz que o aluno "tem lesão" ou "está lesionado": o alerta é um aviso de dor num exercício, e só isso.

const instant = z.iso.datetime();
const dateSchema = z.iso.date();

// ---- Parâmetros ----
export const athleteRefParamSchema = z.object({ athleteId: z.string().min(1).max(64) }); // uuid ou "me" (só o aluno); outro texto vira 404
export const sessionIdParamSchema = z.object({ sessionId: z.uuid() });
export const alertIdParamSchema = z.object({ alertId: z.uuid() });
/** Rota 65. `from` e `to` são dias do calendário no fuso da equipe, inclusive, aplicados ao dia de `startedAt`. `from` depois de `to`: 422. */
export const listSessionsQuerySchema = z.object({ from: dateSchema.optional(), to: dateSchema.optional(), cursor: cursorSchema.optional(), limit: pageLimitSchema });
/** Rota 67. A fila só tem alertas não vistos: `unseen` aceita só `true` (e vale `true` quando ausente). */
export const listPainAlertsQuerySchema = z.object({ unseen: z.literal('true').optional(), cursor: cursorSchema.optional(), limit: pageLimitSchema });

// ---- Rota 65 ----
export const sessionListItemSchema = z.object({
  id: z.uuid(),
  weekVersionId: z.uuid(),
  dayIndex: z.number().int().min(1).max(7),
  startedAt: instant,
  finishedAt: instant.nullable(),
  effortRpe: z.number().min(1).max(10).nullable(),
  setsDone: z.number().int().min(0),
  madeOnSupersededVersion: z.boolean(),
  receivedAt: instant,
});
export const sessionPageSchema = z.object({ items: z.array(sessionListItemSchema), nextCursor: z.string().nullable() });

// ---- Rota 66 ----
export const sessionSetSchema = z.object({
  id: z.uuid(),
  weekItemId: z.uuid().nullable(),
  exerciseId: z.uuid(),
  exerciseName: z.string(),
  setNo: z.number().int().min(1).max(99),
  loadKg: z.number().min(0).max(999).nullable(),
  reps: z.number().int().min(0).max(999).nullable(),
  rpe: z.number().min(1).max(10).nullable(),
  done: z.boolean(),
  performedAt: instant,
  receivedAt: instant,
});
export const sessionDetailSchema = z.object({
  id: z.uuid(),
  athleteId: z.uuid(),
  weekVersionId: z.uuid(),
  dayIndex: z.number().int().min(1).max(7),
  startedAt: instant,
  finishedAt: instant.nullable(),
  effortRpe: z.number().min(1).max(10).nullable(),
  note: z.string().max(500).nullable(),
  madeOnSupersededVersion: z.boolean(),
  receivedAt: instant,
  sets: z.array(sessionSetSchema),
});

// ---- Rotas 67 e 68 ----
export const painAlertItemSchema = z.object({
  id: z.uuid(),
  athleteId: z.uuid(),
  athleteName: z.string(),
  sessionId: z.uuid(),
  exerciseId: z.uuid(),
  exerciseName: z.string(),
  createdAt: instant,
  seenAt: instant.nullable(),
  note: z.string().max(300).nullable(),
});
export const painAlertPageSchema = z.object({ items: z.array(painAlertItemSchema), nextCursor: z.string().nullable() });
