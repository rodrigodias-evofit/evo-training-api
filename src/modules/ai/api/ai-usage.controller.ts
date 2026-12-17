import { Controller, Get, HttpCode, Query } from '@nestjs/common';
import { Roles } from '../../../platform/http/index.js';
import { AiUsageQuery } from '../app/usage.query.js';
import { AiUsageQueryDto } from './dto.js';

/**
 * Rota 24, só administrador, só a equipe do token. Não carrega dado de saúde (a marca @NoHealth() da HIST-ET-010 entra na junção:
 * `src/platform/http/health-route.ts` não existe nesta cópia).
 */
@Roles('admin')
@Controller('v1/team/ai-usage')
export class AiUsageController {
  constructor(private readonly usage: AiUsageQuery) {}

  @Get()
  @HttpCode(200)
  get(@Query() query: AiUsageQueryDto) {
    return this.usage.get(query.month);
  }
}
