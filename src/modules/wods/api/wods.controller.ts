import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { CurrentActor, NoHealth, Roles } from '../../../platform/http/index.js';
import { Idempotent } from '../../../platform/idempotency/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { BoardService } from '../app/board.service.js';
import { WodService } from '../app/wod.service.js';
import { PublishWodDto, WodIdParamDto, WodRequestDto, WodsQueryDto } from './wod.dto.js';

/** Rotas 74 a 79 (só treinador) e rota 80, o quadro (treinador e aluno). */
@NoHealth()
@Controller('v1/wods')
export class WodsController {
  constructor(
    private readonly wods: WodService,
    private readonly board: BoardService,
  ) {}

  @Roles('coach')
  @Get()
  @HttpCode(200)
  list(@Query() query: WodsQueryDto) {
    return this.wods.list(query);
  }

  @Roles('coach')
  @Post()
  @HttpCode(201)
  create(@CurrentActor() actor: Actor, @Body() body: WodRequestDto) {
    return this.wods.create(actor, body);
  }

  @Roles('coach')
  @Get(':wodId')
  @HttpCode(200)
  detail(@Param() params: WodIdParamDto) {
    return this.wods.get(params.wodId);
  }

  @Roles('coach')
  @Put(':wodId')
  @HttpCode(200)
  update(@Param() params: WodIdParamDto, @Body() body: WodRequestDto) {
    return this.wods.update(params.wodId, body);
  }

  @Roles('coach')
  @Idempotent()
  @Post(':wodId/publish')
  @HttpCode(200)
  publish(@Param() params: WodIdParamDto, @Body() body: PublishWodDto) {
    return this.wods.publish(params.wodId, body);
  }

  @Roles('coach')
  @Post(':wodId/duplicate')
  @HttpCode(201)
  duplicate(@CurrentActor() actor: Actor, @Param() params: WodIdParamDto) {
    return this.wods.duplicate(actor, params.wodId);
  }

  @Roles('coach', 'athlete')
  @Get(':wodId/board')
  @HttpCode(200)
  boardOf(@CurrentActor() actor: Actor, @Param() params: WodIdParamDto) {
    return this.board.get(actor, params.wodId);
  }
}
