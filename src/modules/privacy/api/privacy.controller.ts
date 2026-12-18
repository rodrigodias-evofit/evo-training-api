import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { NotFoundError } from '../../../platform/errors/index.js';
import { CurrentActor, NoHealth, Public, Roles, SignedLinkGuard, type SignedLinkRequest } from '../../../platform/http/index.js';
import { Idempotent } from '../../../platform/idempotency/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { AccessHistoryService } from '../app/access-history.service.js';
import { parseExportLink } from '../app/download-token.js';
import { EraseService } from '../app/erase.service.js';
import { ExportService } from '../app/export.service.js';
import { NoticeService } from '../app/notice.service.js';
import {
  AccessHistoryQueryDto, EXPORT_FILE_HEADERS, ExportIdParamDto, NOTICE_CACHE_CONTROL, PasswordRequestDto, RequestExportBodyDto,
} from './privacy.dto.js';

/** Guarda do link assinado da rota 100: a mesma da rota 90 (HIST-ET-023), com o segredo PHOTO_LINK_SECRET. */
const ExportLinkGuard = SignedLinkGuard({ parse: parseExportLink, secret: 'PHOTO_LINK_SECRET', purpose: 'export' });

/**
 * Rotas 97 a 103 (HIST-ET-027): exportar os dados, apagar a conta, histórico de acesso e aviso de privacidade.
 * Todas levam `@NoHealth()`: o aluno só atua sobre os próprios dados, por actor.userId,
 * e nenhum parâmetro de rota escolhe o aluno. Por isso estas rotas não usam o AccessGate.
 */
@NoHealth()
@Controller('v1')
export class PrivacyController {
  constructor(
    private readonly exports: ExportService,
    private readonly erase: EraseService,
    private readonly history: AccessHistoryService,
    private readonly notices: NoticeService,
  ) {}

  /** Rota 97. */
  @Roles('athlete')
  @Idempotent()
  @Post('me/exports')
  @HttpCode(202)
  requestExport(@CurrentActor() actor: Actor, @Body() body: RequestExportBodyDto) {
    void body; // o corpo é vazio: só passa pela validação do contrato (campo a mais: 400)
    return this.exports.request(actor);
  }

  /** Rota 98. */
  @Roles('athlete')
  @Get('me/exports')
  @HttpCode(200)
  listExports(@CurrentActor() actor: Actor) {
    return this.exports.list(actor);
  }

  /** Rota 99. POST porque leva a senha (L-46, L-63). */
  @Roles('athlete')
  @Post('me/exports/:exportId/link')
  @HttpCode(200)
  exportLink(@CurrentActor() actor: Actor, @Param() p: ExportIdParamDto, @Body() body: PasswordRequestDto) {
    return this.exports.link(actor, p.exportId, body.password);
  }

  /**
   * Rota 100: link assinado, sem `Authorization`. Por isso `@Public()`: quem autentica é a guarda do link (a mesma da rota 90),
   * que confere a assinatura antes de tudo e responde 404 para qualquer valor alterado. Aqui não há validação de parâmetro: um 400 diria mais que o 404.
   */
  @Public()
  @UseGuards(ExportLinkGuard)
  @Get('me/exports/:exportId/download')
  @HttpCode(200)
  async download(@Req() req: SignedLinkRequest, @Param('exportId') exportId: string, @Res({ passthrough: true }) res: Response) {
    if (!req.signedLink) throw new NotFoundError(); // a guarda não gravou o link: o mesmo 404 do contrato, como na rota 90
    const zip = await this.exports.download(req.signedLink.userId, exportId);
    res.set({ 'Content-Type': EXPORT_FILE_HEADERS.contentType, 'Content-Disposition': EXPORT_FILE_HEADERS.disposition, 'Cache-Control': EXPORT_FILE_HEADERS.cacheControl, 'X-Content-Type-Options': 'nosniff' });
    return new StreamableFile(zip, { type: EXPORT_FILE_HEADERS.contentType, disposition: EXPORT_FILE_HEADERS.disposition });
  }

  /** Rota 101. */
  @Roles('athlete')
  @Idempotent()
  @Post('me/deletion')
  @HttpCode(202)
  requestDeletion(@CurrentActor() actor: Actor, @Body() body: PasswordRequestDto) {
    return this.erase.request(actor, body.password);
  }

  /** Rota 102. */
  @Roles('athlete')
  @Get('me/access-history')
  @HttpCode(200)
  accessHistory(@CurrentActor() actor: Actor, @Query() q: AccessHistoryQueryDto) {
    return this.history.page(actor, q);
  }

  /** Rota 103: pública, sem equipe. Fica no limite comum por IP, como pedido sem token. */
  @Public()
  @Get('privacy/notice')
  @HttpCode(200)
  notice(@Res({ passthrough: true }) res: Response) {
    res.set('Cache-Control', NOTICE_CACHE_CONTROL);
    return this.notices.notice();
  }
}
