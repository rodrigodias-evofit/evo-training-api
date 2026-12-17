import { Body, Controller, Get, HttpCode, Param, Put } from '@nestjs/common';
import { CurrentActor, Roles, NoHealth } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { MarksService } from '../app/marks.service.js';
import { AthleteMarkParamDto, AthleteRefDto, PutMarkDto } from './dto/athlete-profile.dto.js';

/** Rotas 31 e 32, treinador vinculado ou o próprio aluno. */
@Roles('coach', 'athlete')
@NoHealth()
@Controller('v1/athletes')
export class MarksController {
  constructor(private readonly marks: MarksService) {}

  @Get(':athleteId/marks')
  @HttpCode(200)
  list(@CurrentActor() actor: Actor, @Param() params: AthleteRefDto) {
    return this.marks.list(actor, params.athleteId);
  }

  @Put(':athleteId/marks/:exerciseId')
  @HttpCode(200)
  put(@CurrentActor() actor: Actor, @Param() params: AthleteMarkParamDto, @Body() body: PutMarkDto) {
    return this.marks.put(actor, params.athleteId, params.exerciseId, body);
  }
}
