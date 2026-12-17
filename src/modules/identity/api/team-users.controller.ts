import { Body, Controller, Get, HttpCode, Param, Patch, Query } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';
import { Roles } from '../../../platform/http/index.js';
import { TeamUsersQueryDto, UpdateUserDto, UserIdParamDto } from './dto/team-users.dto.js';

/** Rotas 17 e 18, só administrador. Corpo na etapa 2 (HIST-ET-005). */
@Roles('admin')
@Controller('v1/team/users')
export class TeamUsersController {
  @Get()
  @HttpCode(200)
  list(@Query() query: TeamUsersQueryDto) {
    return notImplemented(query);
  }

  @Patch(':userId')
  @HttpCode(200)
  update(@Param() params: UserIdParamDto, @Body() body: UpdateUserDto) {
    return notImplemented(params, body);
  }
}
