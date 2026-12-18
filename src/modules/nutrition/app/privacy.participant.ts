import { Injectable } from '@nestjs/common';
import { HealthText } from '../../../platform/crypto/index.js';
import { Db } from '../../../platform/db/index.js';
import { readPaged, type EraseContext, type ErasePhase, type ExportEntry, type PersonalDataParticipant } from '../../../platform/privacy/index.js';
import { OpenRequests } from './analysis/open-requests.js';

interface MealRow {
  id: string; eaten_at: Date; kind: string; description_enc: Uint8Array | null; kcal: number | null; protein_g: string | null; carbs_g: string | null; fat_g: string | null;
  confirmed: boolean; source: string; photo_id: string | null; created_at: Date;
}
interface AnalysisRow {
  id: string; meal_id: string; status: string; foods_enc: Uint8Array | null; kcal_est: number | null; protein_est: string | null; carbs_est: string | null; fat_est: string | null;
  margin_pct: number | null; created_at: Date;
}
const num = (v: string | null): number | null => (v === null ? null : Number(v));

/**
 * Participante de dados pessoais do módulo `nutrition` (HIST-ET-027). Refeição e análise são dado de saúde (L-3): saem na fase `health`.
 * Antes de apagar as análises, o pedido de IA aberto de cada uma é acertado (a linha de `ai_requests` fica, L-8) e os ids das análises
 * (o `objectId` dos trabalhos `ai.meal`) ficam em `cleanup.objects`. Descrição e alimentos cifrados saem abertos: o arquivo é só do próprio titular.
 */
@Injectable()
export class NutritionPrivacyParticipant implements PersonalDataParticipant {
  readonly module = 'nutrition';
  readonly tables = ['meals', 'meal_analyses'] as const;
  readonly keeps = [] as const;
  readonly order = 10;

  constructor(
    private readonly db: Db,
    private readonly open: OpenRequests,
    private readonly text: HealthText,
  ) {}

  async *export(athleteId: string): AsyncIterable<ExportEntry> {
    const meals = await readPaged((after, limit) => this.db.transaction(() => this.db.client().$queryRaw<MealRow[]>`
      SELECT id, eaten_at, kind, description_enc, kcal, protein_g::text AS protein_g, carbs_g::text AS carbs_g, fat_g::text AS fat_g, confirmed, source, photo_id, created_at
      FROM meals WHERE athlete_id = ${athleteId}::uuid AND (${after}::uuid IS NULL OR id > ${after}::uuid) ORDER BY id LIMIT ${limit}::int`));
    yield {
      path: 'refeicoes',
      json: meals.map((m) => ({
        id: m.id, comidaEm: m.eaten_at.toISOString(), tipo: m.kind, descricao: this.text.open('meals', 'description', m.id, m.description_enc) ?? '', kcal: m.kcal, proteinaG: num(m.protein_g), carboidratoG: num(m.carbs_g),
        gorduraG: num(m.fat_g), confirmada: m.confirmed, origem: m.source, fotoId: m.photo_id, criadaEm: m.created_at.toISOString(),
      })),
    };
    const analyses = await readPaged((after, limit) => this.db.transaction(() => this.db.client().$queryRaw<AnalysisRow[]>`
      SELECT a.id, a.meal_id, a.status, a.foods_enc, a.kcal_est, a.protein_est::text AS protein_est, a.carbs_est::text AS carbs_est, a.fat_est::text AS fat_est,
             a.margin_pct::int AS margin_pct, a.created_at
      FROM meal_analyses a JOIN meals m ON m.tenant_id = a.tenant_id AND m.id = a.meal_id
      WHERE m.athlete_id = ${athleteId}::uuid AND (${after}::uuid IS NULL OR a.id > ${after}::uuid) ORDER BY a.id LIMIT ${limit}::int`));
    yield {
      path: 'analises-refeicao',
      json: analyses.map((a) => ({
        id: a.id, refeicaoId: a.meal_id, estado: a.status, alimentos: this.foods(a.id, a.foods_enc), kcalEstimada: a.kcal_est, proteinaEstimadaG: num(a.protein_est),
        carboidratoEstimadoG: num(a.carbs_est), gorduraEstimadaG: num(a.fat_est), margemPct: a.margin_pct, criadaEm: a.created_at.toISOString(),
      })),
    };
  }

  private foods(id: string, enc: Uint8Array | null): unknown {
    const json = this.text.open('meal_analyses', 'foods', id, enc);
    return json === null ? null : (JSON.parse(json) as unknown);
  }

  async erase(athleteId: string, phase: ErasePhase, ctx: EraseContext): Promise<void> {
    if (phase !== 'health') return;
    const c = this.db.client();
    const rows = await c.$queryRaw<{ id: string; ai_request_id: string }[]>`
      SELECT a.id, a.ai_request_id FROM meal_analyses a JOIN meals m ON m.tenant_id = a.tenant_id AND m.id = a.meal_id
      WHERE m.athlete_id = ${athleteId}::uuid`;
    await ctx.remember('objects', rows.map((r) => r.id));
    if (rows.length) await this.open.close(rows.map((r) => r.ai_request_id), 'AI_BAD_REQUEST');
    await c.$executeRaw`
      DELETE FROM meal_analyses a USING meals m WHERE m.tenant_id = a.tenant_id AND m.id = a.meal_id AND m.athlete_id = ${athleteId}::uuid`;
    await c.$executeRaw`DELETE FROM meals WHERE athlete_id = ${athleteId}::uuid`;
  }
}
