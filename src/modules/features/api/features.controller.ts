import { Controller, Get, HttpCode } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';

/** Rota 104, qualquer usuário logado. Corpo na etapa 2 (HIST-ET-010). */
@Controller('v1/features')
export class FeaturesController {
  @Get()
  @HttpCode(200)
  all() {
    return notImplemented();
  }
}
