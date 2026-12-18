import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';

/** SQL do provedor do PDF da semana. Só tabelas de treino, equipe, vínculo e nome do aluno: nada de saúde. */
@Injectable()
export class PdfSourceRepository {
  constructor(private readonly db: Db) {}

  async team(): Promise<{ name: string; accentHex: string | null }> {
    const r = await this.db.client().$queryRaw<{ name: string; accent_hex: string | null }[]>`SELECT name, accent_hex FROM teams WHERE id = app_tenant_id()`;
    return { name: r[0]?.name ?? 'Equipe', accentHex: r[0]?.accent_hex ?? null };
  }

  /** Treinador do vínculo ativo do aluno (no máximo um), ou null sem vínculo. */
  async activeCoach(athleteId: string): Promise<string | null> {
    const r = await this.db.client().$queryRaw<{ coach_id: string }[]>`
      SELECT coach_id FROM athlete_links WHERE athlete_id = ${athleteId}::uuid AND ended_at IS NULL`;
    return r[0]?.coach_id ?? null;
  }

  /** Posição da semana entre as do aluno: quantas têm `start_date` até a desta, inclusive. */
  async weekNumber(athleteId: string, startDate: string): Promise<number> {
    const r = await this.db.client().$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM weeks WHERE athlete_id = ${athleteId}::uuid AND start_date <= ${startDate}::date`;
    return Math.max(1, r[0]?.n ?? 1);
  }

  /** Entrega da versão (RF-7.9): só com resumo de mudanças e só publicada. Idempotente. Este UPDATE não passa pelo gatilho da árvore. */
  async markDelivered(versionId: string): Promise<number> {
    return this.db.client().$executeRaw`
      UPDATE week_versions SET delivered_at = now() WHERE id = ${versionId}::uuid AND delivered_at IS NULL AND change_summary IS NOT NULL AND state = 'published'`;
  }
}
