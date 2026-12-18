/** Tabelas que não guardam dado de pessoa (HIST-ET-027, L-42). Motivo obrigatório (texto não vazio). */
export const NOT_PERSONAL: Readonly<Record<string, string>> = {
  teams: 'cadastro da equipe, sem dado de aluno',
  consent_texts: 'texto jurídico versionado, global',
  login_throttle: 'global; guarda só HMAC do e-mail e contagem; limpa pelo comando throttle:purge da HIST-ET-004 em 24 h',
  feature_flags: 'chave de recurso por equipe, sem dado de pessoa',
  equipment_types: 'catálogo',
  movement_patterns: 'catálogo',
  exercises: 'catálogo',
  exercise_equipment: 'catálogo',
  exercise_substitutes: 'catálogo',
  ai_budget_periods: 'custo agregado por equipe e mês, sem id de pessoa',
  cohorts: 'turma da equipe, sem dado de aluno (os membros ficam em cohort_members)',
  wods: 'treino do dia da equipe, não é de um aluno',
  wod_blocks: 'parte do WOD da equipe',
  wod_movements: 'parte do WOD da equipe',
};
