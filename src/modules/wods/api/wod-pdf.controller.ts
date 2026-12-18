import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { NoHealth, Roles } from '../../../platform/http/index.js';
import { Idempotent } from '../../../platform/idempotency/index.js';
import { notImplemented } from '../../../platform/errors/index.js';
import { WodPdfMetaQueryDto, WodPdfParamDto, WodPdfRequestBodyDto } from './athlete-wod.dto.js';

/**
 * Rotas 81 e 82 (HIST-ET-022): baixar ou consultar e pedir o PDF do WOD publicado. Contrato do sprint 5: respondem 501 até a etapa 2.
 * `@NoHealth()`: o PDF do WOD não carrega saúde, nome de aluno nem resultado.
 */
@NoHealth()
@Controller('v1/wods')
export class WodPdfController {
  @Roles('coach')
  @Idempotent()
  @Post(':wodId/pdf')
  @HttpCode(202)
  request(@Param() p: WodPdfParamDto, @Body() body: WodPdfRequestBodyDto) {
    return notImplemented(p, body);
  }

  @Roles('coach', 'athlete')
  @Get(':wodId/pdf')
  @HttpCode(200)
  get(@Param() p: WodPdfParamDto, @Query() q: WodPdfMetaQueryDto) {
    return notImplemented(p, q);
  }
}
