import { Controller, Get, HttpCode, Query } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';
import { NoHealth, Roles } from '../../../platform/http/index.js';
import { AuditExportQueryDto } from './dto/audit-export.dto.js';

/** Rota 26 (HIST-ET-028): auditoria da equipe em CSV, só administrador. Contrato do sprint 6: responde 501 até a etapa 2. */
@Roles('admin')
@NoHealth()
@Controller('v1/audit/export.csv')
export class AuditExportController {
  @Get()
  @HttpCode(200)
  export(@Query() q: AuditExportQueryDto) {
    return notImplemented(q);
  }
}
