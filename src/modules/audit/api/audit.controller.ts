import { Controller, Get, HttpCode, Query } from '@nestjs/common';
import { NoHealth, Roles } from '../../../platform/http/index.js';
import { AuditQueryService } from '../app/audit-query.service.js';
import { AuditQueryDto } from './dto/audit.dto.js';

/** Rota 25, só administrador. A consulta não grava auditoria. */
@Roles('admin')
@NoHealth()
@Controller('v1/team/audit')
export class AuditController {
  constructor(private readonly query: AuditQueryService) {}

  @Get()
  @HttpCode(200)
  list(@Query() query: AuditQueryDto) {
    return this.query.list(query);
  }
}
