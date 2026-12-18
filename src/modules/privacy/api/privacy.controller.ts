import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';
import { NoHealth, Public, Roles } from '../../../platform/http/index.js';
import { Idempotent } from '../../../platform/idempotency/index.js';
import { AccessHistoryQueryDto, ExportIdParamDto, PasswordRequestDto, RequestExportBodyDto } from './privacy.dto.js';

/**
 * Rotas 97 a 103 (HIST-ET-027): exportar os dados, apagar a conta, histórico de acesso e aviso de privacidade.
 * Contrato do sprint 6: respondem 501 até a etapa 2. Todas levam `@NoHealth()`: o aluno só atua sobre os próprios dados, por actor.userId,
 * e nenhum parâmetro de rota escolhe o aluno. Por isso estas rotas não usam o AccessGate.
 */
@NoHealth()
@Controller('v1')
export class PrivacyController {
  /** Rota 97. */
  @Roles('athlete')
  @Idempotent()
  @Post('me/exports')
  @HttpCode(202)
  requestExport(@Body() body: RequestExportBodyDto) {
    return notImplemented(body);
  }

  /** Rota 98. */
  @Roles('athlete')
  @Get('me/exports')
  @HttpCode(200)
  listExports() {
    return notImplemented();
  }

  /** Rota 99. POST porque leva a senha (L-46, L-63). */
  @Roles('athlete')
  @Post('me/exports/:exportId/link')
  @HttpCode(200)
  exportLink(@Param() p: ExportIdParamDto, @Body() body: PasswordRequestDto) {
    return notImplemented(p, body);
  }

  /**
   * Rota 100: link assinado, sem `Authorization`. Por isso `@Public()`: quem autentica é a guarda do link (etapa 2, a mesma da rota 90),
   * que confere a assinatura antes de tudo e responde 404 para qualquer valor alterado. Aqui não há validação de parâmetro: um 400 diria mais que o 404.
   */
  @Public()
  @Get('me/exports/:exportId/download')
  @HttpCode(200)
  download() {
    return notImplemented();
  }

  /** Rota 101. */
  @Roles('athlete')
  @Idempotent()
  @Post('me/deletion')
  @HttpCode(202)
  requestDeletion(@Body() body: PasswordRequestDto) {
    return notImplemented(body);
  }

  /** Rota 102. */
  @Roles('athlete')
  @Get('me/access-history')
  @HttpCode(200)
  accessHistory(@Query() q: AccessHistoryQueryDto) {
    return notImplemented(q);
  }

  /** Rota 103: pública, sem equipe. Fica no limite comum por IP, como pedido sem token. */
  @Public()
  @Get('privacy/notice')
  @HttpCode(200)
  notice() {
    return notImplemented();
  }
}
