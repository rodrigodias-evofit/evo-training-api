import { Module } from '@nestjs/common';
import { AuditExportController } from './api/audit-export.controller.js';
import { AuditController } from './api/audit.controller.js';
import { AuditQueryService } from './app/audit-query.service.js';
import { AuditService } from './app/audit.service.js';
import { AuditRepository } from './infra/audit.repository.js';

@Module({ controllers: [AuditController, AuditExportController], providers: [AuditService, AuditQueryService, AuditRepository], exports: [AuditService, AuditQueryService] })
export class AuditModule {}
