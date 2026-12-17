import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentActor, NoHealth, Roles } from '../../../platform/http/index.js';
import { Idempotent } from '../../../platform/idempotency/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { PdfRoutes } from '../app/pdf-routes.js';
import { PDF_FILE_HEADERS, PdfMetaQueryDto, PdfRequestBodyDto, PdfVersionParamDto } from './dto.js';

/** Rotas 59 e 60 (HIST-ET-017). `@NoHealth()`: o PDF não carrega saúde (lesão, medida, refeição, foto, autorização). */
@NoHealth()
@Controller('v1')
export class PdfController {
  constructor(private readonly routes: PdfRoutes) {}

  @Roles('coach')
  @Idempotent()
  @Post('week-versions/:versionId/pdf')
  @HttpCode(202)
  request(@CurrentActor() actor: Actor, @Param() p: PdfVersionParamDto, @Body() body: PdfRequestBodyDto) {
    void body; // o corpo vazio só é validado
    return this.routes.request(actor, p.versionId);
  }

  @Roles('coach', 'athlete')
  @Get('week-versions/:versionId/pdf')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async get(@CurrentActor() actor: Actor, @Param() p: PdfVersionParamDto, @Query() q: PdfMetaQueryDto, @Res({ passthrough: true }) res: Response) {
    if (q.meta === '1') return this.routes.meta(actor, p.versionId);
    const f = await this.routes.file(actor, p.versionId);
    res.set({
      'Content-Type': PDF_FILE_HEADERS.contentType,
      'Content-Disposition': PDF_FILE_HEADERS.disposition(f.fileName),
      'Cache-Control': PDF_FILE_HEADERS.cacheControl,
      ETag: PDF_FILE_HEADERS.etag(f.sha256Hex),
    });
    return new StreamableFile(f.bytes, { type: PDF_FILE_HEADERS.contentType });
  }
}
