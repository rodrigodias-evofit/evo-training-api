import { Body, Controller, Get, HttpCode, Param, Put } from '@nestjs/common';
import { CurrentActor, Roles, NoHealth, ALL_ROLES } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { ProfileService } from '../app/profile.service.js';
import { AthleteRefDto, PutProfileDto } from './dto/athlete-profile.dto.js';

/** Rota 29 (qualquer papel; o AccessGate decide) e rota 30 (só treinador vinculado). */
@NoHealth()
@Controller('v1/athletes')
export class ProfileController {
  constructor(private readonly profile: ProfileService) {}

  @Roles(...ALL_ROLES)
  @Get(':athleteId/profile')
  @HttpCode(200)
  get(@CurrentActor() actor: Actor, @Param() params: AthleteRefDto) {
    return this.profile.get(actor, params.athleteId);
  }

  @Roles('coach')
  @Put(':athleteId/profile')
  @HttpCode(200)
  put(@CurrentActor() actor: Actor, @Param() params: AthleteRefDto, @Body() body: PutProfileDto) {
    return this.profile.put(actor, params.athleteId, body);
  }
}
