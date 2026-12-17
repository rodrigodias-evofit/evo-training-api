import { Body, Controller, HttpCode, Put } from '@nestjs/common';
import { CurrentActor, Roles, NoHealth } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { ProfileService } from '../app/profile.service.js';
import { PreferencesDto } from './dto/athlete-profile.dto.js';

/** Rota 36, só o próprio aluno. */
@Roles('athlete')
@NoHealth()
@Controller('v1/athletes/me/preferences')
export class PreferencesController {
  constructor(private readonly profile: ProfileService) {}

  @Put()
  @HttpCode(204)
  async put(@CurrentActor() actor: Actor, @Body() body: PreferencesDto): Promise<void> {
    await this.profile.setShowOnBoard(actor, body.showOnBoard);
  }
}
