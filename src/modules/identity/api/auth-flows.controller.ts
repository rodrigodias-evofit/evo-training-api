import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';
import { Public } from '../../../platform/http/index.js';
import { InviteAcceptDto, InviteInspectDto, PasswordResetConfirmDto, PasswordResetRequestDto } from './dto/auth-flows.dto.js';

/** Rotas 3 a 6. Corpo na etapa 2 (HIST-ET-005). */
@Controller('v1/auth')
// limite de /v1/auth/*: 30 por minuto por IP com rateLimitIp (throttler 'auth' em platform/http, L-82). Vale para as quatro rotas.
export class AuthFlowsController {
  @Public()
  @Post('password-reset/request')
  @HttpCode(202)
  requestPasswordReset(@Body() body: PasswordResetRequestDto): Promise<void> {
    return notImplemented(body);
  }

  @Public()
  @Post('password-reset/confirm')
  @HttpCode(204)
  confirmPasswordReset(@Body() body: PasswordResetConfirmDto): Promise<void> {
    return notImplemented(body);
  }

  @Public()
  @Post('invites/inspect')
  @HttpCode(200)
  inspectInvite(@Body() body: InviteInspectDto) {
    return notImplemented(body);
  }

  @Public()
  @Post('invites/accept')
  @HttpCode(201)
  acceptInvite(@Body() body: InviteAcceptDto) {
    return notImplemented(body);
  }
}
