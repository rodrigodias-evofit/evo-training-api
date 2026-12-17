import type { RuleInfo } from './types.js';

export const RULES: readonly RuleInfo[] = [
  { id: 'R01', code: 'PEAK_AFTER_PEAK', severity: 'error', titlePt: 'Pico não pode seguir pico' },
  { id: 'R02', code: 'ONLY_DELOAD_AFTER_PEAK', severity: 'error', titlePt: 'Depois do pico, só deload' },
  { id: 'R03', code: 'INJURY_CONFLICT', severity: 'error', titlePt: 'Exercício que carrega a região da lesão' },
  { id: 'R04', code: 'REHAB_NO_PERCENT_OR_MAX', severity: 'error', titlePt: 'Readaptação: sem percentual, sem máximo, sem impacto' },
  { id: 'R05', code: 'EQUIPMENT_MISSING', severity: 'error', titlePt: 'Equipamento que o aluno não tem' },
  { id: 'R06', code: 'MOVEMENT_REPEAT', severity: 'error', titlePt: 'Exercício repetido demais na semana' },
  { id: 'R07', code: 'PAGE_OVER_LIMIT', severity: 'error', titlePt: 'Página com linhas demais' },
  { id: 'R08', code: 'NO_ONE_RM_FOR_PERCENT', severity: 'error', titlePt: 'Percentual sem marca de 1RM' },
  { id: 'R09', code: 'VIDEO_QUERY_INVALID', severity: 'error', titlePt: 'Consulta de vídeo inválida' },
  { id: 'R10', code: 'EXERCISE_NOT_ALLOWED', severity: 'error', titlePt: 'Exercício fora do catálogo visível' },
  { id: 'R11', code: 'TRIO_NOT_DIVISIBLE', severity: 'error', titlePt: 'Repetições do trio não divisíveis por 3' },
  { id: 'R12', code: 'CHANGE_PENDING', severity: 'error', titlePt: 'Mudança ainda não decidida' },
  { id: 'W01', code: 'LOAD_OUT_OF_RANGE', severity: 'warning', titlePt: 'Carga fora da faixa da intenção' },
  { id: 'W02', code: 'PAGE_FULL', severity: 'warning', titlePt: 'Página com 13 linhas' },
  { id: 'W03', code: 'DELOAD_VOLUME_OFF', severity: 'warning', titlePt: 'Volume do deload fora da faixa' },
  { id: 'W04', code: 'PEAK_VOLUME_UP', severity: 'warning', titlePt: 'Volume do pico maior que o da semana anterior' },
  { id: 'W05', code: 'NO_ONE_RM_MARK', severity: 'warning', titlePt: 'Sem marca de 1RM nos movimentos de força' },
];
