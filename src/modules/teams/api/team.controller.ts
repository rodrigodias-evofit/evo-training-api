import { Body, Controller, Get, HttpCode, Patch } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';
import { Roles } from '../../../platform/http/index.js';
import { UpdateTeamDto } from './dto/team.dto.js';

/** Rotas 15 (qualquer usuário) e 16 (administrador). Corpo na etapa 2 (HIST-ET-005). */
@Controller('v1/team')
export class TeamController {
  @Get()
  @HttpCode(200)
  get() {
    return notImplemented();
  }

  @Roles('admin')
  @Patch()
  @HttpCode(200)
  update(@Body() body: UpdateTeamDto) {
    return notImplemented(body);
  }
}
