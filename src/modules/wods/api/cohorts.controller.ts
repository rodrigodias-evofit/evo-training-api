import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentActor, NoHealth, Roles } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { CohortService } from '../app/cohort.service.js';
import { CohortIdParamDto, CohortsQueryDto, CreateCohortDto, SetCohortMembersDto, UpdateCohortDto } from './cohort.dto.js';

/** Rota 69 (administrador ou treinador) e rotas 70 a 73 (só treinador). O aluno recebe 403 em todas. */
@NoHealth()
@Controller('v1/cohorts')
export class CohortsController {
  constructor(private readonly cohorts: CohortService) {}

  @Roles('admin', 'coach')
  @Get()
  @HttpCode(200)
  list(@CurrentActor() actor: Actor, @Query() query: CohortsQueryDto) {
    return this.cohorts.list(actor, query);
  }

  @Roles('coach')
  @Post()
  @HttpCode(201)
  create(@CurrentActor() actor: Actor, @Body() body: CreateCohortDto) {
    return this.cohorts.create(actor, body);
  }

  @Roles('coach')
  @Patch(':cohortId')
  @HttpCode(200)
  rename(@CurrentActor() actor: Actor, @Param() params: CohortIdParamDto, @Body() body: UpdateCohortDto) {
    return this.cohorts.rename(actor, params.cohortId, body);
  }

  @Roles('coach')
  @Put(':cohortId/members')
  @HttpCode(200)
  setMembers(@CurrentActor() actor: Actor, @Param() params: CohortIdParamDto, @Body() body: SetCohortMembersDto) {
    return this.cohorts.setMembers(actor, params.cohortId, body);
  }

  @Roles('coach')
  @Delete(':cohortId')
  @HttpCode(204)
  archive(@Param() params: CohortIdParamDto): Promise<void> {
    return this.cohorts.archive(params.cohortId);
  }
}
