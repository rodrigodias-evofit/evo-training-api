import { Controller, Delete, Get, HttpCode, Param, Query } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';
import { NoHealth, Roles } from '../../../platform/http/index.js';
import { HealthRoute } from '../../access/index.js';
import { AlbumAthleteParamDto, CompareAlbumQueryDto, DeleteAlbumQueryDto, ListAlbumQueryDto } from './album.dto.js';

/**
 * Rotas 93, 94 e 95 (HIST-ET-026): álbum de evolução. Contrato do sprint 6: respondem 501 até a etapa 2.
 * O envio da foto de álbum é a rota 88 (`purpose=album`), e a abertura é a rota 89, as duas do módulo media.
 */
@Controller('v1/athletes')
export class AlbumController {
  /** Rota 93. O aluno lê com (c) `album`; o treinador vinculado, com (c) e (d) `album_coach`. */
  @HealthRoute('album', 'album_coach')
  @Roles('athlete', 'coach')
  @Get(':athleteId/album')
  @HttpCode(200)
  list(@Param() p: AlbumAthleteParamDto, @Query() q: ListAlbumQueryDto) {
    return notImplemented(p, q);
  }

  /** Rota 94. Só o aluno, com (c). */
  @HealthRoute('album')
  @Roles('athlete')
  @Get('me/album/compare')
  @HttpCode(200)
  compare(@Query() q: CompareAlbumQueryDto) {
    return notImplemented(q);
  }

  /** Rota 95. Apagar não exige autorização: o aluno que revogou (c) continua podendo apagar (como a rota 91). */
  @NoHealth()
  @Roles('athlete')
  @Delete('me/album')
  @HttpCode(202)
  remove(@Query() q: DeleteAlbumQueryDto) {
    return notImplemented(q);
  }
}
