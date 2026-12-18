import { Global, Module, type OnModuleInit } from '@nestjs/common';
import { Clock, SystemClock } from '../../platform/clock/index.js';
import { ENV, type Env } from '../../platform/config/index.js';
import { ringFromEnv } from '../../platform/crypto/index.js';
import { EXPORT_CONTEXT } from '../../platform/ports/index.js';
import { PersonalDataRegistry } from '../../platform/privacy/index.js';
import { JobRegistry, RetentionRegistry, SweepRegistry } from '../../platform/queue/index.js';
import { AuditModule } from '../audit/index.js';
import { PrivacyMeController } from './api/me.controller.js';
import { PrivacyController } from './api/privacy.controller.js';
import { AccessHistoryService } from './app/access-history.service.js';
import { EraseOrchestrator } from './app/erase-orchestrator.js';
import { EraseJob } from './app/erase.job.js';
import { EraseService } from './app/erase.service.js';
import { ExportContextImpl } from './app/export-context.impl.js';
import { ExportJob } from './app/export.job.js';
import { ExportService, PRIVACY_KEYRING } from './app/export.service.js';
import { NoticeService } from './app/notice.service.js';
import { PasswordThrottle } from './app/password-throttle.js';
import { PrivacyPrivacyParticipant } from './app/privacy.participant.js';
import { RetentionSweep } from './app/retention.service.js';
import { PrivacySweep } from './app/sweep.service.js';
import { DeletionRepository } from './infra/deletion.repository.js';
import { ExportRepository } from './infra/export.repository.js';
import { RetentionRepository } from './infra/retention.repository.js';

/**
 * Direitos do titular (HIST-ET-027): exportar, apagar a conta, histórico de acesso, aviso e a rota 8.
 * Global: fornece a todos os módulos o `PersonalDataRegistry` (cada módulo registra o seu participante) e a porta EXPORT_CONTEXT
 * (substitui a ligação padrão NoExportContext). O módulo importa só `audit` e as portas de `platform`.
 */
@Global()
@Module({
  imports: [AuditModule],
  controllers: [PrivacyMeController, PrivacyController],
  providers: [
    { provide: Clock, useClass: SystemClock },
    {
      provide: PRIVACY_KEYRING,
      inject: [ENV],
      useFactory: (env: Env) => {
        if (!env.PHOTO_LINK_SECRET || !env.PHOTO_MASTER_KEY) throw new Error('PHOTO_MASTER_KEY ou PHOTO_LINK_SECRET ausente');
        return ringFromEnv(env);
      },
    },
    PersonalDataRegistry,
    { provide: EXPORT_CONTEXT, useClass: ExportContextImpl },
    ExportRepository, DeletionRepository, PasswordThrottle, ExportService, ExportJob, EraseService, EraseOrchestrator, EraseJob,
    AccessHistoryService, NoticeService, PrivacySweep, PrivacyPrivacyParticipant, RetentionRepository, RetentionSweep,
  ],
  exports: [PersonalDataRegistry, EXPORT_CONTEXT],
})
export class PrivacyModule implements OnModuleInit {
  constructor(
    private readonly personalData: PersonalDataRegistry,
    private readonly participant: PrivacyPrivacyParticipant,
    private readonly jobs: JobRegistry,
    private readonly sweeps: SweepRegistry,
    private readonly exportJob: ExportJob,
    private readonly eraseJob: EraseJob,
    private readonly sweep: PrivacySweep,
    private readonly daily: RetentionRegistry,
    private readonly retention: RetentionSweep,
  ) {}

  /** Registro por método (L-27): o participante, os dois trabalhadores, as três funções da limpeza periódica e as da retenção diária. */
  onModuleInit(): void {
    this.personalData.register(this.participant);
    this.jobs.register('privacy.export', (p) => this.exportJob.handle(p));
    this.jobs.register('privacy.erase', (p) => this.eraseJob.handle(p));
    this.sweeps.register('privacy.exports', () => this.sweep.exports_());
    this.sweeps.register('privacy.erasures', () => this.sweep.erasures());
    this.sweeps.register('privacy.expired', () => this.sweep.expired());
    this.daily.register('privacy.retention.access_audit', () => this.retention.accessAndAudit());
    this.daily.register('privacy.retention.inactive', () => this.retention.inactive());
    this.daily.register('privacy.retention.proofs', () => this.retention.proofs());
    this.daily.registerGlobal('privacy.retention.audit_operator', () => this.retention.auditOperator());
  }
}
