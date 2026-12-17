import { Injectable } from '@nestjs/common';
import { AccessService, AccessGate } from '../../access/index.js';
import { Db } from '../../../platform/db/index.js';
import { ConsentRequiredError, ForbiddenError, NotFoundError } from '../../../platform/errors/index.js';
import { decodeTimeCursor, encodeTimeCursor } from '../../../platform/http/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { TrainingRepository } from '../infra/training.repository.js';

@Injectable()
export class ListPainAlerts {
  constructor(
    private readonly db: Db,
    private readonly repo: TrainingRepository,
    private readonly gate: AccessGate,
    private readonly consents: AccessService,
  ) {}

  /**
   * Rota 67 (L-41). A fila só tem alertas não vistos de alunos que passam no `AccessGate` com a autorização `health` em vigor, no texto vigente.
   * O gate roda uma vez por aluno, dentro da transação da leitura, e grava `access.health_read` sozinho. Aluno que o gate nega fica fora, sem erro e sem pista.
   * O pré-filtro (vínculo e estado da autorização) só evita uma linha de `authz.denied` a cada consulta da fila; a decisão é do gate.
   */
  list(actor: Actor, q: { cursor?: string; limit: number }) {
    const after = decodeTimeCursor(q.cursor);
    return this.db.transaction(async () => {
      const allowed: string[] = [];
      for (const athleteId of await this.repo.athletesWithUnseenAlerts(actor.userId)) {
        const health = (await this.consents.consentStates(athleteId)).find((s) => s.kind === 'health');
        if (!health || health.state !== 'granted' || health.stale) continue;
        try {
          await this.gate.forAthlete(actor, athleteId, { consent: ['health'] }, 'health.read');
          allowed.push(athleteId);
        } catch (e) {
          if (!(e instanceof ConsentRequiredError || e instanceof ForbiddenError || e instanceof NotFoundError)) throw e;
        }
      }
      if (allowed.length === 0) return { items: [], nextCursor: null };
      const rows = await this.repo.listUnseenAlerts({ athleteIds: allowed, after, limit: q.limit });
      const page = rows.slice(0, q.limit);
      const last = page[page.length - 1];
      return {
        items: page.map((r) => ({
          id: r.id, athleteId: r.athlete_id, athleteName: r.athlete_name, sessionId: r.session_id, exerciseId: r.exercise_id, exerciseName: r.exercise_name,
          createdAt: r.created_at.toISOString(), seenAt: r.seen_at?.toISOString() ?? null, note: r.note,
        })),
        nextCursor: rows.length > q.limit && last ? encodeTimeCursor(last.created_at, last.id) : null,
      };
    });
  }
}
