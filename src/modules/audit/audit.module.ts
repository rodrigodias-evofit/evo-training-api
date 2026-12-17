import { Module } from '@nestjs/common';
import { AuditController } from './api/audit.controller.js';
import { AuditService } from './app/audit.service.js';
import { AuditRepository } from './infra/audit.repository.js';

@Module({ controllers: [AuditController], providers: [AuditService, AuditRepository], exports: [AuditService] })
export class AuditModule {}
