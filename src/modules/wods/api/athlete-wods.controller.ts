import { Controller, Get, HttpCode, Query } from '@nestjs/common';
import { NoHealth, Roles } from '../../../platform/http/index.js';
import { notImplemented } from '../../../platform/errors/index.js';
import { AthleteWodsQueryDto } from './athlete-wod.dto.js';

/** Rota 83 (HIST-ET-022): WOD publicados visíveis ao aluno. Contrato do sprint 5: responde 501 até a etapa 2. WOD é dado de treino (L-10). */
@NoHealth()
@Controller('v1/athletes/me/wods')
export class AthleteWodsController {
  @Roles('athlete')
  @Get()
  @HttpCode(200)
  list(@Query() q: AthleteWodsQueryDto) {
    return notImplemented(q);
  }
}
