import { Controller, HttpCode, Post } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';
import { NoHealth, Roles } from '../../../platform/http/index.js';

/**
 * Rota 96 (HIST-ET-026): estimativa de gordura por foto, desligada. Contrato do sprint 6: responde 501 até a etapa 2.
 * Na etapa 2 a primeira instrução é `throw new AppError('FEATURE_DISABLED', 403)`: sem ler corpo, sem banco, sem IA.
 * `@NoHealth()`: a rota não lê nem grava dado de saúde. O 200 do contrato nunca acontece nesta versão.
 */
@NoHealth()
@Controller('v1/athletes/me/body-fat')
export class BodyFatController {
  @Roles('athlete')
  @Post()
  @HttpCode(200)
  estimate() {
    return notImplemented();
  }
}
