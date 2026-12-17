import { z } from 'zod';

// Rota 63 (HIST-ET-018): `GET /v1/athletes/me/offline-pack`. O aparelho guarda o pacote inteiro e treina sem internet.
// O pacote NÃO leva lesão, medida, refeição, foto, nota de sessão nem nota de dor. Leva só o ESTADO das autorizações (`consents`).
// Horas: `generatedAt` é do servidor e fica FORA do ETag. `startedAt`, `finishedAt` e `performedAt` das sessões recentes são as que o aparelho enviou;
// `receivedAt` é do servidor e é a que ordena. Sem internet, o aparelho calcula o dia pelo relógio dele e por `team.timezone`;
// ele pode comparar o relógio com `generatedAt` na hora do download para saber se está atrasado ou adiantado.

export const PACK_CONSENT_KINDS = ['health', 'health_diary', 'meal_ai', 'album', 'album_coach', 'bodyfat'] as const;
/** Estado no pacote: `none` = nunca decidiu; `stale` = concedida em texto antigo e vale como não concedida (L-41). Só `granted` autoriza o aparelho a gravar. */
export const PACK_CONSENT_STATES = ['granted', 'declined', 'revoked', 'none', 'stale'] as const;
export const GOALS = ['strength', 'hypertrophy', 'conditioning', 'weight_loss', 'general'] as const;
export const LEVELS = ['beginner', 'intermediate', 'advanced'] as const;

const instant = z.iso.datetime();
const consentState = z.enum(PACK_CONSENT_STATES);

export const packTeamSchema = z.object({ name: z.string(), accentHex: z.string().nullable(), timezone: z.string() });
export const packAthleteSchema = z.object({ id: z.uuid(), name: z.string() });
export const packProfileSchema = z.object({
  goal: z.enum(GOALS).nullable(),
  level: z.enum(LEVELS).nullable(),
  daysPerWeek: z.number().int().min(1).max(7).nullable(),
  minutesPerSession: z.number().int().min(20).max(180).nullable(),
});
export const packConsentsSchema = z.object({
  health: consentState, health_diary: consentState, meal_ai: consentState, album: consentState, album_coach: consentState, bodyfat: consentState,
});
export const packExerciseSchema = z.object({ id: z.uuid(), name: z.string(), videoQuery: z.string().nullable() });
export const packSetSchema = z.object({
  id: z.uuid(), weekItemId: z.uuid().nullable(), exerciseId: z.uuid(), setNo: z.number().int().min(1).max(99),
  loadKg: z.number().min(0).max(999).nullable(), reps: z.number().int().min(0).max(999).nullable(), rpe: z.number().min(1).max(10).nullable(),
  done: z.boolean(), performedAt: instant, receivedAt: instant,
});
export const packSessionSchema = z.object({
  id: z.uuid(), weekVersionId: z.uuid(), dayIndex: z.number().int().min(1).max(7), startedAt: instant, finishedAt: instant.nullable(),
  effortRpe: z.number().min(1).max(10).nullable(), sets: z.array(packSetSchema),
});

/**
 * O pacote. A semana (`AthleteWeekDto`, HIST-ET-015) mora no módulo `weeks`, que `training` só importa pelo `index.js`.
 * Por isso o esquema recebe o da semana por parâmetro; o `index.js` de `weeks` precisa exportar `athleteWeekSchema`.
 * Chaves além destas (por exemplo `wods`) entram pelo `OfflinePackRegistry`; as chaves listadas aqui são reservadas.
 */
export function makeOfflinePackSchema<W extends z.ZodType>(athleteWeek: W) {
  return z.object({
    schemaVersion: z.literal(1),
    generatedAt: instant,
    team: packTeamSchema,
    athlete: packAthleteSchema,
    profile: packProfileSchema,
    consents: packConsentsSchema,
    weeks: z.object({ current: athleteWeek.nullable(), next: athleteWeek.nullable() }),
    exercises: z.array(packExerciseSchema),
    recentSessions: z.array(packSessionSchema).max(5),
  }).catchall(z.unknown());
}

/** Cabeçalhos da rota 63. O ETag é o SHA-256 do JSON canônico (chaves em ordem) do pacote SEM `generatedAt`, entre aspas. */
export const OFFLINE_PACK_HEADERS = { cacheControl: 'private, no-cache', etag: (sha256Hex: string): string => `"${sha256Hex}"` } as const;
