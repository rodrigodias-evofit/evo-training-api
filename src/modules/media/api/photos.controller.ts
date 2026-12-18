import { Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';
import { HealthRouteMark, NoHealth, Public, Roles } from '../../../platform/http/index.js';
import { PhotoIdParamDto } from './photo.dto.js';

/**
 * Rotas 88 a 91 (HIST-ET-023). Contrato do sprint 5: respondem 501 até a etapa 2.
 * A foto de refeição é dado de saúde (L-3). As marcas seguem a história: 88 `health_diary`; 89 e 90 `health_diary` e `album`; 91 sem marca de saúde.
 */
@Controller('v1')
export class PhotosController {
  /** Rota 88. O corpo é multipart (`file`, `purpose`, `angle`, `takenOn`); a leitura do multipart entra na etapa 2. */
  @HealthRouteMark('health_diary')
  @Roles('athlete')
  @Post('athletes/me/photos')
  @HttpCode(201)
  upload() {
    return notImplemented();
  }

  /** Rota 89. */
  @HealthRouteMark('health_diary', 'album')
  @Roles('athlete', 'coach')
  @Get('photos/:photoId/link')
  @HttpCode(200)
  link(@Param() p: PhotoIdParamDto) {
    return notImplemented(p);
  }

  /**
   * Rota 90: link assinado, sem `Authorization`. Por isso `@Public()`: quem autentica é a guarda do link (etapa 2), que confere a assinatura
   * antes de tudo e responde 404 para qualquer valor alterado. Aqui não há validação de parâmetro: um 400 diria mais que o 404 do contrato.
   */
  @HealthRouteMark('health_diary', 'album')
  @Public()
  @Get('photos/:photoId/content')
  @HttpCode(200)
  content() {
    return notImplemented();
  }

  /** Rota 91. Apagar não exige autorização: apagar protege o aluno. */
  @NoHealth()
  @Roles('athlete')
  @Delete('photos/:photoId')
  @HttpCode(204)
  remove(@Param() p: PhotoIdParamDto) {
    return notImplemented(p);
  }
}
