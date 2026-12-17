import { Module } from '@nestjs/common';
import { CatalogController } from './api/catalog.controller.js';
import { CatalogMetaService } from './app/catalog-meta.js';
import { CatalogReader, CatalogReaderImpl } from './app/catalog-reader.js';
import { CatalogService } from './app/catalog.service.js';
import { ExerciseRepository } from './infra/exercise.repository.js';

@Module({
  controllers: [CatalogController],
  providers: [ExerciseRepository, CatalogService, CatalogMetaService, { provide: CatalogReader, useClass: CatalogReaderImpl }],
  exports: [CatalogReader, CatalogService],
})
export class CatalogModule {}
