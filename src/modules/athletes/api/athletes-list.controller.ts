import { Controller, Get, HttpCode, Param, Query } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';
import { Roles } from '../../../platform/http/index.js';
import { AthleteRefParamDto, AthletesQueryDto } from './dto/athletes.dto.js';

/** Rotas 27 (administrador ou treinador) e 28 (qualquer papel; o AccessGate decide). Corpo na etapa 2 (HIST-ET-006). */
@Controller('v1/athletes')
export class AthletesListController {
  @Roles('admin', 'coach')
  @Get()
  @HttpCode(200)
  list(@Query() query: AthletesQueryDto) {
    return notImplemented(query);
  }

  @Get(':athleteId')
  @HttpCode(200)
  summary(@Param() params: AthleteRefParamDto) {
    return notImplemented(params);
  }
}
