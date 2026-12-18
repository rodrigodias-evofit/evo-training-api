import { Module } from '@nestjs/common';
import { AuditExportController } from './api/audit-export.controller.js';
import { AuditController } from './api/audit.controller.js';
import { AUDIT_EXPORT_LIMITS, AuditExportService, DEFAULT_AUDIT_EXPORT_LIMITS } from './app/audit-export.service.js';
import { AuditQueryService } from './app/audit-query.service.js';
import { AuditService } from './app/audit.service.js';
import { AuditExportRepository } from './infra/audit-export.repository.js';
import { AuditRepository } from './infra/audit.repository.js';

@Module({ controllers: [AuditController, AuditExportController], providers: [AuditService, AuditQueryService, AuditRepository, AuditExportService, AuditExportRepository, { provide: AUDIT_EXPORT_LIMITS, useValue: DEFAULT_AUDIT_EXPORT_LIMITS }], exports: [AuditService, AuditQueryService] })
export class AuditModule {}
