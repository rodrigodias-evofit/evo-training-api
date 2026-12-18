import { Controller, Get, HttpCode, Query } from '@nestjs/common';
import { CurrentActor, NoHealth, Roles } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { AthleteWodMapper } from '../app/athlete-wod.mapper.js';
import { AthleteWodsQueryDto } from './athlete-wod.dto.js';

/** Rota 83 (HIST-ET-022): WOD publicados visíveis ao aluno, com o resultado dele e o estado do PDF. WOD é dado de treino (L-10). */
@NoHealth()
@Controller('v1/athletes/me/wods')
export class AthleteWodsController {
  constructor(private readonly mapper: AthleteWodMapper) {}

  @Roles('athlete')
  @Get()
  @HttpCode(200)
  async list(@CurrentActor() actor: Actor, @Query() q: AthleteWodsQueryDto) {
    return { items: await this.mapper.list(actor.userId, { sinceDays: q.sinceDays }) };
  }
}
