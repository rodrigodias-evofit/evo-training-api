import { Controller, Get, HttpCode, Param } from '@nestjs/common';
import { CurrentActor, Roles } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { AiRequestQuery } from '../app/usage.query.js';
import { AiRequestParamDto } from './dto.js';

/** Rota 61, só treinador e só quem pediu. A marca @NoHealth() da HIST-ET-010 entra na junção (ver ai-usage.controller.ts). */
@Roles('coach')
@Controller('v1/ai-requests')
export class AiRequestController {
  constructor(private readonly requests: AiRequestQuery) {}

  @Get(':requestId')
  @HttpCode(200)
  get(@CurrentActor() actor: Actor, @Param() params: AiRequestParamDto) {
    return this.requests.getOwn(params.requestId, actor.userId);
  }
}
