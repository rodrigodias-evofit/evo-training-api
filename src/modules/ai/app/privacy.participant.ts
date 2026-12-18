import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { readPaged, type ExportEntry, type PersonalDataParticipant } from '../../../platform/privacy/index.js';

/**
 * Participante de dados pessoais do módulo `ai` (HIST-ET-027). `ai_requests` fica (L-8): a linha é o custo da equipe e guarda só ids, tipo,
 * estado, custo e datas; a ligação com o aluno (`requested_by`, `athlete_id`) segue apontando para o marcador de `users`.
 * A exportação leva os pedidos feitos pelo aluno, sem custo interno.
 */
@Injectable()
export class AiPrivacyParticipant implements PersonalDataParticipant {
  readonly module = 'ai';
  readonly tables = [] as const;
  readonly keeps = ['ai_requests'] as const;
  readonly order = 40;

  constructor(private readonly db: Db) {}

  async *export(athleteId: string): AsyncIterable<ExportEntry> {
    const rows = await readPaged((after, limit) => this.db.transaction(() => this.db.client().$queryRaw<{ id: string; kind: string; status: string; created_at: Date }[]>`
      SELECT id, kind, status, created_at FROM ai_requests
      WHERE requested_by = ${athleteId}::uuid AND (${after}::uuid IS NULL OR id > ${after}::uuid) ORDER BY id LIMIT ${limit}::int`));
    yield { path: 'ia', json: rows.map((r) => ({ id: r.id, tipo: r.kind, estado: r.status, pedidoEm: r.created_at.toISOString() })) };
  }

  erase(): Promise<void> {
    return Promise.resolve(); // nada a apagar: a linha fica com ids e custo (keeps)
  }
}
