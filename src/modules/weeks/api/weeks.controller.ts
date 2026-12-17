import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { NoHealth, CurrentActor, Roles } from '../../../platform/http/index.js';
import { Idempotent } from '../../../platform/idempotency/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { CreateWeek } from '../app/create-week.js';
import { DeleteDraft } from '../app/delete-draft.js';
import { GetWeek } from '../app/get-week.js';
import { IntentOptions } from '../app/intent-options.js';
import { ListWeeks } from '../app/list-weeks.js';
import { SubmitDraft } from '../app/submit-draft.js';
import { AthleteIdParamDto, AthleteRefParamDto, CreateWeekDto, EmptyBodyDto, IntentOptionsQueryDto, ListWeeksQueryDto, VersionIdParamDto } from './dto.js';

/**
 * Rotas 47, 48, 49, 50, 55 e 58. Todas `@NoHealth()`: a lesão é lida por dentro, só pelo AccessGate e só com autorização em vigor, e nunca sai em resposta (L-57).
 * As rotas 51 a 54 (HIST-ET-014) e 56, 57 e 62 (HIST-ET-015) ficam em outros controladores.
 */
@NoHealth()
@Controller('v1')
export class WeeksController {
  constructor(
    private readonly intents: IntentOptions,
    private readonly create: CreateWeek,
    private readonly list: ListWeeks,
    private readonly get: GetWeek,
    private readonly submit: SubmitDraft,
    private readonly remove: DeleteDraft,
  ) {}

  @Roles('coach')
  @Get('athletes/:athleteId/weeks/intent-options')
  @HttpCode(200)
  intentOptions(@CurrentActor() actor: Actor, @Param() p: AthleteIdParamDto, @Query() q: IntentOptionsQueryDto) {
    return this.intents.get(actor, p.athleteId, q.startDate);
  }

  @Roles('coach')
  @Idempotent()
  @Post('athletes/:athleteId/weeks')
  @HttpCode(202)
  createWeek(@CurrentActor() actor: Actor, @Param() p: AthleteIdParamDto, @Body() body: CreateWeekDto) {
    return this.create.create(actor, p.athleteId, body);
  }

  @Roles('coach', 'athlete')
  @Get('athletes/:athleteId/weeks')
  @HttpCode(200)
  listWeeks(@CurrentActor() actor: Actor, @Param() p: AthleteRefParamDto, @Query() q: ListWeeksQueryDto) {
    return this.list.list(actor, p.athleteId, q);
  }

  @Roles('coach', 'athlete')
  @Get('week-versions/:versionId')
  @HttpCode(200)
  getVersion(@CurrentActor() actor: Actor, @Param() p: VersionIdParamDto) {
    return this.get.get(actor, p.versionId);
  }

  @Roles('coach')
  @Post('week-versions/:versionId/submit')
  @HttpCode(200)
  submitVersion(@CurrentActor() actor: Actor, @Param() p: VersionIdParamDto, @Body() body: EmptyBodyDto) {
    void body; // o corpo vazio só é validado: a ação não recebe campo
    return this.submit.submit(actor, p.versionId);
  }

  @Roles('coach')
  @Delete('week-versions/:versionId')
  @HttpCode(204)
  async deleteVersion(@CurrentActor() actor: Actor, @Param() p: VersionIdParamDto): Promise<void> {
    await this.remove.delete(actor, p.versionId);
  }
}
