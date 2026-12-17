import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';
import { Roles } from '../../../platform/http/index.js';
import { AthleteInjuryParamDto, AthleteRefDto, CreateInjuryDto, UpdateInjuryDto } from './dto/athlete-profile.dto.js';

/**
 * Rotas 33 a 35, dado de saúde: treinador vinculado ou o próprio aluno, e só com a autorização `health`.
 * Administrador nunca entra. Corpo na etapa 2 (HIST-ET-011); a marca @HealthRoute('health') vem com a HIST-ET-010.
 */
@Roles('coach', 'athlete')
@Controller('v1/athletes')
export class InjuriesController {
  @Get(':athleteId/injuries')
  @HttpCode(200)
  list(@Param() params: AthleteRefDto) {
    return notImplemented(params);
  }

  @Post(':athleteId/injuries')
  @HttpCode(201)
  create(@Param() params: AthleteRefDto, @Body() body: CreateInjuryDto) {
    return notImplemented(params, body);
  }

  @Patch(':athleteId/injuries/:injuryId')
  @HttpCode(200)
  update(@Param() params: AthleteInjuryParamDto, @Body() body: UpdateInjuryDto) {
    return notImplemented(params, body);
  }
}
