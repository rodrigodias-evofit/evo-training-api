import { Body, Controller, Get, HttpCode, Patch } from '@nestjs/common';
import { Roles, NoHealth, ALL_ROLES } from '../../../platform/http/index.js';
import { TeamsService } from '../app/teams.service.js';
import { UpdateTeamDto } from './dto/team.dto.js';

/** Rotas 15 (qualquer usuário) e 16 (administrador). */
@NoHealth()
@Controller('v1/team')
export class TeamController {
  constructor(private readonly teams: TeamsService) {}

  @Roles(...ALL_ROLES)
  @Get()
  @HttpCode(200)
  get() {
    return this.teams.get();
  }

  @Roles('admin')
  @Patch()
  @HttpCode(200)
  update(@Body() body: UpdateTeamDto) {
    return this.teams.update(body);
  }
}
