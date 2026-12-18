import { Module } from '@nestjs/common';
import { AnalysisController } from './api/analysis.controller.js';
import { MealsController } from './api/meals.controller.js';

/** Refeições (HIST-ET-023) e análise de refeição por foto (HIST-ET-024). O contrato do sprint 5 registra só as rotas (501). */
@Module({
  controllers: [MealsController, AnalysisController],
})
export class NutritionModule {}
