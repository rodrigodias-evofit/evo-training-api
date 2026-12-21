import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import type { EraseContext, ErasePhase, ExportEntry, PersonalDataParticipant } from '../../../platform/privacy/index.js';

/**
 * Participante de dados pessoais do módulo `weeks` (HIST-ET-027). Fase `rest`: UMA instrução, `DELETE FROM weeks WHERE athlete_id = $1`;
 * versões, dias, blocos e itens saem pelo ON DELETE CASCADE (o gatilho `week_tree_guard` da HIST-ET-015 só deixa apagar filho de versão
 * publicada ou arquivada em cascata a partir de `weeks`). Antes, os ids das versões e dos pedidos de IA (o `objectId` dos trabalhos `ai.week`)
 * vão para `cleanup.objects`. Roda depois de `training` e de `pdf` (ordem 60 e 65).
 */
@Injectable()
export class WeeksPrivacyParticipant implements PersonalDataParticipant {
  readonly module = 'weeks';
  readonly tables = ['weeks', 'week_versions', 'week_days', 'week_blocks', 'week_items'] as const;
  readonly keeps = [] as const;
  readonly order = 70;

  constructor(private readonly db: Db) {}

  async *export(athleteId: string): AsyncIterable<ExportEntry> {
    const weeks = await this.db.transaction(() => this.db.client().$queryRaw<unknown[]>`
      SELECT w.id, w.start_date::text AS "inicio", w.created_at AS "criadaEm",
        COALESCE((SELECT json_agg(json_build_object(
          'id', v.id, 'numero', v.version_no, 'estado', v.state, 'intencao', v.intent, 'fase', v.phase, 'origem', v.source,
          'aprovadaEm', v.approved_at, 'publicadaEm', v.published_at, 'resumoMudancas', v.change_summary,
          'dias', COALESCE((SELECT json_agg(json_build_object(
            'dia', d.day_index, 'titulo', d.title, 'partes', d.parts,
            'blocos', COALESCE((SELECT json_agg(json_build_object(
              'parte', b.part, 'posicao', b.position, 'tipo', b.kind, 'titulo', b.title, 'formato', b.format, 'parametros', b.format_params, 'descricao', b.description,
              'itens', COALESCE((SELECT json_agg(json_build_object(
                'posicao', i.position, 'exercicioId', i.exercise_id, 'exercicio', e.name_pt, 'series', i.sets, 'repeticoes', i.reps, 'porLado', i.per_side,
                'duracaoSeg', i.duration_sec, 'descansoSeg', i.rest_sec, 'distanciaM', i.distance_m, 'calorias', i.calories, 'tipoCarga', i.load_kind, 'carga', i.load_value, 'rpe', i.rpe,
                'nota', i.note) ORDER BY i.position) FROM week_items i JOIN exercises e ON e.id = i.exercise_id WHERE i.block_id = b.id), '[]'::json)
            ) ORDER BY b.part, b.position) FROM week_blocks b WHERE b.day_id = d.id), '[]'::json)
          ) ORDER BY d.day_index) FROM week_days d WHERE d.version_id = v.id), '[]'::json)
        ) ORDER BY v.version_no) FROM week_versions v WHERE v.week_id = w.id), '[]'::json) AS "versoes"
      FROM weeks w WHERE w.athlete_id = ${athleteId}::uuid ORDER BY w.start_date, w.id`);
    yield { path: 'semanas', json: weeks };
  }

  async erase(athleteId: string, phase: ErasePhase, ctx: EraseContext): Promise<void> {
    if (phase !== 'rest') return;
    const versions = await this.db.client().$queryRaw<{ id: string; ai_request_id: string | null }[]>`
      SELECT v.id, v.ai_request_id FROM week_versions v JOIN weeks w ON w.tenant_id = v.tenant_id AND w.id = v.week_id WHERE w.athlete_id = ${athleteId}::uuid`;
    await ctx.remember('objects', versions.flatMap((v) => (v.ai_request_id ? [v.id, v.ai_request_id] : [v.id])));
    await this.db.client().$executeRaw`DELETE FROM weeks WHERE athlete_id = ${athleteId}::uuid`;
  }
}
