import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { CurrentActor, Roles, NoHealth } from '../../../platform/http/index.js';
import { Idempotent } from '../../../platform/idempotency/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { InviteAdminService } from '../app/invite-admin.service.js';
import { CreateInviteDto, InviteIdParamDto, TeamInvitesQueryDto } from './dto/team-invites.dto.js';

/** Rotas 19 a 22, só administrador. As rotas 19 e 21 exigem o cabeçalho Idempotency-Key. */
@Roles('admin')
@NoHealth()
@Controller('v1/team/invites')
export class TeamInvitesController {
  constructor(private readonly invites: InviteAdminService) {}

  @Idempotent()
  @Post()
  @HttpCode(201)
  create(@CurrentActor() actor: Actor, @Body() body: CreateInviteDto) {
    return this.invites.create(actor, body);
  }

  @Get()
  @HttpCode(200)
  list(@Query() query: TeamInvitesQueryDto) {
    return this.invites.list(query);
  }

  @Idempotent()
  @Post(':inviteId/resend')
  @HttpCode(200)
  resend(@CurrentActor() actor: Actor, @Param() params: InviteIdParamDto) {
    return this.invites.resend(actor, params.inviteId);
  }

  @Delete(':inviteId')
  @HttpCode(204)
  revoke(@Param() params: InviteIdParamDto): Promise<void> {
    return this.invites.revoke(params.inviteId);
  }
}
