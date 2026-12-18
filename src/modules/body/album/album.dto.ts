import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { cursorSchema, pageLimitSchema } from '../../../platform/http/index.js';
import { photoAngleSchema, photoLinkResponseSchema } from '../../media/index.js';
import { measurementSchema } from '../api/measurement.dto.js';

// Rotas 93 a 96 (HIST-ET-026): álbum de evolução e estimativa de gordura desligada. Foto de álbum é dado sensível.
// Marcas (L-25): 93 @HealthRoute('album', 'album_coach'); 94 @HealthRoute('album'); 95 e 96 @NoHealth().
// A 95 apaga sem exigir autorização (apagar protege o aluno), como a rota 91; por isso não leva marca de saúde.
// scripts/openapi-build.mjs escreve o mesmo contrato em contract/openapi.json; album.contract.spec.ts confere que os dois dizem o mesmo.

const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
/** Até 100 ids por chamada da rota 95. */
export const ALBUM_DELETE_MAX_IDS = 100;

// ---- Parâmetros ----
export const albumAthleteParamSchema = z.object({ athleteId: z.string().min(1).max(64) }); // uuid ou "me" (só o aluno); outro texto vira 404
/** Rota 93. */
export const listAlbumQuerySchema = z.object({ cursor: cursorSchema.optional(), limit: pageLimitSchema });
/** Rota 94. `a = b` ou ângulos diferentes: 422 COMPARE_INVALID (regra do serviço). */
export const compareAlbumQuerySchema = z.object({ a: z.uuid(), b: z.uuid() });
/** Rota 95. `ids` separados por vírgula, até 100. Ausente: o álbum inteiro. */
export const deleteAlbumQuerySchema = z.object({
  ids: z.string().regex(new RegExp(`^${UUID}(,${UUID}){0,${ALBUM_DELETE_MAX_IDS - 1}}$`)).optional(),
});

// ---- Respostas ----
/** Rota 93: só os dados da foto. Nunca link, nunca chave de armazenamento. */
export const albumPhotoSchema = z.object({
  photoId: z.uuid(),
  angle: photoAngleSchema,
  takenOn: z.iso.date(),
  width: z.number().int().min(1).max(1600),
  height: z.number().int().min(1).max(1600),
  createdAt: z.iso.datetime(),
});
export const albumPageSchema = z.object({ items: z.array(albumPhotoSchema), nextCursor: z.string().nullable() });
/** Rota 94: cada lado com link de 300 s e a medida mais recente do dia (nula sem medida ou sem `health_diary` em vigor). */
export const compareSideSchema = z.object({
  photoId: z.uuid(),
  takenOn: z.iso.date(),
  angle: photoAngleSchema,
  link: photoLinkResponseSchema,
  measurements: measurementSchema.nullable(),
});
export const albumCompareResponseSchema = z.object({ a: compareSideSchema, b: compareSideSchema });
/** Rota 95 (202). */
export const deleteAlbumResponseSchema = z.object({ deleted: z.number().int().min(0) });

export class AlbumAthleteParamDto extends createZodDto(albumAthleteParamSchema) {}
export class ListAlbumQueryDto extends createZodDto(listAlbumQuerySchema) {}
export class CompareAlbumQueryDto extends createZodDto(compareAlbumQuerySchema) {}
export class DeleteAlbumQueryDto extends createZodDto(deleteAlbumQuerySchema) {}
