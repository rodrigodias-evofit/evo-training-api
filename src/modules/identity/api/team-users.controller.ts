import { Body, Controller, Get, HttpCode, Param, Patch, Query } from '@nestjs/common';
import { Roles, NoHealth } from '../../../platform/http/index.js';
import { TeamUsersService } from '../app/team-users.service.js';
import { TeamUsersQueryDto, UpdateUserDto, UserIdParamDto } from './dto/team-users.dto.js';

/** Rotas 17 e 18, só administrador. */
@Roles('admin')
@NoHealth()
@Controller('v1/team/users')
export class TeamUsersController {
  constructor(private readonly users: TeamUsersService) {}

  @Get()
  @HttpCode(200)
  list(@Query() query: TeamUsersQueryDto) {
    return this.users.list(query);
  }

  @Patch(':userId')
  @HttpCode(200)
  update(@Param() params: UserIdParamDto, @Body() body: UpdateUserDto) {
    return this.users.update(params.userId, body);
  }
}
