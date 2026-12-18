import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { wodSchema } from './wod.dto.js';

// Rotas 81, 82 e 83 (HIST-ET-022) e a entidade `wod_result` da sincronização (rota 64).
// WOD e resultado de WOD são dado de treino (L-10): as três rotas levam @NoHealth() e a entidade não exige autorização.
// scripts/openapi-build.mjs escreve o mesmo contrato em contract/openapi.json; athlete-wod.contract.spec.ts confere que os dois dizem o mesmo.

const instant = z.iso.datetime();

// ---- Vocabulário do resultado ----
export const wodScaleSchema = z.enum(['rx', 'scaled']);
export const WOD_RESULT_KINDS = ['time', 'rounds_reps', 'load'] as const;
export const wodResultKindSchema = z.enum(WOD_RESULT_KINDS);
/** Estados do PDF que o aluno vê: `qa_failed` do treinador aparece como `failed`. */
export const athletePdfStatusSchema = z.enum(['none', 'pending', 'rendering', 'ready', 'failed']);

// ---- Rotas 81 e 82: PDF do WOD ----
export const wodPdfParamSchema = z.object({ wodId: z.uuid() });
/** Rota 81. `meta=1` pede o estado em JSON; sem ele a rota devolve o arquivo. Outro valor: 400. */
export const wodPdfMetaQuerySchema = z.object({ meta: z.literal('1').optional() });
/** Rota 82: sem corpo, ou corpo vazio (`{}`). Campo a mais: 400. */
export const wodPdfRequestBodySchema = z.preprocess((v) => v ?? {}, z.object({}).strict());
export const requestWodPdfResponseSchema = z.object({ artifactId: z.uuid(), status: z.enum(['pending', 'rendering']) });
const pdfProblemSchema = z.object({
  code: z.string().min(1).max(40),
  page: z.number().int().min(1).max(20).nullable(),
  detail: z.string().max(300),
  suggestion: z.string().min(1).max(300),
});
export const wodPdfMetaSchema = z.object({
  artifactId: z.uuid().nullable(),
  status: z.enum(['none', 'pending', 'rendering', 'ready', 'qa_failed', 'failed']),
  fileName: z.string().regex(/^[A-Za-z0-9_]{1,80}\.pdf$/).nullable(),
  pages: z.number().int().min(1).max(20).nullable(),
  bytes: z.number().int().min(1).nullable(),
  generatedAt: instant.nullable(),
  failureCode: z.enum(['PDF_QA_FAILED', 'PDF_RENDER_FAILED']).nullable(),
  problems: z.array(pdfProblemSchema).max(50),
});

// ---- Rota 83: WOD do aluno (também a forma de cada item de `pack.wods`) ----
/** Rota 83. Janela em dias, contada para trás a partir de hoje no fuso da equipe. */
export const athleteWodsQuerySchema = z.object({ sinceDays: z.coerce.number().int().min(1).max(60).default(14) });
export const athleteWodResultSchema = z.object({
  id: z.uuid(),
  scale: wodScaleSchema,
  resultKind: wodResultKindSchema,
  timeMs: z.number().int().min(1).max(36_000_000).nullable(),
  rounds: z.number().int().min(0).max(999).nullable(),
  extraReps: z.number().int().min(0).max(999).nullable(),
  loadKg: z.number().min(0).max(999).nullable(),
  performedAt: instant,
  rev: z.number().int().min(1),
});
/** O `WodDto` da HIST-ET-021 sem autor e sem id de turma, mais o que o aluno precisa para registrar o resultado. */
export const athleteWodSchema = wodSchema.omit({ authorId: true, cohortId: true }).extend({
  allowedResultKinds: z.array(wodResultKindSchema),
  myResult: athleteWodResultSchema.nullable(),
  pdf: z.object({ status: athletePdfStatusSchema }),
});
export const athleteWodsResponseSchema = z.object({ items: z.array(athleteWodSchema) });

// ---- Entidade `wod_result` da sincronização (rota 64) ----
/** `data` da operação `wod_result`. Campo a mais, tipo errado ou combinação que não bate com `resultKind`: rejected VALIDATION. */
export const wodResultOpDataSchema = z
  .object({
    wodId: z.uuid(),
    scale: wodScaleSchema,
    resultKind: wodResultKindSchema,
    timeMs: z.number().int().min(1).max(36_000_000).nullable(),
    rounds: z.number().int().min(0).max(999).nullable(),
    extraReps: z.number().int().min(0).max(999).nullable(),
    loadKg: z.number().min(0).max(999).nullable(),
    performedAt: instant,
  })
  .strict()
  .refine(
    (d) =>
      (d.resultKind === 'time' && d.timeMs !== null && d.rounds === null && d.extraReps === null && d.loadKg === null) ||
      (d.resultKind === 'rounds_reps' && d.rounds !== null && d.extraReps !== null && d.timeMs === null && d.loadKg === null) ||
      (d.resultKind === 'load' && d.loadKg !== null && d.timeMs === null && d.rounds === null && d.extraReps === null),
    { message: 'campos não batem com resultKind' },
  );

export class WodPdfParamDto extends createZodDto(wodPdfParamSchema) {}
export class WodPdfMetaQueryDto extends createZodDto(wodPdfMetaQuerySchema) {}
export class WodPdfRequestBodyDto extends createZodDto(wodPdfRequestBodySchema) {}
export class AthleteWodsQueryDto extends createZodDto(athleteWodsQuerySchema) {}
