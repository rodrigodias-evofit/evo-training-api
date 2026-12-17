import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { HealthRoute } from '../../access/index.js';
import { CurrentActor, Roles } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { ListPainAlerts } from '../app/list-pain-alerts.js';
import { MarkPainSeen } from '../app/mark-pain-seen.js';
import { AlertIdParamDto, ListPainAlertsQueryDto } from './dto.js';

/** Rotas 67 e 68. @HealthRoute('health'): a nota de dor só chega ao treinador com a autorização do aluno em vigor. */
@HealthRoute('health')
@Controller('v1')
export class PainAlertsController {
  constructor(
    private readonly list: ListPainAlerts,
    private readonly seen: MarkPainSeen,
  ) {}

  @Roles('coach')
  @Get('pain-alerts')
  @HttpCode(200)
  listAlerts(@CurrentActor() actor: Actor, @Query() q: ListPainAlertsQueryDto) {
    return this.list.list(actor, q);
  }

  @Roles('coach')
  @Post('pain-alerts/:alertId/seen')
  @HttpCode(204)
  async markSeen(@CurrentActor() actor: Actor, @Param() p: AlertIdParamDto): Promise<void> {
    await this.seen.mark(actor, p.alertId);
  }
}
