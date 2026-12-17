import { Body, Controller, Headers, HttpCode, Post } from '@nestjs/common';
import { Public, NoHealth } from '../../../platform/http/index.js';
import { InviteAcceptService } from '../app/invite-accept.service.js';
import { PasswordResetService } from '../app/password-reset.service.js';
import { InviteAcceptDto, InviteInspectDto, PasswordResetConfirmDto, PasswordResetRequestDto } from './dto/auth-flows.dto.js';

/** Rotas 3 a 6. */
@NoHealth()
@Controller('v1/auth')
// limite de /v1/auth/*: 30 por minuto por IP com rateLimitIp (throttler 'auth' em platform/http, L-82). Vale para as quatro rotas.
export class AuthFlowsController {
  constructor(
    private readonly resets: PasswordResetService,
    private readonly accept_: InviteAcceptService,
  ) {}

  @Public()
  @Post('password-reset/request')
  @HttpCode(202)
  requestPasswordReset(@Body() body: PasswordResetRequestDto): Promise<void> {
    return this.resets.request(body.email);
  }

  @Public()
  @Post('password-reset/confirm')
  @HttpCode(204)
  confirmPasswordReset(@Body() body: PasswordResetConfirmDto): Promise<void> {
    return this.resets.confirm(body.token, body.newPassword);
  }

  @Public()
  @Post('invites/inspect')
  @HttpCode(200)
  inspectInvite(@Body() body: InviteInspectDto) {
    return this.accept_.inspect(body.token);
  }

  @Public()
  @Post('invites/accept')
  @HttpCode(201)
  acceptInvite(@Body() body: InviteAcceptDto, @Headers('user-agent') userAgent?: string) {
    return this.accept_.accept(body, userAgent);
  }
}
