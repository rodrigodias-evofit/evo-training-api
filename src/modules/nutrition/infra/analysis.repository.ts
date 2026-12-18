import { Injectable } from '@nestjs/common';
import type { AccessGrant } from '../../access/index.js';
import { HealthText } from '../../../platform/crypto/index.js';
import { Db } from '../../../platform/db/index.js';
import { MealRepository, type StoredMealRow, type MealRow } from './meal.repository.js';

export type AnalysisStatus = 'pending' | 'ready' | 'failed' | 'confirmed' | 'discarded';
export interface AnalysisRow {
  id: string;
  meal_id: string;
  status: AnalysisStatus;
  foods: unknown;
  kcal_est: number | null;
  protein_est: string | null;
  carbs_est: string | null;
  fat_est: string | null;
  margin_pct: number | null;
  disclaimer_code: string | null;
  failure_code: string | null;
}
/** O que o trabalho `ai.meal` lê na fase 1 e na fase 3. */
export interface AnalysisJobRow {
  id: string;
  status: AnalysisStatus;
  meal_id: string;
  photo_id: string;
  ai_request_id: string;
  athlete_id: string;
  description: string;
}
export interface EstimateWrite {
  foods: Array<{ name: string; portion: string; kcal: number }>;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  marginPct: number;
}
export interface ConfirmWrite { kcal: number; proteinG: number; carbsG: number; fatG: number; description: string | null }

/**
 * `meal_analyses` (HIST-ET-024). Toda chamada roda na transação do chamador, com a equipe no contexto (RLS).
 * Estimativa, alimentos e descrição nunca vão para registro. Quem lê para o aluno já passou pelo AccessGate.
 * A lista de alimentos (`foods_enc`) e a descrição da refeição (`meals.description_enc`) ficam cifradas (migração 031) e só abrem aqui.
 */
@Injectable()
export class AnalysisRepository {
  constructor(
    private readonly db: Db,
    private readonly text: HealthText,
    private readonly meals: MealRepository,
  ) {}

  // ---- rota 86 ----
  /** Refeição do aluno, sem lápide, travada até o fim da transação (pedidos simultâneos da mesma refeição esperam aqui). */
  async lockOwnMeal(athleteId: string, mealId: string): Promise<{ id: string; photoId: string | null } | null> {
    const r = await this.db.client().$queryRaw<{ id: string; photo_id: string | null }[]>`
      SELECT id, photo_id FROM meals WHERE id = ${mealId}::uuid AND athlete_id = ${athleteId}::uuid AND deleted_at IS NULL FOR UPDATE`;
    return r[0] ? { id: r[0].id, photoId: r[0].photo_id } : null;
  }

  async hasPending(mealId: string): Promise<boolean> {
    const r = await this.db.client().$queryRaw<{ one: number }[]>`SELECT 1 AS one FROM meal_analyses WHERE meal_id = ${mealId}::uuid AND status = 'pending' LIMIT 1`;
    return r.length > 0;
  }

  /** Análises `ready` e `failed` anteriores viram `discarded`, sem estimativa. */
  async discardPrevious(mealId: string): Promise<void> {
    await this.db.client().$executeRaw`
      UPDATE meal_analyses SET status = 'discarded', foods_enc = NULL, kcal_est = NULL, protein_est = NULL, carbs_est = NULL, fat_est = NULL, margin_pct = NULL
      WHERE meal_id = ${mealId}::uuid AND status IN ('ready', 'failed')`;
  }

  async insertPending(i: { mealId: string; photoId: string; aiRequestId: string }): Promise<string> {
    const r = await this.db.client().$queryRaw<{ id: string }[]>`
      INSERT INTO meal_analyses (tenant_id, meal_id, photo_id, ai_request_id, status)
      VALUES (app_tenant_id(), ${i.mealId}::uuid, ${i.photoId}::uuid, ${i.aiRequestId}::uuid, 'pending') RETURNING id`;
    return r[0]!.id;
  }

  // ---- trabalho ai.meal ----
  async lockForJob(id: string): Promise<AnalysisJobRow | null> {
    const r = await this.db.client().$queryRaw<Array<Omit<AnalysisJobRow, 'description'> & { description_enc: Uint8Array | null }>>`
      SELECT a.id, a.status, a.meal_id, a.photo_id, a.ai_request_id, m.athlete_id, m.description_enc
      FROM meal_analyses a JOIN meals m ON m.id = a.meal_id
      WHERE a.id = ${id}::uuid FOR UPDATE OF a`;
    if (!r[0]) return null;
    const { description_enc, ...row } = r[0];
    return { ...row, description: this.text.open('meals', 'description', row.meal_id, description_enc) ?? '' };
  }

  async identity(athleteId: string): Promise<{ name: string | null; email: string | null; birthDate: string | null } | null> {
    const r = await this.db.client().$queryRaw<{ name: string | null; email: string | null; birth_date: string | null }[]>`
      SELECT name, email, birth_date::text AS birth_date FROM users WHERE id = ${athleteId}::uuid`;
    return r[0] ? { name: r[0].name, email: r[0].email, birthDate: r[0].birth_date } : null;
  }

  async markReady(id: string, e: EstimateWrite): Promise<void> {
    await this.db.client().$executeRaw`
      UPDATE meal_analyses SET status = 'ready', foods_enc = ${this.text.seal('meal_analyses', 'foods', id, JSON.stringify(e.foods))}::bytea, kcal_est = ${e.kcal}::int,
        protein_est = round(${e.proteinG}::numeric, 1), carbs_est = round(${e.carbsG}::numeric, 1), fat_est = round(${e.fatG}::numeric, 1),
        margin_pct = ${e.marginPct}::smallint, disclaimer_code = 'ESTIMATE_CHECK_BEFORE_SAVE', failure_code = NULL
      WHERE id = ${id}::uuid AND status = 'pending'`;
  }

  /** Fim sem estimativa (`failed` ou `discarded`). Só sai de `pending`. */
  async markEnded(id: string, status: 'failed' | 'discarded', failureCode: string): Promise<boolean> {
    const n = await this.db.client().$executeRaw`
      UPDATE meal_analyses SET status = ${status}, failure_code = ${failureCode.slice(0, 40)}, foods_enc = NULL, kcal_est = NULL, protein_est = NULL,
        carbs_est = NULL, fat_est = NULL, margin_pct = NULL, disclaimer_code = NULL
      WHERE id = ${id}::uuid AND status = 'pending'`;
    return n === 1;
  }

  // ---- varredura ----
  /** Análise `pending` há mais de `minutes` minutos vira `failed` com AI_TIMEOUT. Devolve o pedido de IA de cada uma. */
  failStale(minutes: number): Promise<Array<{ id: string; ai_request_id: string }>> {
    return this.db.client().$queryRaw`
      UPDATE meal_analyses SET status = 'failed', failure_code = 'AI_TIMEOUT'
      WHERE status = 'pending' AND created_at < now() - make_interval(mins => ${minutes}::int)
      RETURNING id, ai_request_id`;
  }

  // ---- rota 87 ----
  /** Última análise da refeição, travada. */
  async lockLatest(mealId: string): Promise<{ id: string; status: AnalysisStatus } | null> {
    const r = await this.db.client().$queryRaw<{ id: string; status: AnalysisStatus }[]>`
      SELECT id, status FROM meal_analyses WHERE meal_id = ${mealId}::uuid ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE`;
    return r[0] ?? null;
  }

  /** Grava na refeição os valores confirmados pelo aluno. `null`: a refeição não é do aluno ou tem lápide. */
  async confirmMeal(athleteId: string, mealId: string, v: ConfirmWrite): Promise<MealRow | null> {
    const descriptionEnc = this.text.sealOrNull('meals', 'description', mealId, v.description);
    const r = await this.db.client().$queryRaw<StoredMealRow[]>`
      UPDATE meals SET kcal = ${v.kcal}::int, protein_g = round(${v.proteinG}::numeric, 1), carbs_g = round(${v.carbsG}::numeric, 1),
        fat_g = round(${v.fatG}::numeric, 1), description_enc = COALESCE(${descriptionEnc}::bytea, description_enc), source = 'ai', confirmed = true,
        client_rev = client_rev + 1, received_at = now()
      WHERE id = ${mealId}::uuid AND athlete_id = ${athleteId}::uuid AND deleted_at IS NULL
      RETURNING id, eaten_at, kind, description_enc, kcal, protein_g::text AS protein_g, carbs_g::text AS carbs_g, fat_g::text AS fat_g,
        confirmed, source, photo_id, client_rev`;
    return r[0] ? this.meals.openRow(r[0]) : null;
  }

  async markConfirmed(id: string): Promise<void> {
    await this.db.client().$executeRaw`UPDATE meal_analyses SET status = 'confirmed' WHERE id = ${id}::uuid AND status = 'ready'`;
  }

  // ---- leitura do aluno (rotas 84, 85 e 87) ----
  /** Última análise de cada refeição dada, só do próprio aluno: concessão que não é `self` (treinador) é erro de programa. */
  async latestByMeals(grant: AccessGrant, mealIds: string[]): Promise<Map<string, AnalysisRow>> {
    if (grant.kind !== 'self') throw new Error('ANALYSIS_ONLY_FOR_SELF');
    if (mealIds.length === 0) return new Map();
    const rows = await this.db.client().$queryRaw<Array<Omit<AnalysisRow, 'foods'> & { foods_enc: Uint8Array | null }>>`
      SELECT DISTINCT ON (a.meal_id) a.id, a.meal_id, a.status, a.foods_enc, a.kcal_est, a.protein_est::text AS protein_est, a.carbs_est::text AS carbs_est,
        a.fat_est::text AS fat_est, a.margin_pct, a.disclaimer_code, a.failure_code
      FROM meal_analyses a JOIN meals m ON m.id = a.meal_id
      WHERE a.meal_id = ANY(${mealIds}::uuid[]) AND m.athlete_id = ${grant.athleteId}::uuid
      ORDER BY a.meal_id, a.created_at DESC, a.id DESC`;
    return new Map(rows.map(({ foods_enc, ...r }) => [r.meal_id, { ...r, foods: this.openFoods(r.id, foods_enc) }]));
  }

  /** Lista de alimentos aberta (JSON). Sem valor: `null`, como a coluna jsonb vazia de antes. */
  openFoods(analysisId: string, enc: Uint8Array | null): unknown {
    const json = this.text.open('meal_analyses', 'foods', analysisId, enc);
    return json === null ? null : (JSON.parse(json) as unknown);
  }

  // ---- revogação e apagamento de foto ----
  /** (b) revogada: análises abertas do aluno viram `discarded`, sem estimativa. */
  async discardOpenForAthlete(athleteId: string): Promise<number> {
    return this.db.client().$executeRaw`
      UPDATE meal_analyses SET status = 'discarded', failure_code = 'CONSENT_REVOKED', foods_enc = NULL, kcal_est = NULL, protein_est = NULL,
        carbs_est = NULL, fat_est = NULL, margin_pct = NULL, disclaimer_code = NULL
      WHERE status IN ('pending', 'ready') AND meal_id IN (SELECT id FROM meals WHERE athlete_id = ${athleteId}::uuid)`;
  }

  /** Pedidos de IA das análises `pending` que vão sumir (para acertar o pedido antes de apagar a linha). */
  pendingRequestsOfAthlete(athleteId: string): Promise<Array<{ ai_request_id: string }>> {
    return this.db.client().$queryRaw`
      SELECT ai_request_id FROM meal_analyses WHERE status = 'pending' AND meal_id IN (SELECT id FROM meals WHERE athlete_id = ${athleteId}::uuid)`;
  }

  deleteForAthlete(athleteId: string): Promise<number> {
    return this.db.client().$executeRaw`DELETE FROM meal_analyses WHERE meal_id IN (SELECT id FROM meals WHERE athlete_id = ${athleteId}::uuid)`;
  }

  pendingRequestsOfPhoto(photoId: string): Promise<Array<{ ai_request_id: string }>> {
    return this.db.client().$queryRaw`SELECT ai_request_id FROM meal_analyses WHERE status = 'pending' AND photo_id = ${photoId}::uuid`;
  }

  deleteForPhoto(photoId: string): Promise<number> {
    return this.db.client().$executeRaw`DELETE FROM meal_analyses WHERE photo_id = ${photoId}::uuid`;
  }
}
