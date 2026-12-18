import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { CurrentActor, Roles } from '../../../platform/http/index.js';
import { Idempotent } from '../../../platform/idempotency/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { HealthRoute } from '../../access/index.js';
import { ConfirmAnalysis } from '../app/analysis/confirm-analysis.js';
import { RequestAnalysis } from '../app/analysis/request-analysis.js';
import { ConfirmMealAnalysisDto, MealIdParamDto, RequestMealAnalysisBodyDto } from './meal.dto.js';

/**
 * Rotas 86 e 87 (HIST-ET-024): pedir e confirmar a estimativa da refeição pela foto. Só o próprio aluno. A chave `real_photo_ai` nasce desligada.
 * O aluno lê a análise no campo `analysis` do MealDto (rota 84); o treinador nunca a recebe.
 */
@Controller('v1/athletes/me/meals/:mealId/analysis')
export class AnalysisController {
  constructor(
    private readonly requestAnalysis: RequestAnalysis,
    private readonly confirmAnalysis: ConfirmAnalysis,
  ) {}

  @HealthRoute('meal_ai', 'health_diary')
  @Roles('athlete')
  @Idempotent()
  @Post()
  @HttpCode(202)
  request(@CurrentActor() actor: Actor, @Param() p: MealIdParamDto, @Body() body: RequestMealAnalysisBodyDto) {
    void body; // corpo vazio pelo contrato: o DTO só barra campo a mais (400)
    return this.requestAnalysis.run(actor, p.mealId);
  }

  @HealthRoute('meal_ai', 'health_diary')
  @Roles('athlete')
  @Post('confirm')
  @HttpCode(200)
  confirm(@CurrentActor() actor: Actor, @Param() p: MealIdParamDto, @Body() body: ConfirmMealAnalysisDto) {
    return this.confirmAnalysis.run(actor, p.mealId, body);
  }
}
