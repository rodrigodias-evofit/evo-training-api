import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { NoHealth, CurrentActor, Roles } from '../../../platform/http/index.js';
import { Idempotent } from '../../../platform/idempotency/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { ApproveWeek } from '../app/approve.js';
import { CurrentWeek } from '../app/current-week.js';
import { NewVersion } from '../app/new-version.js';
import { ApproveDto } from './approve.dto.js';
import { EmptyBodyDto, VersionIdParamDto } from './dto.js';

/**
 * Rotas 56, 57 e 62 (HIST-ET-015). Todas `@NoHealth()`: a lesão é lida por dentro, só pelo AccessGate e só com autorização em vigor,
 * e nunca sai em resposta (L-57).
 */
@NoHealth()
@Controller('v1')
export class ApproveController {
  constructor(
    private readonly approveWeek: ApproveWeek,
    private readonly newVersion: NewVersion,
    private readonly current: CurrentWeek,
  ) {}

  @Roles('coach')
  @Idempotent()
  @Post('week-versions/:versionId/approve')
  @HttpCode(200)
  approve(@CurrentActor() actor: Actor, @Param() p: VersionIdParamDto, @Body() body: ApproveDto) {
    return this.approveWeek.approve(actor, p.versionId, body);
  }

  @Roles('coach')
  @Idempotent()
  @Post('week-versions/:versionId/new-version')
  @HttpCode(201)
  createNewVersion(@CurrentActor() actor: Actor, @Param() p: VersionIdParamDto, @Body() body: EmptyBodyDto) {
    void body; // o corpo vazio só é validado
    return this.newVersion.create(actor, p.versionId);
  }

  @Roles('athlete')
  @Get('athletes/me/weeks/current')
  @HttpCode(200)
  currentWeek(@CurrentActor() actor: Actor) {
    return this.current.get(actor);
  }
}
