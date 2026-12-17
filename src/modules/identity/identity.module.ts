import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AUTHZ_DENIED_RECORDER, AuthGuard, ContextInterceptor } from '../../platform/http/index.js';
import { AuditModule, AuditService } from '../audit/index.js';
import { AuthController } from './api/auth.controller.js';
import { AuthFlowsController } from './api/auth-flows.controller.js';
import { MeController } from './api/me.controller.js';
import { TeamInvitesController } from './api/team-invites.controller.js';
import { TeamUsersController } from './api/team-users.controller.js';
import { LoginService } from './app/login.service.js';
import { MeService } from './app/me.service.js';
import { PasswordService } from './app/password.service.js';
import { SessionService } from './app/session.service.js';
import { TermsService } from './app/terms.service.js';
import { SessionRepository } from './infra/session.repository.js';
import { TermsRepository } from './infra/terms.repository.js';
import { UserRepository } from './infra/user.repository.js';

@Module({
  imports: [AuditModule],
  controllers: [AuthController, AuthFlowsController, MeController, TeamUsersController, TeamInvitesController],
  providers: [
    PasswordService,
    LoginService,
    SessionService,
    MeService,
    TermsService,
    UserRepository,
    SessionRepository,
    TermsRepository,
    { provide: AUTHZ_DENIED_RECORDER, useExisting: AuditService },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_INTERCEPTOR, useClass: ContextInterceptor },
  ],
  exports: [PasswordService],
})
export class IdentityModule {}
