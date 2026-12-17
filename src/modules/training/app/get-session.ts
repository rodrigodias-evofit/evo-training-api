import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { NotFoundError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { TrainingRepository } from '../infra/training.repository.js';
import { SessionAccess } from './session-access.js';

@Injectable()
export class GetSession {
  constructor(
    private readonly db: Db,
    private readonly repo: TrainingRepository,
    private readonly access: SessionAccess,
  ) {}

  /** Rota 66. O dono da sessão (ou o treinador vinculado a ele) lê; qualquer outro recebe 404. A nota é o texto livre do aluno. */
  get(actor: Actor, sessionId: string) {
    return this.db.transaction(async () => {
      const s = await this.repo.findSession(sessionId);
      if (!s) throw new NotFoundError();
      await this.access.athleteOf(actor, s.athlete_id);
      const sets = await this.repo.sessionSets(sessionId);
      return {
        id: s.id, athleteId: s.athlete_id, weekVersionId: s.week_version_id, dayIndex: s.day_index, startedAt: s.started_at.toISOString(),
        finishedAt: s.finished_at?.toISOString() ?? null, effortRpe: s.effort_rpe, note: s.note, madeOnSupersededVersion: s.superseded, receivedAt: s.received_at.toISOString(),
        sets: sets.map((x) => ({
          id: x.id, weekItemId: x.week_item_id, exerciseId: x.exercise_id, exerciseName: x.exercise_name, setNo: x.set_no, loadKg: x.load_kg, reps: x.reps, rpe: x.rpe,
          done: x.done, performedAt: x.performed_at.toISOString(), receivedAt: x.received_at.toISOString(),
        })),
      };
    });
  }
}
