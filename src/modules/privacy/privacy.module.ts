import { Module } from '@nestjs/common';
import { PrivacyMeController } from './api/me.controller.js';
import { PrivacyController } from './api/privacy.controller.js';

/**
 * Direitos do titular (HIST-ET-027): exportar, apagar a conta, histórico de acesso, aviso e a rota 8.
 * O contrato do sprint 6 registra só as rotas (501). O módulo importa só `access`, `audit` e as portas de `platform`.
 */
@Module({
  controllers: [PrivacyMeController, PrivacyController],
})
export class PrivacyModule {}
