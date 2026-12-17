import { Body, Controller, Get, HttpCode, Param, Put } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';
import { Roles, NoHealth } from '../../../platform/http/index.js';
import { AthleteRefDto, PutProfileDto } from './dto/athlete-profile.dto.js';

/** Rota 29 (qualquer papel; o AccessGate decide) e rota 30 (só treinador vinculado). Corpo na etapa 2 (HIST-ET-011). */
@NoHealth()
@Controller('v1/athletes')
export class ProfileController {
  @Get(':athleteId/profile')
  @HttpCode(200)
  get(@Param() params: AthleteRefDto) {
    return notImplemented(params);
  }

  @Roles('coach')
  @Put(':athleteId/profile')
  @HttpCode(200)
  put(@Param() params: AthleteRefDto, @Body() body: PutProfileDto) {
    return notImplemented(params, body);
  }
}
