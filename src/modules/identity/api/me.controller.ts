import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { CurrentActor, NoHealth } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { MeService } from '../app/me.service.js';
import { SessionService } from '../app/session.service.js';
import { TermsService } from '../app/terms.service.js';
import { ChangePasswordDto, SessionIdParamDto, TermsAcceptanceDto } from './dto/me.dto.js';

@NoHealth()
@Controller('v1/me')
export class MeController {
  constructor(
    private readonly me_: MeService,
    private readonly sessions: SessionService,
    private readonly terms_: TermsService,
  ) {}

  @Get()
  me(@CurrentActor() actor: Actor) {
    return this.me_.me(actor);
  }

  @Post('password')
  @HttpCode(204)
  changePassword(@CurrentActor() actor: Actor, @Body() body: ChangePasswordDto): Promise<void> {
    return this.me_.changePassword(actor, body.currentPassword, body.newPassword);
  }

  @Get('sessions')
  listSessions(@CurrentActor() actor: Actor) {
    return this.sessions.list(actor);
  }

  @Delete('sessions/:sessionId')
  @HttpCode(204)
  revokeSession(@CurrentActor() actor: Actor, @Param() params: SessionIdParamDto): Promise<void> {
    return this.sessions.revoke(actor, params.sessionId);
  }

  @Delete('sessions')
  @HttpCode(204)
  revokeOtherSessions(@CurrentActor() actor: Actor): Promise<void> {
    return this.sessions.revokeOthers(actor);
  }

  @Get('terms')
  terms(@CurrentActor() actor: Actor) {
    return this.terms_.documents(actor);
  }

  @Post('terms-acceptances')
  @HttpCode(204)
  acceptTerms(@CurrentActor() actor: Actor, @Body() body: TermsAcceptanceDto): Promise<void> {
    return this.terms_.accept(actor, body.docKind, body.version);
  }
}
