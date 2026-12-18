import { Body, Controller, HttpCode, Inject, Patch } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import { CurrentActor, NoHealth, ALL_ROLES, Roles } from '../../../platform/http/index.js';
import { ACCOUNT_LIFECYCLE, type AccountLifecycle } from '../../../platform/ports/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { PasswordThrottle } from '../app/password-throttle.js';
import { UpdateMeDto } from './privacy.dto.js';

/**
 * Rota 8 (HIST-ET-027): o próprio usuário corrige nome, e-mail e data de nascimento. Qualquer papel.
 * A rota mora em `privacy` e usa só a porta ACCOUNT_LIFECYCLE; `privacy` não importa `identity`. GET /v1/me continua em identity.
 * Ordem: papel (só aluno manda `birthDate`: 422), senha atual se mudar e-mail ou nascimento (422, conta no limite de 5), uma transação.
 * E-mail de outro usuário, da mesma equipe ou de outra: 409 pelo índice único do banco. Menor de 18 anos: 422 pelo gatilho, sem gravar nada.
 * Nenhuma linha de auditoria (a lista de ações é fechada). A resposta é a mesma da rota 7.
 */
@NoHealth()
@Controller('v1/me')
export class PrivacyMeController {
  constructor(
    private readonly db: Db,
    private readonly throttle: PasswordThrottle,
    @Inject(ACCOUNT_LIFECYCLE) private readonly lifecycle: AccountLifecycle,
  ) {}

  @Roles(...ALL_ROLES)
  @Patch()
  @HttpCode(200)
  async update(@CurrentActor() actor: Actor, @Body() body: UpdateMeDto) {
    if (body.birthDate !== undefined && !actor.roles.athlete) throw new AppError('VALIDATION_FAILED', 422);
    if (body.email !== undefined || body.birthDate !== undefined) await this.throttle.check(actor.userId, body.currentPassword);
    await this.db.transaction(async () => {
      if (body.name !== undefined) await this.lifecycle.updateName(actor.userId, body.name);
      if (body.email !== undefined) await this.lifecycle.changeEmail(actor.userId, body.email.toLowerCase(), actor.sessionId);
      if (body.birthDate !== undefined) await this.lifecycle.updateBirthDate(actor.userId, body.birthDate);
    });
    return this.lifecycle.view(actor);
  }
}
