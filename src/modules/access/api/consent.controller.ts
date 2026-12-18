import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { CurrentActor, NoHealth, Roles, ALL_ROLES } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { AccessService } from '../app/access.service.js';
import { DecideConsentDto } from './dto/consent.dto.js';

/** Rotas 37 (qualquer usuário logado), 38 e 39 (só aluno: só o aluno decide). Estado e texto não são dado de saúde. */
@NoHealth()
@Controller('v1')
export class ConsentController {
  constructor(private readonly access: AccessService) {}

  @Roles(...ALL_ROLES)
  @Get('consents/texts')
  @HttpCode(200)
  texts() {
    return this.access.texts();
  }

  @Roles('athlete')
  @Get('athletes/me/consents')
  @HttpCode(200)
  states(@CurrentActor() actor: Actor) {
    return this.access.ownStates(actor);
  }

  @Roles('athlete')
  @Post('athletes/me/consents')
  @HttpCode(200)
  decide(@CurrentActor() actor: Actor, @Body() body: DecideConsentDto) {
    return this.access.decide(actor, body);
  }
}
