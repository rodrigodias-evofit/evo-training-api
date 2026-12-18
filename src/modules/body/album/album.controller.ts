import { Controller, Delete, Get, HttpCode, Param, Query } from '@nestjs/common';
import { CurrentActor, NoHealth, Roles } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { HealthRoute } from '../../access/index.js';
import { AlbumAthleteParamDto, CompareAlbumQueryDto, DeleteAlbumQueryDto, ListAlbumQueryDto } from './album.dto.js';
import { AlbumService } from './album.service.js';
import { CompareService } from './compare.service.js';

/**
 * Rotas 93, 94 e 95 (HIST-ET-026): álbum de evolução. O envio da foto de álbum é a rota 88 (`purpose=album`), e a abertura é a rota 89,
 * as duas do módulo media, com a política `AlbumPhotoPolicy`.
 */
@Controller('v1/athletes')
export class AlbumController {
  constructor(
    private readonly album: AlbumService,
    private readonly comparer: CompareService,
  ) {}

  /** Rota 93. O aluno lê com (c) `album`; o treinador vinculado, com (c) e (d) `album_coach`. */
  @HealthRoute('album', 'album_coach')
  @Roles('athlete', 'coach')
  @Get(':athleteId/album')
  @HttpCode(200)
  list(@CurrentActor() actor: Actor, @Param() p: AlbumAthleteParamDto, @Query() q: ListAlbumQueryDto) {
    return this.album.list(actor, p.athleteId, q);
  }

  /** Rota 94. Só o aluno, com (c). */
  @HealthRoute('album')
  @Roles('athlete')
  @Get('me/album/compare')
  @HttpCode(200)
  compare(@CurrentActor() actor: Actor, @Query() q: CompareAlbumQueryDto) {
    return this.comparer.compare(actor, q.a, q.b);
  }

  /** Rota 95. Apagar não exige autorização: o aluno que revogou (c) continua podendo apagar (como a rota 91). */
  @NoHealth()
  @Roles('athlete')
  @Delete('me/album')
  @HttpCode(202)
  remove(@CurrentActor() actor: Actor, @Query() q: DeleteAlbumQueryDto) {
    return this.album.remove(actor, q.ids);
  }
}
