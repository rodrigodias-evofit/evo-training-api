import { Controller, Get, HttpCode, Param, Query } from '@nestjs/common';
import { CurrentActor, Roles, NoHealth, ALL_ROLES } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { AthletesService } from '../app/athletes.service.js';
import { AthleteRefParamDto, AthletesQueryDto } from './dto/athletes.dto.js';

/** Rotas 27 (administrador ou treinador) e 28 (qualquer papel; o AccessGate decide). */
@NoHealth()
@Controller('v1/athletes')
export class AthletesListController {
  constructor(private readonly athletes: AthletesService) {}

  @Roles('admin', 'coach')
  @Get()
  @HttpCode(200)
  list(@CurrentActor() actor: Actor, @Query() query: AthletesQueryDto) {
    return this.athletes.list(actor, query);
  }

  @Roles(...ALL_ROLES)
  @Get(':athleteId')
  @HttpCode(200)
  summary(@CurrentActor() actor: Actor, @Param() params: AthleteRefParamDto) {
    return this.athletes.summary(actor, params.athleteId);
  }
}
