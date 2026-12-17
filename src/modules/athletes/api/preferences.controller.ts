import { Body, Controller, HttpCode, Put } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';
import { Roles, NoHealth } from '../../../platform/http/index.js';
import { PreferencesDto } from './dto/athlete-profile.dto.js';

/** Rota 36, só o próprio aluno. Corpo na etapa 2 (HIST-ET-011). */
@Roles('athlete')
@NoHealth()
@Controller('v1/athletes/me/preferences')
export class PreferencesController {
  @Put()
  @HttpCode(204)
  put(@Body() body: PreferencesDto) {
    return notImplemented(body);
  }
}
