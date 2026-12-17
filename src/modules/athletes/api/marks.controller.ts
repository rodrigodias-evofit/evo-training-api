import { Body, Controller, Get, HttpCode, Param, Put } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';
import { Roles, NoHealth } from '../../../platform/http/index.js';
import { AthleteMarkParamDto, AthleteRefDto, PutMarkDto } from './dto/athlete-profile.dto.js';

/** Rotas 31 e 32, treinador vinculado ou o próprio aluno. Corpo na etapa 2 (HIST-ET-011). */
@Roles('coach', 'athlete')
@NoHealth()
@Controller('v1/athletes')
export class MarksController {
  @Get(':athleteId/marks')
  @HttpCode(200)
  list(@Param() params: AthleteRefDto) {
    return notImplemented(params);
  }

  @Put(':athleteId/marks/:exerciseId')
  @HttpCode(200)
  put(@Param() params: AthleteMarkParamDto, @Body() body: PutMarkDto) {
    return notImplemented(params, body);
  }
}
