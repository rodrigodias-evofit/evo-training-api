import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentActor, NoHealth, Roles } from '../../../platform/http/index.js';
import { Idempotent } from '../../../platform/idempotency/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { PDF_FILE_HEADERS } from '../../pdf/index.js';
import { WodPdfFiles } from '../app/wod-pdf-files.js';
import { WodPdfRequester } from '../app/wod-pdf-requester.js';
import { WodPdfMetaQueryDto, WodPdfParamDto, WodPdfRequestBodyDto } from './athlete-wod.dto.js';

/**
 * Rotas 81 e 82 (HIST-ET-022): baixar ou consultar e pedir o PDF do WOD publicado.
 * `@NoHealth()`: o PDF do WOD não carrega saúde, nome de aluno nem resultado (L-10, L-107).
 */
@NoHealth()
@Controller('v1/wods')
export class WodPdfController {
  constructor(
    private readonly requester: WodPdfRequester,
    private readonly files: WodPdfFiles,
  ) {}

  @Roles('coach')
  @Idempotent()
  @Post(':wodId/pdf')
  @HttpCode(202)
  request(@Param() p: WodPdfParamDto, @Body() body: WodPdfRequestBodyDto) {
    void body; // o corpo vazio só é validado
    return this.requester.request(p.wodId);
  }

  @Roles('coach', 'athlete')
  @Get(':wodId/pdf')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async get(@CurrentActor() actor: Actor, @Param() p: WodPdfParamDto, @Query() q: WodPdfMetaQueryDto, @Res({ passthrough: true }) res: Response) {
    if (q.meta === '1') return this.files.meta(actor, p.wodId);
    const f = await this.files.file(actor, p.wodId);
    res.set({
      'Content-Type': PDF_FILE_HEADERS.contentType,
      'Content-Disposition': PDF_FILE_HEADERS.disposition(f.fileName),
      'Cache-Control': PDF_FILE_HEADERS.cacheControl,
      ETag: PDF_FILE_HEADERS.etag(f.sha256Hex),
    });
    return new StreamableFile(f.bytes, { type: PDF_FILE_HEADERS.contentType });
  }
}
