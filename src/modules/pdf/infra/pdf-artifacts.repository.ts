import { Injectable } from '@nestjs/common';
import { Db, type TxClient } from '../../../platform/db/index.js';
import type { PdfQa } from './pdf.client.js';

export type PdfKind = 'week' | 'wod';
export type PdfStatus = 'pending' | 'rendering' | 'ready' | 'qa_failed' | 'failed';
export type PdfFailureCode = 'PDF_QA_FAILED' | 'PDF_RENDER_FAILED';

export interface ArtifactRow {
  id: string;
  tenantId: string;
  createdAt: Date;
  kind: PdfKind;
  weekVersionId: string | null;
  wodId: string | null;
  status: PdfStatus;
  attempt: number;
  storageKey: string | null;
  fileName: string | null;
  sha256: Buffer | null;
  bytes: number | null;
  pages: number | null;
  qa: PdfQa | null;
  failureCode: PdfFailureCode | null;
  generatedAt: Date | null;
}
interface Sql {
  id: string; tenant_id: string; created_at: Date; kind: PdfKind; week_version_id: string | null; wod_id: string | null; status: PdfStatus; attempt: number; storage_key: string | null;
  file_name: string | null; sha256: Buffer | null; bytes: number | null; pages: number | null; qa: PdfQa | null; failure_code: PdfFailureCode | null; generated_at: Date | null;
}
const toRow = (r: Sql): ArtifactRow => ({
  id: r.id, tenantId: r.tenant_id, createdAt: r.created_at, kind: r.kind, weekVersionId: r.week_version_id, wodId: r.wod_id, status: r.status, attempt: r.attempt, storageKey: r.storage_key,
  fileName: r.file_name, sha256: r.sha256 ? Buffer.from(r.sha256) : null, // o Prisma devolve bytea como Uint8Array
   bytes: r.bytes, pages: r.pages, qa: r.qa, failureCode: r.failure_code, generatedAt: r.generated_at,
});

/** SQL de `pdf_artifacts`, sempre na transação atual (RLS pela equipe do contexto). */
@Injectable()
export class PdfArtifactsRepository {
  constructor(private readonly db: Db) {}

  /** Cria o artefato `pending` na transação dada (a da aprovação ou a da rota 59). */
  async insertPending(tx: TxClient, i: { tenantId: string; kind: PdfKind; weekVersionId: string }): Promise<string> {
    const r = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO pdf_artifacts (tenant_id, kind, week_version_id, status) VALUES (${i.tenantId}::uuid, ${i.kind}, ${i.weekVersionId}::uuid, 'pending') RETURNING id`;
    return r[0]!.id;
  }

  /** Serializa os pedidos da mesma versão até o fim da transação (a rota 59 não cria dois artefatos ao mesmo tempo). */
  async lockVersion(versionId: string): Promise<void> {
    await this.db.client().$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${versionId}, 17))`;
  }

  /** O último artefato da versão por `created_at` (desempate pelo id, que é uuidv7). */
  async latestOfVersion(versionId: string): Promise<ArtifactRow | null> {
    const r = await this.db.client().$queryRaw<Sql[]>`
      SELECT id, tenant_id, created_at, kind, week_version_id, wod_id, status, attempt::int AS attempt, storage_key, file_name, sha256, bytes, pages::int AS pages, qa, failure_code, generated_at FROM pdf_artifacts WHERE week_version_id = ${versionId}::uuid ORDER BY created_at DESC, id DESC LIMIT 1`;
    return r[0] ? toRow(r[0]) : null;
  }

  /** HIST-ET-022: artefato `pending` de um WOD, na transação dada (a da publicação ou a da rota 82). */
  async insertForWod(tx: TxClient, i: { tenantId: string; wodId: string }): Promise<string> {
    const r = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO pdf_artifacts (tenant_id, kind, wod_id, status) VALUES (${i.tenantId}::uuid, 'wod', ${i.wodId}::uuid, 'pending') RETURNING id`;
    return r[0]!.id;
  }

  /** Serializa os pedidos do mesmo WOD até o fim da transação (a rota 82 não cria dois artefatos ao mesmo tempo). */
  async lockWod(wodId: string): Promise<void> {
    await this.db.client().$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${wodId}, 22))`;
  }

  /** O último artefato do WOD por `created_at` (desempate pelo id, que é uuidv7). */
  async latestByWod(wodId: string): Promise<ArtifactRow | null> {
    const r = await this.db.client().$queryRaw<Sql[]>`
      SELECT id, tenant_id, created_at, kind, week_version_id, wod_id, status, attempt::int AS attempt, storage_key, file_name, sha256, bytes, pages::int AS pages, qa, failure_code, generated_at FROM pdf_artifacts WHERE wod_id = ${wodId}::uuid ORDER BY created_at DESC, id DESC LIMIT 1`;
    return r[0] ? toRow(r[0]) : null;
  }

  /** Estado do último artefato de cada WOD da lista. WOD sem artefato não aparece no mapa. */
  async latestStatusByWods(wodIds: readonly string[]): Promise<Map<string, PdfStatus>> {
    if (wodIds.length === 0) return new Map();
    const r = await this.db.client().$queryRaw<{ wod_id: string; status: PdfStatus }[]>`
      SELECT DISTINCT ON (wod_id) wod_id, status FROM pdf_artifacts WHERE wod_id = ANY(${[...wodIds]}::uuid[]) ORDER BY wod_id, created_at DESC, id DESC`;
    return new Map(r.map((x) => [x.wod_id, x.status]));
  }

  async find(id: string): Promise<ArtifactRow | null> {
    const r = await this.db.client().$queryRaw<Sql[]>`SELECT id, tenant_id, created_at, kind, week_version_id, wod_id, status, attempt::int AS attempt, storage_key, file_name, sha256, bytes, pages::int AS pages, qa, failure_code, generated_at FROM pdf_artifacts WHERE id = ${id}::uuid`;
    return r[0] ? toRow(r[0]) : null;
  }

  /** Trava a linha até o fim da transação: dois trabalhadores do mesmo artefato passam um de cada vez. */
  async lock(id: string): Promise<ArtifactRow | null> {
    const r = await this.db.client().$queryRaw<Sql[]>`SELECT id, tenant_id, created_at, kind, week_version_id, wod_id, status, attempt::int AS attempt, storage_key, file_name, sha256, bytes, pages::int AS pages, qa, failure_code, generated_at FROM pdf_artifacts WHERE id = ${id}::uuid FOR UPDATE`;
    return r[0] ? toRow(r[0]) : null;
  }

  /** Início de uma execução do trabalho: `rendering` e mais uma tentativa. */
  async markRendering(id: string): Promise<number> {
    const r = await this.db.client().$queryRaw<{ attempt: number }[]>`UPDATE pdf_artifacts SET status = 'rendering', attempt = attempt + 1 WHERE id = ${id}::uuid RETURNING attempt::int AS attempt`;
    return r[0]!.attempt;
  }

  async markReady(id: string, f: { storageKey: string; fileName: string; sha256: Buffer; bytes: number; qa: PdfQa }): Promise<void> {
    await this.db.client().$executeRaw`
      UPDATE pdf_artifacts SET status = 'ready', storage_key = ${f.storageKey}, file_name = ${f.fileName}, sha256 = ${f.sha256}, bytes = ${f.bytes}, pages = ${f.qa.pages}::smallint,
        qa = ${JSON.stringify(f.qa)}::jsonb, failure_code = NULL, generated_at = now() WHERE id = ${id}::uuid`;
  }

  async markQaFailed(id: string, qa: PdfQa): Promise<void> {
    await this.db.client().$executeRaw`UPDATE pdf_artifacts SET status = 'qa_failed', qa = ${JSON.stringify(qa)}::jsonb, failure_code = 'PDF_QA_FAILED' WHERE id = ${id}::uuid`;
  }

  async markFailed(id: string): Promise<void> {
    await this.db.client().$executeRaw`UPDATE pdf_artifacts SET status = 'failed', failure_code = 'PDF_RENDER_FAILED' WHERE id = ${id}::uuid`;
  }

  /** Artefatos `pending` ou `rendering` sem mudança há mais de `olderThanSec` segundos (a equipe vem do contexto). */
  async stuck(olderThanSec: number): Promise<Array<{ id: string; attempt: number }>> {
    return this.db.client().$queryRaw<{ id: string; attempt: number }[]>`
      SELECT id, attempt::int AS attempt FROM pdf_artifacts WHERE status IN ('pending','rendering') AND updated_at < now() - make_interval(secs => ${olderThanSec}::int) ORDER BY created_at`;
  }

  /** Só renova `updated_at` (o gatilho faz isso em todo UPDATE): o varredor não repete o artefato por mais 5 minutos. */
  async touch(id: string): Promise<void> {
    await this.db.client().$executeRaw`UPDATE pdf_artifacts SET status = status WHERE id = ${id}::uuid AND status IN ('pending','rendering')`;
  }
}
