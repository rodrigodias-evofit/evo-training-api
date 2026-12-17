import { Injectable, Logger } from '@nestjs/common';
import { Db, GateService } from '../db/index.js';
import { SweepRegistry } from './sweep.registry.js';

/** Percorre as equipes ativas e roda cada função da varredura no contexto da equipe. Um erro na equipe A não impede a B. */
@Injectable()
export class SweepRunner {
  private readonly log = new Logger('SweepRunner');

  constructor(
    private readonly gate: GateService,
    private readonly db: Db,
    private readonly registry: SweepRegistry,
  ) {}

  async runAll(): Promise<{ ran: number; failed: number }> {
    let ran = 0;
    let failed = 0;
    const tenants = await this.gate.activeTenants();
    for (const [name, fn] of this.registry.entries()) {
      for (const tenantId of tenants) {
        try {
          await this.db.asTenant(tenantId, () => fn(tenantId));
          ran += 1;
        } catch {
          failed += 1;
          this.log.error(`SWEEP errorCode=SWEEP_FAILED name=${name}`); // nunca o conteúdo do erro: pode trazer dado
        }
      }
    }
    return { ran, failed };
  }
}
