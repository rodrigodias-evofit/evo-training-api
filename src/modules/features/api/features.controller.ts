import { Controller, Get, HttpCode } from '@nestjs/common';
import { NoHealth } from '../../../platform/http/index.js';
import { FeaturesService } from '../app/features.service.js';

/** Rota 104, qualquer usuário logado. */
@NoHealth()
@Controller('v1/features')
export class FeaturesController {
  constructor(private readonly features: FeaturesService) {}

  @Get()
  @HttpCode(200)
  all() {
    return this.features.all();
  }
}
