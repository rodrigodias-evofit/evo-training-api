import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';
import { Roles, NoHealth } from '../../../platform/http/index.js';
import {
  CreateExerciseDto, ExerciseIdParamDto, ExercisesQueryDto, SetSubstitutesDto, UpdateExerciseDto,
} from './dto/catalog.dto.js';

/** Rotas 40 a 42 (qualquer usuário logado) e 43 a 46 (administrador ou treinador). Corpo na etapa 2 (HIST-ET-009). */
@NoHealth()
@Controller('v1/catalog')
export class CatalogController {
  @Get('meta')
  @HttpCode(200)
  meta() {
    return notImplemented();
  }

  @Get('exercises')
  @HttpCode(200)
  list(@Query() query: ExercisesQueryDto) {
    return notImplemented(query);
  }

  @Get('exercises/:id')
  @HttpCode(200)
  detail(@Param() params: ExerciseIdParamDto) {
    return notImplemented(params);
  }

  @Roles('admin', 'coach')
  @Post('exercises')
  @HttpCode(201)
  create(@Body() body: CreateExerciseDto) {
    return notImplemented(body);
  }

  @Roles('admin', 'coach')
  @Patch('exercises/:id')
  @HttpCode(200)
  update(@Param() params: ExerciseIdParamDto, @Body() body: UpdateExerciseDto) {
    return notImplemented(params, body);
  }

  @Roles('admin', 'coach')
  @Delete('exercises/:id')
  @HttpCode(204)
  archive(@Param() params: ExerciseIdParamDto) {
    return notImplemented(params);
  }

  @Roles('admin', 'coach')
  @Put('exercises/:id/substitutes')
  @HttpCode(200)
  setSubstitutes(@Param() params: ExerciseIdParamDto, @Body() body: SetSubstitutesDto) {
    return notImplemented(params, body);
  }
}
