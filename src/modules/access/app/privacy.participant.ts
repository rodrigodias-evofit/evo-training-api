import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import type { ErasePhase, ExportEntry, PersonalDataParticipant } from '../../../platform/privacy/index.js';

/**
 * Participante de dados pessoais do módulo `access` (HIST-ET-027). Fase `rest`: os vínculos com treinador (o papel `app` volta a ter DELETE
 * em `athlete_links` pela migração 027, L-64). `consents` fica (L-8): é a prova de autorização e guarda só tipo, versão, decisão e data.
 */
@Injectable()
export class AccessPrivacyParticipant implements PersonalDataParticipant {
  readonly module = 'access';
  readonly tables = ['athlete_links'] as const;
  readonly keeps = ['consents'] as const;
  readonly order = 100;

  constructor(private readonly db: Db) {}

  async *export(athleteId: string): AsyncIterable<ExportEntry> {
    const links = await this.db.transaction(() => this.db.client().$queryRaw<{ id: string; coach_id: string; coach_name: string; created_at: Date; ended_at: Date | null }[]>`
      SELECT l.id, l.coach_id, u.name AS coach_name, l.created_at, l.ended_at
      FROM athlete_links l JOIN users u ON u.tenant_id = l.tenant_id AND u.id = l.coach_id
      WHERE l.athlete_id = ${athleteId}::uuid ORDER BY l.created_at, l.id`);
    yield {
      path: 'vinculos',
      json: links.map((l) => ({ id: l.id, treinadorId: l.coach_id, treinador: l.coach_name, inicio: l.created_at.toISOString(), fim: l.ended_at?.toISOString() ?? null })),
    };
    const consents = await this.db.transaction(() => this.db.client().$queryRaw<{ kind: string; text_version: number; decision: string; decided_at: Date }[]>`
      SELECT kind, text_version::int AS text_version, decision, decided_at FROM consents WHERE athlete_id = ${athleteId}::uuid ORDER BY decided_at, id`);
    yield { path: 'autorizacoes', json: consents.map((c) => ({ tipo: c.kind, versaoTexto: c.text_version, decisao: c.decision, decididaEm: c.decided_at.toISOString() })) };
  }

  async erase(athleteId: string, phase: ErasePhase): Promise<void> {
    if (phase !== 'rest') return;
    await this.db.client().$executeRaw`DELETE FROM athlete_links WHERE athlete_id = ${athleteId}::uuid`;
  }
}
