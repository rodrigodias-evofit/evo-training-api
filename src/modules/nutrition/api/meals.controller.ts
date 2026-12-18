import { Controller, Get, HttpCode, Param, Query } from '@nestjs/common';
import { CurrentActor, Roles } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { HealthRoute } from '../../access/index.js';
import { MealsService } from '../app/meals.service.js';
import { ListMealsQueryDto, MealSummaryQueryDto, MealsAthleteParamDto } from './meal.dto.js';

/** Rotas 84 e 85 (HIST-ET-023): refeições e resumo do dia. `:athleteId` aceita `me` (só o aluno). */
@Controller('v1/athletes/:athleteId/meals')
export class MealsController {
  constructor(private readonly meals: MealsService) {}

  @HealthRoute('health', 'health_diary')
  @Roles('athlete', 'coach')
  @Get()
  @HttpCode(200)
  list(@CurrentActor() actor: Actor, @Param() p: MealsAthleteParamDto, @Query() q: ListMealsQueryDto) {
    return this.meals.list(actor, p.athleteId, q);
  }

  @HealthRoute('health', 'health_diary')
  @Roles('athlete', 'coach')
  @Get('summary')
  @HttpCode(200)
  summary(@CurrentActor() actor: Actor, @Param() p: MealsAthleteParamDto, @Query() q: MealSummaryQueryDto) {
    return this.meals.summary(actor, p.athleteId, q.date);
  }
}
