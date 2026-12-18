import { Injectable } from '@nestjs/common';
import type { AccessGrant } from '../../access/index.js';
import { HealthText } from '../../../platform/crypto/index.js';
import { Db } from '../../../platform/db/index.js';

export interface MealRow {
  id: string;
  eaten_at: Date;
  kind: 'breakfast' | 'lunch' | 'dinner' | 'snack' | 'other';
  description: string;
  kcal: number | null;
  protein_g: string | null;
  carbs_g: string | null;
  fat_g: string | null;
  confirmed: boolean;
  source: 'manual' | 'ai';
  photo_id: string | null;
  client_rev: number;
}
/** Linha como vem do banco: a descrição fica cifrada em `description_enc` (migração 031). */
export type StoredMealRow = Omit<MealRow, 'description'> & { description_enc: Uint8Array | null };
export interface MealLock { id: string; athleteId: string; clientRev: number; deletedAt: Date | null; photoId: string | null }
export interface MealWrite {
  id: string; athleteId: string; rev: number; eatenAt: string; kind: string; description: string;
  kcal: number | null; proteinG: number | null; carbsG: number | null; fatG: number | null; photoId: string | null;
}
export interface MealListFilter { from?: string; to?: string; mealId?: string; after: { at: string; id: string } | null; limit: number }

/**
 * Refeição é dado de saúde (L-3). Toda leitura recebe o `AccessGrant` como primeiro parâmetro: sem concessão do AccessGate, o código não compila
 * (`test/nutrition/meal-grant.spec-d.ts`). A escrita da sincronização usa só o id do ator (nunca o do corpo). A descrição e os valores nunca vão a registro.
 * A descrição é gravada cifrada (`description_enc`, ligada à equipe e ao id da refeição); lápide fica sem ela.
 */
@Injectable()
export class MealRepository {
  constructor(
    private readonly db: Db,
    private readonly text: HealthText,
  ) {}

  /** Abre a descrição da linha lida. Lápide não chega aqui (as leituras filtram `deleted_at`); sem valor, vale texto vazio. */
  openRow(r: StoredMealRow): MealRow {
    const { description_enc, ...rest } = r;
    return { ...rest, description: this.text.open('meals', 'description', r.id, description_enc) ?? '' };
  }

  /** Rota 84: sem lápide, `eaten_at` mais nova primeiro. `from` e `to` são dias no fuso da equipe, inclusive. */
  async list(grant: AccessGrant, f: MealListFilter): Promise<MealRow[]> {
    const rows = await this.db.client().$queryRaw<StoredMealRow[]>`
      WITH tz AS (SELECT timezone FROM teams WHERE id = app_tenant_id())
      SELECT m.id, m.eaten_at, m.kind, m.description_enc, m.kcal, m.protein_g::text AS protein_g, m.carbs_g::text AS carbs_g, m.fat_g::text AS fat_g,
             m.confirmed, m.source, m.photo_id, m.client_rev
      FROM meals m, tz
      WHERE m.athlete_id = ${grant.athleteId}::uuid AND m.deleted_at IS NULL
        AND (${f.from ?? null}::date IS NULL OR (m.eaten_at AT TIME ZONE tz.timezone)::date >= ${f.from ?? null}::date)
        AND (${f.to ?? null}::date IS NULL OR (m.eaten_at AT TIME ZONE tz.timezone)::date <= ${f.to ?? null}::date)
        AND (${f.mealId ?? null}::uuid IS NULL OR m.id = ${f.mealId ?? null}::uuid)
        AND (${f.after?.at ?? null}::timestamptz IS NULL OR (m.eaten_at, m.id) < (${f.after?.at ?? null}::timestamptz, ${f.after?.id ?? null}::uuid))
      ORDER BY m.eaten_at DESC, m.id DESC
      LIMIT ${f.limit + 1}`;
    return rows.map((r) => this.openRow(r));
  }

  /** Rota 85: refeições do dia no fuso da equipe, em ordem de hora. */
  async day(grant: AccessGrant, date: string): Promise<{ timezone: string; rows: MealRow[] }> {
    const tz = await this.db.client().$queryRaw<{ timezone: string }[]>`SELECT timezone FROM teams WHERE id = app_tenant_id()`;
    const rows = await this.db.client().$queryRaw<StoredMealRow[]>`
      SELECT m.id, m.eaten_at, m.kind, m.description_enc, m.kcal, m.protein_g::text AS protein_g, m.carbs_g::text AS carbs_g, m.fat_g::text AS fat_g,
             m.confirmed, m.source, m.photo_id, m.client_rev
      FROM meals m JOIN teams t ON t.id = m.tenant_id
      WHERE m.athlete_id = ${grant.athleteId}::uuid AND m.deleted_at IS NULL AND (m.eaten_at AT TIME ZONE t.timezone)::date = ${date}::date
      ORDER BY m.eaten_at, m.id`;
    return { timezone: tz[0]?.timezone ?? 'UTC', rows: rows.map((r) => this.openRow(r)) };
  }

  // ---- Sincronização (escrita do próprio aluno) ----
  async dbNow(): Promise<Date> {
    return (await this.db.client().$queryRaw<{ n: Date }[]>`SELECT now() AS n`)[0]!.n;
  }

  async lock(id: string): Promise<MealLock | null> {
    const r = await this.db.client().$queryRaw<{ id: string; athlete_id: string; client_rev: number; deleted_at: Date | null; photo_id: string | null }[]>`
      SELECT id, athlete_id, client_rev, deleted_at, photo_id FROM meals WHERE id = ${id}::uuid FOR UPDATE`;
    const x = r[0];
    return x ? { id: x.id, athleteId: x.athlete_id, clientRev: x.client_rev, deletedAt: x.deleted_at, photoId: x.photo_id } : null;
  }

  /** Grava só com revisão maior, mesmo aluno e sem lápide. `null`: nada foi gravado. Gramas com 1 casa. */
  async upsert(w: MealWrite): Promise<number | null> {
    const r = await this.db.client().$queryRaw<{ client_rev: number }[]>`
      INSERT INTO meals (id, tenant_id, client_rev, athlete_id, eaten_at, kind, description_enc, kcal, protein_g, carbs_g, fat_g, photo_id, confirmed, source)
      VALUES (${w.id}::uuid, app_tenant_id(), ${w.rev}::int, ${w.athleteId}::uuid, ${w.eatenAt}::timestamptz, ${w.kind},
              ${this.text.seal('meals', 'description', w.id, w.description)}::bytea, ${w.kcal}::int,
              round(${w.proteinG}::numeric, 1), round(${w.carbsG}::numeric, 1), round(${w.fatG}::numeric, 1), ${w.photoId}::uuid, true, 'manual')
      ON CONFLICT (id) DO UPDATE SET eaten_at = EXCLUDED.eaten_at, kind = EXCLUDED.kind, description_enc = EXCLUDED.description_enc, kcal = EXCLUDED.kcal,
        protein_g = EXCLUDED.protein_g, carbs_g = EXCLUDED.carbs_g, fat_g = EXCLUDED.fat_g, photo_id = EXCLUDED.photo_id, client_rev = EXCLUDED.client_rev,
        received_at = now()
      WHERE meals.client_rev < EXCLUDED.client_rev AND meals.athlete_id = EXCLUDED.athlete_id AND meals.deleted_at IS NULL
      RETURNING client_rev`;
    return r[0]?.client_rev ?? null;
  }

  /** Lápide sem conteúdo (guarda a chave de idempotência). `false`: nada mudou. A foto antiga vem de `lock`, lida antes na mesma transação. */
  async tombstone(athleteId: string, id: string, rev: number): Promise<boolean> {
    const n = await this.db.client().$executeRaw`
      UPDATE meals SET deleted_at = now(), client_rev = ${rev}::int, description_enc = NULL, kcal = NULL, protein_g = NULL, carbs_g = NULL, fat_g = NULL,
        photo_id = NULL, received_at = now()
      WHERE id = ${id}::uuid AND athlete_id = ${athleteId}::uuid AND client_rev < ${rev}::int AND deleted_at IS NULL`;
    return n === 1;
  }

  /** Revogação de (f) com apagar: todas as refeições do aluno viram lápide. A revisão sobe 1 para o aparelho ver a mudança. */
  async tombstoneAll(athleteId: string): Promise<number> {
    return this.db.client().$executeRaw`
      UPDATE meals SET deleted_at = now(), client_rev = client_rev + 1, description_enc = NULL, kcal = NULL, protein_g = NULL, carbs_g = NULL, fat_g = NULL,
        photo_id = NULL, received_at = now()
      WHERE athlete_id = ${athleteId}::uuid AND deleted_at IS NULL`;
  }
}
