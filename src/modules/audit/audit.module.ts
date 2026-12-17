import { Module } from '@nestjs/common';
import { AuditService } from './app/audit.service.js';
import { AuditRepository } from './infra/audit.repository.js';

@Module({ providers: [AuditService, AuditRepository], exports: [AuditService] })
export class AuditModule {}
