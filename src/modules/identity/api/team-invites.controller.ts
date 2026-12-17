import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';
import { Roles } from '../../../platform/http/index.js';
import { CreateInviteDto, InviteIdParamDto, TeamInvitesQueryDto } from './dto/team-invites.dto.js';

/** Rotas 19 a 22, só administrador. Corpo na etapa 2 (HIST-ET-005). As rotas 19 e 21 ganham @Idempotent() na etapa 2. */
@Roles('admin')
@Controller('v1/team/invites')
export class TeamInvitesController {
  @Post()
  @HttpCode(201)
  create(@Body() body: CreateInviteDto) {
    return notImplemented(body);
  }

  @Get()
  @HttpCode(200)
  list(@Query() query: TeamInvitesQueryDto) {
    return notImplemented(query);
  }

  @Post(':inviteId/resend')
  @HttpCode(200)
  resend(@Param() params: InviteIdParamDto) {
    return notImplemented(params);
  }

  @Delete(':inviteId')
  @HttpCode(204)
  revoke(@Param() params: InviteIdParamDto): Promise<void> {
    return notImplemented(params);
  }
}
