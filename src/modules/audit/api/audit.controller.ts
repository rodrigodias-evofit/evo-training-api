import { Controller, Get, HttpCode, Query } from '@nestjs/common';
import { notImplemented } from '../../../platform/errors/index.js';
import { Roles, NoHealth } from '../../../platform/http/index.js';
import { AuditQueryDto } from './dto/audit.dto.js';

/** Rota 25, só administrador. Corpo na etapa 2 (HIST-ET-007). A consulta não grava auditoria. */
@Roles('admin')
@NoHealth()
@Controller('v1/team/audit')
export class AuditController {
  @Get()
  @HttpCode(200)
  list(@Query() query: AuditQueryDto) {
    return notImplemented(query);
  }
}
