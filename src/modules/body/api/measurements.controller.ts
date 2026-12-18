import { Controller, Get, HttpCode, Param, Query } from '@nestjs/common';
import { CurrentActor, Roles } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { HealthRoute } from '../../access/index.js';
import { MeasurementService } from '../app/measurement.service.js';
import { ListMeasurementsQueryDto, MeasurementsAthleteParamDto } from './measurement.dto.js';

/** Rota 92 (HIST-ET-025): medidas corporais do aluno. `:athleteId` aceita `me` (só o aluno). A gravação é pela entidade `measurement` (rota 64). */
@Controller('v1/athletes/:athleteId/measurements')
export class MeasurementsController {
  constructor(private readonly measurements: MeasurementService) {}

  @HealthRoute('health', 'health_diary')
  @Roles('athlete', 'coach')
  @Get()
  @HttpCode(200)
  list(@CurrentActor() actor: Actor, @Param() p: MeasurementsAthleteParamDto, @Query() q: ListMeasurementsQueryDto) {
    return this.measurements.list(actor, p.athleteId, q);
  }
}
