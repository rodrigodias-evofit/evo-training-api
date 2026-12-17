import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';
import { Roles } from '../../../platform/http/index.js';
import { DecideConsentDto } from './dto/consent.dto.js';

/** Rotas 37 (qualquer usuário logado), 38 e 39 (só aluno). Corpo na etapa 2 (HIST-ET-010). */
@Controller('v1')
export class ConsentController {
  @Get('consents/texts')
  @HttpCode(200)
  texts() {
    return notImplemented();
  }

  @Roles('athlete')
  @Get('athletes/me/consents')
  @HttpCode(200)
  states() {
    return notImplemented();
  }

  @Roles('athlete')
  @Post('athletes/me/consents')
  @HttpCode(200)
  decide(@Body() body: DecideConsentDto) {
    return notImplemented(body);
  }
}
