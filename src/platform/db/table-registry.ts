export type Scope = 'T' | 'M' | 'G'; // equipe, misto, global

export interface TableEntry {
  name: string;
  scope: Scope;
  health: boolean; // dado de saúde (P-2)
  tenantCol: string | null; // coluna da equipe: 'tenant_id', 'id' (só `teams`) ou null (global)
  pk: string[]; // colunas da chave primária (`teams`: ['id']; `idempotency_keys`: ['tenant_id','user_id','key']; `exercise_equipment`: ['exercise_id','equipment_code'])
  mode: 'crud' | 'append' | 'read' | 'custom'; // 'custom' = política própria (M catálogo, audit_log, teams)
  athleteColumn: string | null; // coluna do aluno, se houver (exportação e apagamento)
  exporter: string | null;
  eraser: string | null;
}
// O teste gerado usa tenantCol e pk (nunca `id` nem `tenant_id` fixos). Em `append` e `read`, o passo
// "UPDATE afeta 0 linhas" aceita 0 linhas OU o erro 42501 (app não tem UPDATE nessas tabelas).

/** Cada história que cria tabela acrescenta uma linha aqui, no fim da lista. */
export const tableRegistry: readonly TableEntry[] = [
  { name: 'teams', scope: 'T', health: false, tenantCol: 'id', pk: ['id'], mode: 'crud', athleteColumn: null, exporter: null, eraser: null },
  { name: 'users', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: 'id', exporter: null, eraser: null },
  { name: 'sessions', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: null, exporter: null, eraser: null },
  { name: 'terms_acceptances', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'append', athleteColumn: null, exporter: null, eraser: null },
  { name: 'audit_log', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'custom', athleteColumn: null, exporter: null, eraser: null },
  { name: 'login_throttle', scope: 'G', health: false, tenantCol: null, pk: ['email_hmac'], mode: 'custom', athleteColumn: null, exporter: null, eraser: null },
  { name: 'consent_texts', scope: 'G', health: false, tenantCol: null, pk: ['kind', 'version'], mode: 'read', athleteColumn: null, exporter: null, eraser: null },
  { name: 'invites', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: null, exporter: null, eraser: null },
  { name: 'password_resets', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: null, exporter: null, eraser: null },
  { name: 'idempotency_keys', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['tenant_id', 'user_id', 'key'], mode: 'crud', athleteColumn: null, exporter: null, eraser: null },
  { name: 'athlete_links', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: 'athlete_id', exporter: null, eraser: null },
  { name: 'exercises', scope: 'M', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'custom', athleteColumn: null, exporter: null, eraser: null },
  { name: 'exercise_equipment', scope: 'M', health: false, tenantCol: 'tenant_id', pk: ['exercise_id', 'equipment_code'], mode: 'custom', athleteColumn: null, exporter: null, eraser: null },
  { name: 'exercise_substitutes', scope: 'M', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'custom', athleteColumn: null, exporter: null, eraser: null },
  { name: 'equipment_types', scope: 'G', health: false, tenantCol: null, pk: ['code'], mode: 'read', athleteColumn: null, exporter: null, eraser: null },
  { name: 'movement_patterns', scope: 'G', health: false, tenantCol: null, pk: ['code'], mode: 'read', athleteColumn: null, exporter: null, eraser: null },
  { name: 'consents', scope: 'T', health: true, tenantCol: 'tenant_id', pk: ['id'], mode: 'append', athleteColumn: 'athlete_id', exporter: null, eraser: null },
  { name: 'feature_flags', scope: 'G', health: false, tenantCol: null, pk: ['key'], mode: 'read', athleteColumn: null, exporter: null, eraser: null },
  { name: 'athlete_profiles', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: 'athlete_id', exporter: null, eraser: null },
  { name: 'athlete_equipment', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['athlete_id', 'equipment_code'], mode: 'crud', athleteColumn: 'athlete_id', exporter: null, eraser: null },
  { name: 'athlete_marks', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: 'athlete_id', exporter: null, eraser: null },
  { name: 'injuries', scope: 'T', health: true, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: 'athlete_id', exporter: null, eraser: null },
  { name: 'ai_requests', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: 'athlete_id', exporter: null, eraser: null },
  { name: 'ai_budget_periods', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['tenant_id', 'period'], mode: 'crud', athleteColumn: null, exporter: null, eraser: null },
  { name: 'weeks', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: 'athlete_id', exporter: null, eraser: null },
  { name: 'week_versions', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: null, exporter: null, eraser: null },
  { name: 'week_days', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: null, exporter: null, eraser: null },
  { name: 'week_blocks', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: null, exporter: null, eraser: null },
  { name: 'week_items', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: null, exporter: null, eraser: null },
  // HIST-ET-017
  { name: 'pdf_artifacts', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: null, exporter: null, eraser: null },
  // HIST-ET-018: treino do aluno. O alerta de dor é dado de saúde (L-4); o exportador e o apagador são da HIST-ET-027.
  { name: 'workout_sessions', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: 'athlete_id', exporter: null, eraser: null },
  { name: 'workout_sets', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: 'athlete_id', exporter: null, eraser: null },
  { name: 'pain_alerts', scope: 'T', health: true, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: 'athlete_id', exporter: null, eraser: null },
  // HIST-ET-021: turmas e WOD.
  { name: 'cohorts', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: null, exporter: null, eraser: null },
  { name: 'cohort_members', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['cohort_id', 'athlete_id'], mode: 'crud', athleteColumn: 'athlete_id', exporter: null, eraser: null },
  { name: 'wods', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: null, exporter: null, eraser: null },
  { name: 'wod_blocks', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: null, exporter: null, eraser: null },
  { name: 'wod_movements', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: null, exporter: null, eraser: null },
  { name: 'wod_results', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: 'athlete_id', exporter: null, eraser: null },
  // HIST-ET-023: foto cifrada e refeição (dado de saúde, L-3). O exportador e o apagador são da HIST-ET-027.
  { name: 'photos', scope: 'T', health: true, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: 'athlete_id', exporter: null, eraser: null },
  { name: 'meals', scope: 'T', health: true, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: 'athlete_id', exporter: null, eraser: null },
  // HIST-ET-024: sem athlete_id; a HIST-ET-027 alcança a tabela pela refeição (`meals`).
  { name: 'meal_analyses', scope: 'T', health: true, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: null, exporter: null, eraser: null },
  // HIST-ET-025: medida corporal (dado de saúde, L-3). Apagar remove a linha. O exportador e o apagador são da HIST-ET-027.
  { name: 'body_measurements', scope: 'T', health: true, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: 'athlete_id', exporter: null, eraser: null },
  // HIST-ET-027: pedidos de exportação e de apagamento da conta. O destino de cada tabela (exportar e apagar, ficar ou não ser dado de pessoa)
  // está nos participantes de `src/platform/privacy` e em NOT_PERSONAL; test/privacy/participants.spec.ts confere que toda linha daqui tem um.
  { name: 'export_requests', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: 'user_id', exporter: null, eraser: null },
  { name: 'deletion_requests', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: 'user_id', exporter: null, eraser: null },
  // Retenção (migração 030): registro de acesso (Marco Civil, art. 15). Fica depois do apagamento da conta e sai com 6 meses (trabalho ops.retention).
  { name: 'access_ip_log', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'append', athleteColumn: null, exporter: null, eraser: null },
];
