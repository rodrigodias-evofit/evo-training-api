import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';

export interface AthleteRow {
  id: string;
  name: string;
  email: string;
  status: 'active' | 'disabled';
  coach_id: string | null;
  coach_name: string | null;
}

/** `%`, `_` e `\` do usuário viram texto comum na busca (ILIKE ... ESCAPE '\'). */
export const escapeLike = (q: string): string => q.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Lê `users` e `athlete_links` por SQL na transação atual (RLS da equipe). Nunca devolve hash de senha. */
@Injectable()
export class AthletesListRepository {
  constructor(private readonly db: Db) {}

  /** `onlyCoach` limita aos alunos com vínculo ativo com este treinador: o filtro é da API, não da tela. */
  list(p: {
    status: 'active' | 'disabled';
    onlyCoach: string | null;
    q: string | null;
    after: { name: string; id: string } | null;
    limit: number;
  }): Promise<AthleteRow[]> {
    const like = p.q === null ? null : escapeLike(p.q);
    return this.db.client().$queryRaw<AthleteRow[]>`
      SELECT u.id, u.name, u.email, u.status, c.id AS coach_id, c.name AS coach_name
      FROM users u
      LEFT JOIN athlete_links l ON l.athlete_id = u.id AND l.ended_at IS NULL
      LEFT JOIN users c ON c.id = l.coach_id
      WHERE u.is_athlete AND u.status = ${p.status}
        AND (${p.onlyCoach}::uuid IS NULL OR l.coach_id = ${p.onlyCoach}::uuid)
        AND (${like}::text IS NULL OR u.name ILIKE '%' || ${like}::text || '%' ESCAPE '\\')
        AND (${p.after?.name ?? null}::text IS NULL OR (lower(u.name), u.id) > (${p.after?.name ?? null}::text, ${p.after?.id ?? null}::uuid))
      ORDER BY lower(u.name), u.id LIMIT ${p.limit + 1}::int`;
  }

  /** Posição de um aluno na ordem da lista. O próprio banco calcula o texto da ordem: `lower()` dele difere do JavaScript em alguns caracteres. */
  async position(athleteId: string): Promise<{ name: string; id: string } | null> {
    const r = await this.db.client().$queryRaw<{ name: string; id: string }[]>`
      SELECT lower(name) AS name, id FROM users WHERE id = ${athleteId}::uuid AND is_athlete`;
    return r[0] ?? null;
  }

  async byId(athleteId: string): Promise<AthleteRow | null> {
    const r = await this.db.client().$queryRaw<AthleteRow[]>`
      SELECT u.id, u.name, u.email, u.status, c.id AS coach_id, c.name AS coach_name
      FROM users u
      LEFT JOIN athlete_links l ON l.athlete_id = u.id AND l.ended_at IS NULL
      LEFT JOIN users c ON c.id = l.coach_id
      WHERE u.id = ${athleteId}::uuid AND u.is_athlete AND u.status IN ('active', 'disabled')`;
    return r[0] ?? null;
  }
}
