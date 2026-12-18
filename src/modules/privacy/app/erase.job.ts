import { Injectable } from '@nestjs/common';
import type { JobPayload } from '../../../platform/queue/index.js';
import { EraseOrchestrator } from './erase-orchestrator.js';

/** Trabalho `privacy.erase` (HIST-ET-027): roda o orquestrador com a equipe do trabalho já no contexto (TenantJob). */
@Injectable()
export class EraseJob {
  constructor(private readonly orchestrator: EraseOrchestrator) {}

  handle(p: JobPayload): Promise<void> {
    return this.orchestrator.run(p.objectId);
  }
}
