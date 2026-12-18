import { Module, type OnModuleInit } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AUTHZ_DENIED_RECORDER, AuthGuard, ContextInterceptor } from '../../platform/http/index.js';
import { PersonalDataRegistry } from '../../platform/privacy/index.js';
import { AuditModule, AuditService } from '../audit/index.js';
import { AuthController } from './api/auth.controller.js';
import { IdentityPortsModule } from './app/account-lifecycle.js';
import { ActorLoaderModule } from './app/actor-loader.js';
import { AuthFlowsController } from './api/auth-flows.controller.js';
import { MeController } from './api/me.controller.js';
import { TeamInvitesController } from './api/team-invites.controller.js';
import { TeamUsersController } from './api/team-users.controller.js';
import { InviteAcceptService } from './app/invite-accept.service.js';
import { InviteAdminService } from './app/invite-admin.service.js';
import { InviteMailer } from './app/invite-mailer.js';
import { InviteService } from './app/invite.service.js';
import { LoginService } from './app/login.service.js';
import { MeService } from './app/me.service.js';
import { PasswordResetService } from './app/password-reset.service.js';
import { PasswordService } from './app/password.service.js';
import { IdentityPrivacyParticipant } from './app/privacy.participant.js';
import { SessionService } from './app/session.service.js';
import { TeamUsersService } from './app/team-users.service.js';
import { TermsService } from './app/terms.service.js';
import { InviteRepository } from './infra/invite.repository.js';
import { PasswordResetRepository } from './infra/password-reset.repository.js';
import { SessionRepository } from './infra/session.repository.js';
import { TeamUserRepository } from './infra/team-user.repository.js';
import { TermsRepository } from './infra/terms.repository.js';
import { UserRepository } from './infra/user.repository.js';

@Module({
  imports: [AuditModule, ActorLoaderModule, IdentityPortsModule], // ActorLoaderModule: porta ACTOR_LOADER (HIST-ET-023); IdentityPortsModule: PASSWORD_VERIFIER e ACCOUNT_LIFECYCLE (HIST-ET-027)
  controllers: [AuthController, AuthFlowsController, MeController, TeamUsersController, TeamInvitesController],
  providers: [
    PasswordService,
    LoginService,
    SessionService,
    MeService,
    TermsService,
    InviteService,
    InviteMailer,
    InviteAdminService,
    InviteAcceptService,
    PasswordResetService,
    TeamUsersService,
    UserRepository,
    TeamUserRepository,
    InviteRepository,
    PasswordResetRepository,
    SessionRepository,
    TermsRepository,
    IdentityPrivacyParticipant,
    { provide: AUTHZ_DENIED_RECORDER, useExisting: AuditService },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_INTERCEPTOR, useClass: ContextInterceptor },
  ],
  exports: [PasswordService, InviteService, InviteMailer],
})
export class IdentityModule implements OnModuleInit {
  constructor(
    private readonly personalData: PersonalDataRegistry,
    private readonly participant: IdentityPrivacyParticipant,
  ) {}

  /** HIST-ET-027 (L-27): o participante de dados pessoais do módulo. */
  onModuleInit(): void {
    this.personalData.register(this.participant);
  }
}
