import { Controller, Get, HttpCode, Param, Query } from '@nestjs/common';
import { CurrentActor, NoHealth, Roles } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { GetSession } from '../app/get-session.js';
import { ListSessions } from '../app/list-sessions.js';
import { AthleteRefParamDto, ListSessionsQueryDto, SessionIdParamDto } from './dto.js';

/** Rotas 65 e 66. @NoHealth(): sessão e série são dado de treino, não de saúde (L-10). */
@NoHealth()
@Controller('v1')
export class SessionsController {
  constructor(
    private readonly list: ListSessions,
    private readonly get: GetSession,
  ) {}

  @Roles('coach', 'athlete')
  @Get('athletes/:athleteId/sessions')
  @HttpCode(200)
  listSessions(@CurrentActor() actor: Actor, @Param() p: AthleteRefParamDto, @Query() q: ListSessionsQueryDto) {
    return this.list.list(actor, p.athleteId, q);
  }

  @Roles('coach', 'athlete')
  @Get('sessions/:sessionId')
  @HttpCode(200)
  getSession(@CurrentActor() actor: Actor, @Param() p: SessionIdParamDto) {
    return this.get.get(actor, p.sessionId);
  }
}
