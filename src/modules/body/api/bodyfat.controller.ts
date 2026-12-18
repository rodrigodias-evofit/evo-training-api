import { Controller, HttpCode, Post } from '@nestjs/common';
import { AppError } from '../../../platform/errors/index.js';
import { NoHealth, Roles } from '../../../platform/http/index.js';

/**
 * Rota 96 (HIST-ET-026): estimativa de gordura por foto, desligada. A primeira instrução lança FEATURE_DISABLED: sem ler o corpo, sem banco,
 * sem IA, sem gravar pedido de IA, mesmo com a chave `body_fat_estimate` ligada e com a autorização (e) `bodyfat`. O controlador não recebe
 * nenhuma dependência, e o módulo `body` não importa o módulo `ai`. Não existe tabela nem caso de uso de gordura.
 * `@NoHealth()`: a rota não lê nem grava dado de saúde. O 200 do contrato nunca acontece nesta versão.
 */
@NoHealth()
@Controller('v1/athletes/me/body-fat')
export class BodyFatController {
  @Roles('athlete')
  @Post()
  @HttpCode(200)
  estimate(): never {
    throw new AppError('FEATURE_DISABLED', 403);
  }
}
