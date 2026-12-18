import { Module } from '@nestjs/common';
import { PhotosController } from './api/photos.controller.js';

/** Mídia (HIST-ET-023): foto reprocessada, cifrada e aberta só por link assinado. O contrato do sprint 5 registra só as rotas (501). */
@Module({
  controllers: [PhotosController],
})
export class MediaModule {}
