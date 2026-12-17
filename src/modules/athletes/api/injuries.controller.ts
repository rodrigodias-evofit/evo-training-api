import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { HealthRoute } from '../../access/index.js';
import { CurrentActor, Roles } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { InjuryService } from '../app/injury.service.js';
import { AthleteInjuryParamDto, AthleteRefDto, CreateInjuryDto, UpdateInjuryDto } from './dto/athlete-profile.dto.js';

/**
 * Rotas 33 a 35, dado de saúde: treinador vinculado ou o próprio aluno, e só com a autorização `health`.
 * O administrador nunca entra (o papel nem chega ao serviço, e o gate nega concessão de saúde a ele).
 */
@Roles('coach', 'athlete')
@HealthRoute('health')
@Controller('v1/athletes')
export class InjuriesController {
  constructor(private readonly injuries: InjuryService) {}

  @Get(':athleteId/injuries')
  @HttpCode(200)
  list(@CurrentActor() actor: Actor, @Param() params: AthleteRefDto) {
    return this.injuries.list(actor, params.athleteId);
  }

  @Post(':athleteId/injuries')
  @HttpCode(201)
  create(@CurrentActor() actor: Actor, @Param() params: AthleteRefDto, @Body() body: CreateInjuryDto) {
    return this.injuries.create(actor, params.athleteId, body);
  }

  @Patch(':athleteId/injuries/:injuryId')
  @HttpCode(200)
  update(@CurrentActor() actor: Actor, @Param() params: AthleteInjuryParamDto, @Body() body: UpdateInjuryDto) {
    return this.injuries.update(actor, params.athleteId, params.injuryId, body);
  }
}
