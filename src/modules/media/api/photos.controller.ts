import { Body, Controller, Delete, Get, HttpCode, Param, Post, Req, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';
import { AppError, NotFoundError } from '../../../platform/errors/index.js';
import { CurrentActor, HealthRouteMark, NoHealth, Public, Roles, SignedLinkGuard, type SignedLinkRequest } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { parsePhotoLink } from '../app/photo-link.service.js';
import { PhotoService } from '../app/photo.service.js';
import { PhotoFileInterceptor, PhotoUploadRateInterceptor } from './photo-upload.interceptor.js';
import { PHOTO_CONTENT_HEADERS, PhotoIdParamDto, uploadPhotoFieldsSchema } from './photo.dto.js';

/** A guarda da rota 90: assinatura, validade e usuário ativo; depois o serviço repete a checagem de acesso. */
const PhotoLinkGuard = SignedLinkGuard({ parse: parsePhotoLink, secret: 'PHOTO_LINK_SECRET', purpose: 'photo' });

/**
 * Rotas 88 a 91 (HIST-ET-023). A foto de refeição é dado de saúde (L-3). As marcas seguem a história:
 * 88, 89 e 90 `health_diary` e `album` (a política da finalidade decide qual vale; o álbum é da HIST-ET-026, contrato do sprint 6); 91 sem marca de saúde.
 */
@Controller('v1')
export class PhotosController {
  constructor(private readonly photos: PhotoService) {}

  /** Rota 88. Multipart: `file`, `purpose`, `angle`, `takenOn`. Sem a autorização da finalidade, a foto não é processada nem gravada. */
  @HealthRouteMark('health_diary', 'album')
  @Roles('athlete')
  @Post('athletes/me/photos')
  @HttpCode(201)
  @UseInterceptors(PhotoUploadRateInterceptor, PhotoFileInterceptor)
  upload(@CurrentActor() actor: Actor, @Body() body: unknown, @UploadedFile() file: { buffer?: Buffer } | undefined) {
    const f = uploadPhotoFieldsSchema.safeParse(body ?? {});
    if (!f.success) {
      const issues = f.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code }));
      // Contrato da rota 88: angle e takenOn inválidos são regra da foto de álbum (422); o 400 fica para file e purpose (HIST-ET-026).
      const albumOnly = issues.every((i) => i.path === 'angle' || i.path === 'takenOn');
      throw new AppError('VALIDATION_FAILED', albumOnly ? 422 : 400, issues);
    }
    return this.photos.store(actor, { file: file?.buffer, purpose: f.data.purpose, angle: f.data.angle, takenOn: f.data.takenOn });
  }

  /** Rota 89. */
  @HealthRouteMark('health_diary', 'album')
  @Roles('athlete', 'coach')
  @Get('photos/:photoId/link')
  @HttpCode(200)
  link(@CurrentActor() actor: Actor, @Param() p: PhotoIdParamDto) {
    return this.photos.issueLink(actor, p.photoId);
  }

  /**
   * Rota 90: link assinado, sem `Authorization`. Por isso `@Public()`: quem autentica é a guarda do link, que confere a assinatura
   * antes de tudo e responde 404 para qualquer valor alterado. Sem validação de parâmetro aqui: um 400 diria mais que o 404 do contrato.
   */
  @HealthRouteMark('health_diary', 'album')
  @Public()
  @UseGuards(PhotoLinkGuard)
  @Get('photos/:photoId/content')
  @HttpCode(200)
  async content(@Req() req: SignedLinkRequest, @Param('photoId') photoId: string, @Res({ passthrough: true }) res: Response) {
    const actor = req.evoCtx?.actor;
    if (!actor || !req.signedLink) throw new NotFoundError();
    const bytes = await this.photos.readContent(actor, photoId);
    res.set({ 'Content-Type': PHOTO_CONTENT_HEADERS.contentType, 'Cache-Control': PHOTO_CONTENT_HEADERS.cacheControl, 'X-Content-Type-Options': PHOTO_CONTENT_HEADERS.noSniff });
    return new StreamableFile(bytes, { type: PHOTO_CONTENT_HEADERS.contentType });
  }

  /** Rota 91. Apagar não exige autorização: apagar protege o aluno. Só a própria foto; outra dá 404. */
  @NoHealth()
  @Roles('athlete')
  @Delete('photos/:photoId')
  @HttpCode(204)
  async remove(@CurrentActor() actor: Actor, @Param() p: PhotoIdParamDto): Promise<void> {
    await this.photos.deleteOwn(actor, p.photoId);
  }
}
