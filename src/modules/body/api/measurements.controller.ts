import { Controller, Get, HttpCode, Param, Query } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';
import { Roles } from '../../../platform/http/index.js';
import { HealthRoute } from '../../access/index.js';
import { ListMeasurementsQueryDto, MeasurementsAthleteParamDto } from './measurement.dto.js';

/** Rota 92 (HIST-ET-025): medidas corporais do aluno. Contrato do sprint 6: responde 501 até a etapa 2. */
@Controller('v1/athletes/:athleteId/measurements')
export class MeasurementsController {
  @HealthRoute('health', 'health_diary')
  @Roles('athlete', 'coach')
  @Get()
  @HttpCode(200)
  list(@Param() p: MeasurementsAthleteParamDto, @Query() q: ListMeasurementsQueryDto) {
    return notImplemented(p, q);
  }
}
