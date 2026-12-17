import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { CONSENT_KINDS, type ConsentKind } from '../domain/consent-kind.js';

export interface ConsentRow {
  kind: ConsentKind;
  decision: 'granted' | 'declined' | 'revoked';
  text_version: number;
  decided_at: Date;
}
export interface TextRow {
  kind: ConsentKind;
  version: number;
  body_pt: string;
  published_at: Date;
}

/** Todas as consultas rodam na transação atual, com a equipe do contexto (RLS). `consents` é só de acréscimo. */
@Injectable()
export class ConsentRepository {
  constructor(private readonly db: Db) {}

  /** Trava de decisão: uma por aluno e tipo, até o fim da transação. Serializa as decisões e espera as leituras em andamento. */
  async lockExclusive(athleteId: string, kind: ConsentKind): Promise<void> {
    await this.db.client().$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${athleteId}::uuid::text || ':' || ${kind}::text, 0))`;
  }

  /** Trava de leitura (compartilhada) na mesma chave: uma revogação só termina depois das leituras que já passaram pelo gate. */
  async lockShared(athleteId: string, kind: ConsentKind): Promise<void> {
    await this.db.client().$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${athleteId}::uuid::text || ':' || ${kind}::text, 0))`;
  }

  /** Última decisão de cada tipo (por `decided_at DESC, id DESC`). */
  async latest(athleteId: string): Promise<ConsentRow[]> {
    return this.db.client().$queryRaw<ConsentRow[]>`
      SELECT DISTINCT ON (kind) kind, decision, text_version::int AS text_version, decided_at
      FROM consents WHERE athlete_id = ${athleteId}::uuid
      ORDER BY kind, decided_at DESC, id DESC`;
  }

  /** Maior versão publicada de cada tipo. */
  async currentVersions(): Promise<Map<ConsentKind, number>> {
    const rows = await this.db.client().$queryRaw<{ kind: ConsentKind; version: number }[]>`
      SELECT kind, max(version)::int AS version FROM consent_texts WHERE kind = ANY(${[...CONSENT_KINDS]}::text[]) GROUP BY kind`;
    return new Map(rows.map((r) => [r.kind, r.version]));
  }

  /** Só a versão vigente de cada um dos seis tipos. */
  async currentTexts(): Promise<TextRow[]> {
    return this.db.client().$queryRaw<TextRow[]>`
      SELECT DISTINCT ON (kind) kind, version::int AS version, body_pt, published_at
      FROM consent_texts WHERE kind = ANY(${[...CONSENT_KINDS]}::text[])
      ORDER BY kind, version DESC`;
  }

  /**
   * Acrescenta a decisão. `decided_at` nunca é igual nem menor que o da última decisão do mesmo tipo: o instante vem do relógio
   * do banco no momento da gravação (não do início da transação, que pode ser mais antigo que o de outra decisão já confirmada)
   * e sobe 1 ms quando empata. Assim a ordem do histórico é sempre a ordem em que as decisões foram tomadas.
   */
  async insert(athleteId: string, kind: ConsentKind, textVersion: number, decision: 'granted' | 'declined' | 'revoked'): Promise<void> {
    await this.db.client().$executeRaw`
      INSERT INTO consents (tenant_id, athlete_id, kind, text_version, decision, decided_at)
      VALUES (app_tenant_id(), ${athleteId}::uuid, ${kind}, ${textVersion}::smallint, ${decision},
        GREATEST(date_trunc('milliseconds', clock_timestamp()),
          COALESCE((SELECT max(decided_at) + interval '1 millisecond' FROM consents WHERE athlete_id = ${athleteId}::uuid AND kind = ${kind}), '-infinity'::timestamptz)))`;
  }
}
