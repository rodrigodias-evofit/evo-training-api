import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';
import { Roles } from '../../../platform/http/index.js';
import { Idempotent } from '../../../platform/idempotency/index.js';
import { HealthRoute } from '../../access/index.js';
import { ConfirmMealAnalysisDto, MealIdParamDto, RequestMealAnalysisBodyDto } from './meal.dto.js';

/** Rotas 86 e 87 (HIST-ET-024): pedir e confirmar a estimativa da refeição pela foto. Contrato do sprint 5: respondem 501 até a etapa 2. */
@Controller('v1/athletes/me/meals/:mealId/analysis')
export class AnalysisController {
  @HealthRoute('meal_ai', 'health_diary')
  @Roles('athlete')
  @Idempotent()
  @Post()
  @HttpCode(202)
  request(@Param() p: MealIdParamDto, @Body() body: RequestMealAnalysisBodyDto) {
    return notImplemented(p, body);
  }

  @HealthRoute('meal_ai', 'health_diary')
  @Roles('athlete')
  @Post('confirm')
  @HttpCode(200)
  confirm(@Param() p: MealIdParamDto, @Body() body: ConfirmMealAnalysisDto) {
    return notImplemented(p, body);
  }
}
