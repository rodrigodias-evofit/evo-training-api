import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { NotFoundError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { BoardOptInReader } from '../domain/athlete-ports.js';
import { groupRows } from '../domain/board-order.js';
import type { BoardDto } from '../domain/wod.types.js';
import { CohortRepository } from '../infra/cohort.repository.js';
import { ResultRepository, type ResultRow } from '../infra/result.repository.js';
import { WodRepository } from '../infra/wod.repository.js';

@Injectable()
export class BoardService {
  constructor(
    private readonly db: Db,
    private readonly wods: WodRepository,
    private readonly results: ResultRepository,
    private readonly optIn: BoardOptInReader,
    private readonly cohorts: CohortRepository,
  ) {}

  /**
   * Treinador: o WOD em qualquer estado; vê as linhas de quem ativou "aparecer no quadro" e as dos alunos com vínculo ativo com ele.
   * Aluno: só o WOD publicado e visível a ele; vê a própria linha e a de quem ativou "aparecer no quadro".
   * Nos dois casos, as outras linhas saem antes de qualquer contagem ou nome, e a posição numera só as linhas que a pessoa vê.
   */
  get(actor: Actor, wodId: string): Promise<BoardDto> {
    return this.db.transaction(async () => {
      const asCoach = actor.roles.coach;
      const wod = asCoach ? await this.wods.byId(wodId) : await this.wods.publishedVisibleTo(actor.userId, wodId);
      if (!wod) throw new NotFoundError();
      const all = await this.results.forWod(wodId);
      const shown = await this.visible(actor.userId, asCoach, all);
      const rows = shown.map((r) => ({
        r,
        scale: r.scale,
        resultKind: r.result_kind,
        timeMs: r.time_ms,
        rounds: r.rounds,
        extraReps: r.extra_reps,
        loadKg: r.load_kg === null ? null : Number(r.load_kg),
        performedAt: r.performed_at,
      }));
      return {
        wodId,
        groups: groupRows(rows).map((g) => ({
          scale: g.scale,
          resultKind: g.resultKind,
          entries: g.rows.map((x, i) => ({
            position: i + 1,
            athleteId: x.r.athlete_id,
            athleteName: x.r.athlete_name,
            isMe: x.r.athlete_id === actor.userId,
            timeMs: x.timeMs,
            rounds: x.rounds,
            extraReps: x.extraReps,
            loadKg: x.loadKg,
            performedAt: x.performedAt.toISOString(),
          })),
        })),
      };
    });
  }

  /** Linhas que `me` vê: a própria, as de quem ativou o quadro e, para o treinador, as dos alunos com vínculo ativo com ele. */
  private async visible(me: string, asCoach: boolean, rows: ResultRow[]): Promise<ResultRow[]> {
    const others = [...new Set(rows.map((r) => r.athlete_id).filter((id) => id !== me))];
    if (others.length === 0) return rows.filter((r) => r.athlete_id === me);
    const opted = await this.optIn.optedIn(others);
    const linked = asCoach ? await this.cohorts.linkedTo(others, me) : new Set<string>();
    return rows.filter((r) => r.athlete_id === me || opted.has(r.athlete_id) || linked.has(r.athlete_id));
  }
}
