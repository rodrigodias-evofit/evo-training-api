import { Module } from '@nestjs/common';
import { CatalogController } from './api/catalog.controller.js';

@Module({ controllers: [CatalogController] })
export class CatalogModule {}
