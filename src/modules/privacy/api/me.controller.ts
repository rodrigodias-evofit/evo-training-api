import { Body, Controller, HttpCode, Patch } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';
import { NoHealth } from '../../../platform/http/index.js';
import { UpdateMeDto } from './privacy.dto.js';

/**
 * Rota 8 (HIST-ET-027): o próprio usuário corrige nome, e-mail e data de nascimento. Qualquer papel. Contrato do sprint 6: responde 501 até a etapa 2.
 * A rota mora em `privacy` e usa só a porta ACCOUNT_LIFECYCLE; `privacy` não importa `identity`. GET /v1/me continua em identity.
 */
@NoHealth()
@Controller('v1/me')
export class PrivacyMeController {
  @Patch()
  @HttpCode(200)
  update(@Body() body: UpdateMeDto) {
    return notImplemented(body);
  }
}
