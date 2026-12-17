import { Injectable } from '@nestjs/common';
import {
  FORMAT_CODES, INTENTS, LB_TO_KG_TABLE, METHOD_VERSION, RPE_PCT_TABLE, RUN_EQUIVALENTS, type Format, type Intent,
} from '../../../method/index.js';
import { Db } from '../../../platform/db/index.js';
import { ExerciseRepository } from '../infra/exercise.repository.js';

const FORMAT_LABELS: Record<Format, string> = {
  amrap: 'AMRAP', emom: 'EMOM', for_time: 'For Time', ladder_21_15_9: '21-15-9', chipper: 'Chipper', n_rounds: 'N rounds',
  death_by: 'EMOM ascendente', intervals: 'Intervalos', tabata: 'Tabata', engine: 'Recuperação (Z2)',
};
const FORMAT_PARAMS: Partial<Record<Format, { name: string; min: number; max: number }[]>> = {
  amrap: [{ name: 'minutes', min: 1, max: 90 }],
  emom: [{ name: 'minutes', min: 1, max: 90 }],
  engine: [{ name: 'minutes', min: 1, max: 90 }],
  n_rounds: [{ name: 'rounds', min: 2, max: 20 }],
  death_by: [{ name: 'step', min: 1, max: 10 }],
  intervals: [{ name: 'everyMin', min: 1, max: 15 }, { name: 'times', min: 2, max: 20 }],
};
const INTENT_LABELS: Record<Intent, string> = {
  progredir: 'Progredir', segurar: 'Segurar', renovar: 'Renovar', progredir_carga_volume: 'Progredir carga e volume', pico: 'Pico',
  deload: 'Deload (descarga)', readaptacao: 'Readaptação',
};

/** Rota 40. Igual para todos os papéis: nada aqui depende de quem pergunta. */
@Injectable()
export class CatalogMetaService {
  constructor(
    private readonly db: Db,
    private readonly repo: ExerciseRepository,
  ) {}

  get() {
    return this.db.transaction(async () => {
      const [equipment, patterns] = await Promise.all([this.repo.listEquipment(), this.repo.listPatterns()]);
      return {
        methodVersion: METHOD_VERSION,
        equipment: equipment.map((e) => ({ code: e.code, namePt: e.name_pt })),
        patterns: patterns.map((p) => ({ code: p.code, namePt: p.name_pt })),
        formats: FORMAT_CODES.map((code) => ({ code, labelPt: FORMAT_LABELS[code], params: FORMAT_PARAMS[code] ?? [] })),
        conversions: {
          lbToKg: Object.entries(LB_TO_KG_TABLE).map(([lb, kg]) => ({ lb: Number(lb), kg })).sort((a, b) => a.lb - b.lb),
          // Sem valor equivalente no método, o campo vem nulo (remo em 800 m e 1000 m; double under em 1000 m).
          runEquivalents: Object.entries(RUN_EQUIVALENTS)
            .map(([runM, v]) => ({ runM: Number(runM), bikeCal: v.bikeCal, rowM: v.rowM, doubleUnders: v.doubleUnders }))
            .sort((a, b) => a.runM - b.runM),
          rpePct: RPE_PCT_TABLE.map((r) => ({ pct: r.pct, rpe: [r.rpe[0], r.rpe[1]] as [number, number] })),
          duToSu: 2 as const,
        },
        intents: INTENTS.map((code) => ({ code, labelPt: INTENT_LABELS[code] })),
      };
    });
  }
}
