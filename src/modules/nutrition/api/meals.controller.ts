import { Controller, Get, HttpCode, Param, Query } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';
import { Roles } from '../../../platform/http/index.js';
import { HealthRoute } from '../../access/index.js';
import { ListMealsQueryDto, MealSummaryQueryDto, MealsAthleteParamDto } from './meal.dto.js';

/** Rotas 84 e 85 (HIST-ET-023): refeições e resumo do dia. Contrato do sprint 5: respondem 501 até a etapa 2. */
@Controller('v1/athletes/:athleteId/meals')
export class MealsController {
  @HealthRoute('health', 'health_diary')
  @Roles('athlete', 'coach')
  @Get()
  @HttpCode(200)
  list(@Param() p: MealsAthleteParamDto, @Query() q: ListMealsQueryDto) {
    return notImplemented(p, q);
  }

  @HealthRoute('health', 'health_diary')
  @Roles('athlete', 'coach')
  @Get('summary')
  @HttpCode(200)
  summary(@Param() p: MealsAthleteParamDto, @Query() q: MealSummaryQueryDto) {
    return notImplemented(p, q);
  }
}
