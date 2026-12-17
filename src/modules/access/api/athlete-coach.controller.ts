import { Body, Controller, HttpCode, Param, Put } from '@nestjs/common';
import { CurrentActor, Roles, NoHealth } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { LinkService } from '../app/link.service.js';
import { AthleteIdParamDto, ChangeCoachDto } from './dto/athlete-coach.dto.js';

/** Rota 23, só administrador. */
@Roles('admin')
@NoHealth()
@Controller('v1/team/athletes')
export class AthleteCoachController {
  constructor(private readonly links: LinkService) {}

  @Put(':athleteId/coach')
  @HttpCode(200)
  change(@CurrentActor() actor: Actor, @Param() params: AthleteIdParamDto, @Body() body: ChangeCoachDto) {
    return this.links.change(params.athleteId, body.coachId, actor);
  }
}
