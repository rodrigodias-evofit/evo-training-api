import { Body, Controller, HttpCode, Param, Put } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';
import { Roles } from '../../../platform/http/index.js';
import { AthleteIdParamDto, ChangeCoachDto } from './dto/athlete-coach.dto.js';

/** Rota 23, só administrador. Corpo na etapa 2 (HIST-ET-006). */
@Roles('admin')
@Controller('v1/team/athletes')
export class AthleteCoachController {
  @Put(':athleteId/coach')
  @HttpCode(200)
  change(@Param() params: AthleteIdParamDto, @Body() body: ChangeCoachDto) {
    return notImplemented(params, body);
  }
}
