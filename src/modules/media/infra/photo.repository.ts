import { Injectable } from '@nestjs/common';
import type { WrappedKeyRow } from '../../../platform/crypto/index.js';
import { Db } from '../../../platform/db/index.js';
import type { PhotoPurpose } from '../domain/photo-policy.js';

export type PhotoStatus = 'pending' | 'active' | 'deleting';
export interface PhotoRow {
  id: string;
  tenantId: string;
  athleteId: string;
  purpose: PhotoPurpose;
  angle: string | null;
  takenOn: string | null;
  storageKey: string;
  bytes: number;
  width: number;
  height: number;
  sha256: Buffer;
  dekWrapped: Buffer;
  nonce: Buffer;
  keyVersion: number;
  status: PhotoStatus;
  createdAt: Date;
}
export interface PhotoInsert {
  id: string;
  athleteId: string;
  purpose: PhotoPurpose;
  angle: string | null;
  takenOn: string | null;
  storageKey: string;
  bytes: number;
  width: number;
  height: number;
  sha256: Buffer;
  dekWrapped: Buffer;
  nonce: Buffer;
  keyVersion: number;
}

/** Metadados de uma foto, sem nada que abra o arquivo (HIST-ET-026). */
export interface PhotoMetaRow { id: string; status: PhotoStatus; angle: string | null; taken_on: string | null; width: number; height: number; created_at: Date }

interface Sql {
  id: string; tenant_id: string; athlete_id: string; purpose: PhotoPurpose; angle: string | null; taken_on: string | null; storage_key: string;
  bytes: number; width: number; height: number; sha256: Uint8Array; dek_wrapped: Uint8Array; nonce: Uint8Array; key_version: number; status: PhotoStatus; created_at: Date;
}
// O Prisma devolve bytea como Uint8Array.
const toRow = (r: Sql): PhotoRow => ({
  id: r.id, tenantId: r.tenant_id, athleteId: r.athlete_id, purpose: r.purpose, angle: r.angle, takenOn: r.taken_on, storageKey: r.storage_key,
  bytes: r.bytes, width: r.width, height: r.height, sha256: Buffer.from(r.sha256), dekWrapped: Buffer.from(r.dek_wrapped), nonce: Buffer.from(r.nonce),
  keyVersion: r.key_version, status: r.status, createdAt: r.created_at,
});

/**
 * SQL da tabela `photos`, sempre na transação atual (a RLS limita à equipe). SÓ `photo.service.ts` importa este arquivo (no-photo-bypass.spec):
 * nenhum outro código marca foto como `deleting` nem lê `photos`. Leitura, link e comparação enxergam só foto `active`.
 */
@Injectable()
export class PhotoRepository {
  constructor(private readonly db: Db) {}

  async insertPending(p: PhotoInsert): Promise<Date> {
    const r = await this.db.client().$queryRaw<{ created_at: Date }[]>`
      INSERT INTO photos (id, tenant_id, athlete_id, purpose, angle, taken_on, storage_key, mime, bytes, width, height, sha256, dek_wrapped, nonce, key_version, status)
      VALUES (${p.id}::uuid, app_tenant_id(), ${p.athleteId}::uuid, ${p.purpose}, ${p.angle}, ${p.takenOn}::date, ${p.storageKey}, 'image/jpeg', ${p.bytes}::int,
              ${p.width}::smallint, ${p.height}::smallint, ${p.sha256}, ${p.dekWrapped}, ${p.nonce}, ${p.keyVersion}::smallint, 'pending')
      RETURNING created_at`;
    return r[0]!.created_at;
  }

  /**
   * Teto de fotos por aluno e finalidade: trava o par (aluno, finalidade) até o fim da transação e conta as fotos vivas
   * (`pending` e `active`). Foto `deleting` não conta: apagar libera a vaga. Dois envios simultâneos não passam juntos do teto.
   */
  async lockAndCountLive(athleteId: string, purpose: PhotoPurpose): Promise<number> {
    await this.db.client().$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${athleteId}::uuid::text || ':photo:' || ${purpose}::text, 31))`;
    const r = await this.db.client().$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM photos WHERE athlete_id = ${athleteId}::uuid AND purpose = ${purpose} AND status IN ('pending', 'active')`;
    return r[0]?.n ?? 0;
  }

  /** L-68: com o aluno fora de `active` (apagamento da conta começou), a foto nunca vira `active`. `false`: nenhuma linha mudou. */
  async activate(id: string): Promise<boolean> {
    const n = await this.db.client().$executeRaw`
      UPDATE photos SET status = 'active'
      WHERE id = ${id}::uuid AND status = 'pending' AND EXISTS (SELECT 1 FROM users u WHERE u.id = photos.athlete_id AND u.status = 'active')`;
    return n === 1;
  }

  async findActive(id: string): Promise<PhotoRow | null> {
    const r = await this.db.client().$queryRaw<Sql[]>`
      SELECT id, tenant_id, athlete_id, purpose, angle, taken_on::text AS taken_on, storage_key, bytes, width::int AS width, height::int AS height,
             sha256, dek_wrapped, nonce, key_version::int AS key_version, status, created_at
      FROM photos WHERE id = ${id}::uuid AND status = 'active'`;
    return r[0] ? toRow(r[0]) : null;
  }

  /** Trava a linha (qualquer estado) para a transição a `deleting`. */
  async lockStatus(id: string): Promise<PhotoStatus | null> {
    const r = await this.db.client().$queryRaw<{ status: PhotoStatus }[]>`SELECT status FROM photos WHERE id = ${id}::uuid FOR UPDATE`;
    return r[0]?.status ?? null;
  }

  async setDeleting(id: string): Promise<boolean> {
    const n = await this.db.client().$executeRaw`
      UPDATE photos SET status = 'deleting', deleted_at = now() WHERE id = ${id}::uuid AND status IN ('pending', 'active')`;
    return n === 1;
  }

  /** A refeição que apontava para a foto fica sem foto (a descrição e os valores do aluno ficam). */
  async detachMeals(id: string): Promise<void> {
    await this.db.client().$executeRaw`UPDATE meals SET photo_id = NULL WHERE photo_id = ${id}::uuid`;
  }

  async deletingKey(id: string): Promise<string | null> {
    const r = await this.db.client().$queryRaw<{ storage_key: string }[]>`SELECT storage_key FROM photos WHERE id = ${id}::uuid AND status = 'deleting' FOR UPDATE`;
    return r[0]?.storage_key ?? null;
  }

  async deleteRow(id: string): Promise<void> {
    await this.db.client().$executeRaw`DELETE FROM photos WHERE id = ${id}::uuid AND status = 'deleting'`;
  }

  async isOwnedActive(athleteId: string, id: string, purpose: PhotoPurpose): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ one: number }[]>`
      SELECT 1 AS one FROM photos WHERE id = ${id}::uuid AND athlete_id = ${athleteId}::uuid AND purpose = ${purpose} AND status = 'active'`;
    return r.length > 0;
  }

  async isOwnedLive(athleteId: string, id: string): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ one: number }[]>`
      SELECT 1 AS one FROM photos WHERE id = ${id}::uuid AND athlete_id = ${athleteId}::uuid AND status IN ('pending', 'active') FOR UPDATE`;
    return r.length > 0;
  }

  async idsFor(athleteId: string, purpose: PhotoPurpose, statuses: PhotoStatus[]): Promise<string[]> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`
      SELECT id FROM photos WHERE athlete_id = ${athleteId}::uuid AND purpose = ${purpose} AND status = ANY(${statuses}::text[]) ORDER BY created_at, id`;
    return r.map((x) => x.id);
  }

  /**
   * HIST-ET-026: metadados (nunca chave, bytes, sha256 nem envelope) das fotos do aluno por finalidade e estado, mais nova primeiro
   * (`taken_on`, depois `created_at` e `id`, decrescentes). `afterId` é a última foto da página anterior: a posição vem do banco,
   * só entre as fotos do mesmo aluno e finalidade (âncora que sumiu devolve página vazia). `limit` nulo: sem limite.
   */
  async listMeta(athleteId: string, purpose: PhotoPurpose, q: { statuses: PhotoStatus[]; ids: string[] | null; afterId: string | null; limit: number | null }): Promise<PhotoMetaRow[]> {
    return this.db.client().$queryRaw<PhotoMetaRow[]>`
      SELECT p.id, p.status, p.angle, p.taken_on::text AS taken_on, p.width::int AS width, p.height::int AS height, p.created_at
      FROM photos p
      WHERE p.athlete_id = ${athleteId}::uuid AND p.purpose = ${purpose} AND p.status = ANY(${q.statuses}::text[])
        AND (${q.ids}::uuid[] IS NULL OR p.id = ANY(${q.ids}::uuid[]))
        AND (${q.afterId}::uuid IS NULL OR (COALESCE(p.taken_on, p.created_at::date), p.created_at, p.id) < (
          SELECT COALESCE(x.taken_on, x.created_at::date), x.created_at, x.id FROM photos x
          WHERE x.id = ${q.afterId}::uuid AND x.athlete_id = ${athleteId}::uuid AND x.purpose = ${purpose}))
      ORDER BY COALESCE(p.taken_on, p.created_at::date) DESC, p.created_at DESC, p.id DESC
      LIMIT ${q.limit}::int`;
  }

  // ---- Varredura (photo-sweep.ts) ----
  /** (a) `pending` com mais de 1 hora: a queda entre o `put` e a ativação deixa a linha assim. */
  async stalePending(): Promise<string[]> {
    return (await this.db.client().$queryRaw<{ id: string }[]>`
      SELECT id FROM photos WHERE status = 'pending' AND created_at < now() - interval '1 hour' ORDER BY created_at LIMIT 500`).map((x) => x.id);
  }
  /** (b) `deleting` com mais de 1 hora: o trabalho `media.purge` não terminou. */
  async staleDeleting(): Promise<string[]> {
    return (await this.db.client().$queryRaw<{ id: string }[]>`
      SELECT id FROM photos WHERE status = 'deleting' AND COALESCE(deleted_at, created_at) < now() - interval '1 hour' ORDER BY created_at LIMIT 500`).map((x) => x.id);
  }
  /** (c) Foto de refeição `active` sem refeição há mais de 7 dias (L-69: a operação `meal` pode ficar retida no aparelho). */
  async orphanMealPhotos(): Promise<string[]> {
    return (await this.db.client().$queryRaw<{ id: string }[]>`
      SELECT p.id FROM photos p
      WHERE p.purpose = 'meal' AND p.status = 'active' AND p.created_at < now() - interval '7 days'
        AND NOT EXISTS (SELECT 1 FROM meals m WHERE m.photo_id = p.id)
      ORDER BY p.created_at LIMIT 500`).map((x) => x.id);
  }

  /** Rotação da chave mestra: fotos da equipe com versão diferente da atual, em ordem de id, depois de `after`. Só id, DEK e versão. */
  oldKeys(current: number, after: string, limit: number): Promise<WrappedKeyRow[]> {
    return this.db.client().$queryRaw<WrappedKeyRow[]>`
      SELECT id, dek_wrapped, key_version::int AS key_version FROM photos
      WHERE key_version <> ${current}::smallint AND id > ${after}::uuid ORDER BY id LIMIT ${limit}`;
  }

  /** Troca a DEK embrulhada e a versão só se a linha ainda tem as lidas. Devolve 1 ou 0. */
  replaceKey(id: string, oldVersion: number, oldDek: Buffer, dek: Buffer, version: number): Promise<number> {
    return this.db.client().$executeRaw`
      UPDATE photos SET dek_wrapped = ${dek}, key_version = ${version}::smallint
      WHERE id = ${id}::uuid AND key_version = ${oldVersion}::smallint AND dek_wrapped = ${oldDek}`;
  }
}
