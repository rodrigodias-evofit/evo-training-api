import type { Intent, IntentReason } from '../../../method/index.js';

/** Texto do motivo de uma intenção recusada. O de lesão só chega a quem já pode saber da lesão (sem autorização health, o servidor não a conhece). */
export const DISABLED_TEXT: Record<Exclude<IntentReason, 'ok'> | 'NO_ONE_RM_FOR_PEAK', string> = {
  ONLY_DELOAD_AFTER_PEAK: 'Depois do pico, só deload.',
  PEAK_AFTER_PEAK: 'Pico não pode seguir pico.',
  INJURY_ONLY_READAPT: 'Neste momento só é possível a readaptação.',
  NOT_ALLOWED_FROM_PHASE: 'Esta intenção não é possível depois da fase anterior.',
  NO_ONE_RM_FOR_PEAK: 'O pico exige marca de 1RM.',
};

/** Frase fixa de cada recomendação. */
export const RECOMMENDED_TEXT: Record<Intent, string> = {
  progredir: 'Progredir: as semanas anteriores permitem subir a carga.',
  segurar: 'Segurar: repetir a carga da semana anterior.',
  renovar: 'Renovar: trocar exercícios mantendo a carga.',
  progredir_carga_volume: 'Progredir carga e volume: subir os dois com cuidado.',
  pico: 'Pico: o aluno fez semanas seguidas de progressão e está pronto para o pico.',
  deload: 'Deload: depois do pico, a semana precisa ser mais leve.',
  readaptacao: 'Readaptação: o aluno precisa de uma semana de retorno gradual.',
};
