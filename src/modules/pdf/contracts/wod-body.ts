import { z } from 'zod';

// Corpo `kind: wod` do contrato pdf-render.v1 (HIST-ET-022), o mesmo ramo `wod` de contract/pdf-render.v1.schema.json (L-107).
// Todo objeto recusa campo a mais: campo de saúde, foto, autorização ou nome de aluno não passa (422 no serviço de PDF).
// test/pdf/pdf-contract.spec.ts confere que este Zod e o esquema JSON aceitam e recusam os mesmos corpos.

/** `$defs/video_base_url` do contrato: só https, sem espaço, aspas nem `<>` (L-35 e L-70). */
export const VIDEO_BASE_URL_RE = /^https:\/\/[^\s"'<>]{1,200}$/;
const t80 = z.string().min(1).max(80);
const t200 = z.string().min(1).max(200);
const opt200 = z.string().max(200).nullable();

const wodRowSchema = z.strictObject({
  name: t200,
  scheme: t200,
  video_query: z.string().regex(/^[a-z0-9 ]{3,80} execucao$/).nullable(),
  kind: z.enum(['reps', 'cond']),
  scaled: opt200,
});
const wodBlockSchema = z.strictObject({
  name: opt200,
  description: opt200,
  rows: z.array(wodRowSchema).min(1).max(30),
});

export const wodBodySchema = z.strictObject({
  schema_version: z.literal(1),
  request_id: z.string().min(1).max(64),
  kind: z.literal('wod'),
  locale: z.literal('pt-BR'),
  file_name: z.string().regex(/^[A-Za-z0-9_]{1,80}\.pdf$/),
  video_base_url: z.string().regex(VIDEO_BASE_URL_RE),
  /** `links` = linhas com `video_query` não nulo. */
  expected: z.strictObject({ pages: z.literal(1), links: z.number().int().min(0).max(150) }),
  theme: z.strictObject({ team_name: t80, accent_hex: z.string().regex(/^#[0-9A-Fa-f]{6}$/).nullable() }),
  wod: z.strictObject({
    title: t200,
    format_badge: z.string().max(200),
    time_cap: opt200,
    modality: z.enum(['Solo', 'Dupla', 'Trio']),
    blocks: z.array(wodBlockSchema).min(1).max(5),
    footer_split: z.string().max(1300).nullable(),
  }),
});
export type WodBody = z.infer<typeof wodBodySchema>;
