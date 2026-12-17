import { Controller, Get, HttpCode, Query } from '@nestjs/common';
import { NoHealth, Roles } from '../../../platform/http/index.js';
import { AiUsageQuery } from '../app/usage.query.js';
import { AiUsageQueryDto } from './dto.js';

/** Rota 24, só administrador, só a equipe do token. Não carrega dado de saúde. */
@Roles('admin')
@NoHealth()
@Controller('v1/team/ai-usage')
export class AiUsageController {
  constructor(private readonly usage: AiUsageQuery) {}

  @Get()
  @HttpCode(200)
  get(@Query() query: AiUsageQueryDto) {
    return this.usage.get(query.month);
  }
}
