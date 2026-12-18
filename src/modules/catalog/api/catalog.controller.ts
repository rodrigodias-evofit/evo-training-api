import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentActor, NoHealth, Roles, ALL_ROLES } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { CatalogMetaService } from '../app/catalog-meta.js';
import { CatalogService } from '../app/catalog.service.js';
import {
  CreateExerciseDto, ExerciseIdParamDto, ExercisesQueryDto, SetSubstitutesDto, UpdateExerciseDto,
} from './dto/catalog.dto.js';

/** Rotas 40 a 42 (qualquer usuário logado) e 43 a 46 (administrador ou treinador). */
@NoHealth()
@Controller('v1/catalog')
export class CatalogController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly meta: CatalogMetaService,
  ) {}

  @Roles(...ALL_ROLES)
  @Get('meta')
  @HttpCode(200)
  getMeta() {
    return this.meta.get();
  }

  @Roles(...ALL_ROLES)
  @Get('exercises')
  @HttpCode(200)
  list(@CurrentActor() actor: Actor, @Query() query: ExercisesQueryDto) {
    return this.catalog.list(actor, query);
  }

  @Roles(...ALL_ROLES)
  @Get('exercises/:id')
  @HttpCode(200)
  detail(@CurrentActor() actor: Actor, @Param() params: ExerciseIdParamDto) {
    return this.catalog.detail(actor, params.id);
  }

  @Roles('admin', 'coach')
  @Post('exercises')
  @HttpCode(201)
  create(@CurrentActor() actor: Actor, @Body() body: CreateExerciseDto) {
    return this.catalog.create(actor, body);
  }

  @Roles('admin', 'coach')
  @Patch('exercises/:id')
  @HttpCode(200)
  update(@Param() params: ExerciseIdParamDto, @Body() body: UpdateExerciseDto) {
    return this.catalog.update(params.id, body);
  }

  @Roles('admin', 'coach')
  @Delete('exercises/:id')
  @HttpCode(204)
  archive(@Param() params: ExerciseIdParamDto) {
    return this.catalog.archive(params.id);
  }

  @Roles('admin', 'coach')
  @Put('exercises/:id/substitutes')
  @HttpCode(200)
  setSubstitutes(@Param() params: ExerciseIdParamDto, @Body() body: SetSubstitutesDto) {
    return this.catalog.setSubstitutes(params.id, body);
  }
}
