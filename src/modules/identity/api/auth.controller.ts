import { Body, Controller, Headers, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { clientIp, CurrentActor, Public, NoHealth, ALL_ROLES, Roles } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { LoginService } from '../app/login.service.js';
import { SessionService } from '../app/session.service.js';
import { LoginDto } from './dto/auth.dto.js';

@NoHealth()
@Controller('v1/auth')
// limite de /v1/auth/*: 30 por minuto por IP (throttler 'auth' em platform/http, L-82)
export class AuthController {
  constructor(
    private readonly login_: LoginService,
    private readonly sessions: SessionService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  login(@Body() body: LoginDto, @Req() req: Request, @Headers('user-agent') userAgent?: string) {
    return this.login_.login(body, clientIp(req), userAgent);
  }

  @Roles(...ALL_ROLES)
  @Post('logout')
  @HttpCode(204)
  logout(@CurrentActor() actor: Actor): Promise<void> {
    return this.sessions.logout(actor);
  }
}
