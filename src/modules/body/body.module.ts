import { Module } from '@nestjs/common';
import { AlbumController } from './album/album.controller.js';
import { BodyFatController } from './api/bodyfat.controller.js';
import { MeasurementsController } from './api/measurements.controller.js';

/**
 * Medidas corporais (HIST-ET-025), álbum de evolução e estimativa de gordura desligada (HIST-ET-026).
 * O contrato do sprint 6 registra só as rotas (501). O módulo importa só `access`, `media` e `audit`.
 */
@Module({
  controllers: [MeasurementsController, AlbumController, BodyFatController],
})
export class BodyModule {}
