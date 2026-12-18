import { z } from 'zod';
import { EXERCISE_NAME_RE } from '../../../platform/text/index.js';
import { BLOCK_KINDS, FORMAT_CODES, INTENTS, type BlockKind, type Format, type Intent, type Phase } from '../../../method/index.js'; // L-36: vocabulário único, só de src/method (o módulo `ai` pode importar `method`, que é puro)

const tuple = <T extends string>(xs: readonly T[]) => xs as unknown as [T, ...T[]];
export const BlockKindSchema = z.enum(tuple<BlockKind>(BLOCK_KINDS));
export const FormatSchema = z.enum(tuple<Format>(FORMAT_CODES));
export const IntentSchema = z.enum(tuple<Intent>(INTENTS));
export type { BlockKind, Format, Intent, Phase }; // `src/modules/ai/index.ts` reexporta estes tipos; nenhuma lista de valores é copiada para fora de `src/method`

export const DayFocus = z.enum(['lower_strength', 'upper_strength', 'full_body', 'conditioning', 'gymnastics', 'technique', 'recovery', 'mixed']); // só da IA; o motor não o usa

// Esquemas fechados (strictObject): chave desconhecida na resposta da IA reprova a resposta. A IA não escreve texto livre.
const Load = z.strictObject({ kind: z.enum(['none', 'pct_1rm', 'rpe']), value: z.number().nullable() }); // subconjunto de LoadKind: a IA nunca usa 'kg'
const Change = z.strictObject({ field: z.enum(['pct_1rm', 'rpe']), from: z.number(), to: z.number() }).nullable();
export const Item = z.strictObject({
  exercise: z.string(), // id CURTO do pedido ('e1', 'e2', ...), nunca o slug nem o uuid (L-39)
  sets: z.number().int().nullable(),
  reps: z.number().int().nullable(),
  perSide: z.boolean(),
  durationSec: z.number().int().nullable(),
  distanceM: z.number().int().nullable(),
  calories: z.number().int().nullable(),
  load: Load,
  change: Change,
});
export const Block = z.strictObject({
  part: z.number().int(), // 1 ou 2; a validação do número é do acceptWeekDraft
  kind: BlockKindSchema,
  format: FormatSchema.nullable(),
  // Os nomes são os que o motor exige em cada formato (src/method/formats.v1.ts). A faixa é conferida no acceptWeekDraft.
  formatParams: z.strictObject({
    minutes: z.number().nullable(), rounds: z.number().nullable(), step: z.number().nullable(), everyMin: z.number().nullable(), times: z.number().nullable(),
  }),
  items: z.array(Item),
});
export const Day = z.strictObject({ dayIndex: z.number().int(), focus: DayFocus, parts: z.number().int(), blocks: z.array(Block) }); // dayIndex de 1 a 7; dia N = startDate + N - 1 (L-60)
export const WeekDraftSchema = z.strictObject({ schemaVersion: z.literal(1), days: z.array(Day) });
export type WeekDraft = z.infer<typeof WeekDraftSchema>;

/** Pedido: lista fechada. Não existe campo para nome, e-mail, telefone, nascimento, data, lesão, medida, refeição ou nota. */
export interface AllowedExercise {
  id: string; /* 'e1'.. */
  name: string;
  pattern: string;
  kind: 'strength' | 'gymnastics' | 'cardio' | 'accessory';
  equipment: string[];
}
export interface WeekAiRequest {
  schemaVersion: 1;
  level: 'beginner' | 'intermediate' | 'advanced';
  daysPerWeek: number;
  minutesPerSession: number;
  equipment: string[];
  intent: Intent;
  phase: Phase;
  oneRmFor: string[]; // ids curtos com marca de 1RM; sem o valor
  baseWeek: WeekDraft | null; // semana de referência no mesmo formato da resposta, com ids curtos; carga em kg vira { kind: 'none' }
  allowed: AllowedExercise[]; // já sem exercício arquivado, de região lesionada ou de equipamento que falta
  retryHints?: string[]; // só códigos de violação, nunca dado de aluno
}

const code = z.string().min(1).max(40).regex(/^[a-z0-9_]+$/);
/** Forma fechada do pedido. O gateway confere o pedido com ela antes de montar o corpo: chave a mais (nome, e-mail, lesão) reprova. */
export const WeekAiRequestSchema = z.strictObject({
  schemaVersion: z.literal(1),
  level: z.enum(['beginner', 'intermediate', 'advanced']),
  daysPerWeek: z.number().int().min(1).max(7),
  minutesPerSession: z.number().int().min(10).max(300),
  equipment: z.array(code).max(60),
  intent: IntentSchema,
  phase: z.custom<Phase>((v) => typeof v === 'string' && /^[a-z_]{1,20}$/.test(v)),
  oneRmFor: z.array(z.string().regex(/^e[0-9]{1,4}$/)).max(400),
  baseWeek: WeekDraftSchema.nullable(),
  allowed: z
    .array(
      z.strictObject({
        id: z.string().regex(/^e[0-9]{1,4}$/),
        name: z.string().min(1).max(120).regex(EXERCISE_NAME_RE), // sem quebra de linha nem caractere de controle (buildWeekRequest limpa antes)
        pattern: z.string().max(40),
        kind: z.enum(['strength', 'gymnastics', 'cardio', 'accessory']),
        equipment: z.array(code).max(20),
      }),
    )
    .max(400),
  retryHints: z.array(z.string().regex(/^[A-Z][A-Z0-9_]*(?::[A-Za-z0-9_.-]{1,40})*$/).max(80)).max(30).optional(),
});
