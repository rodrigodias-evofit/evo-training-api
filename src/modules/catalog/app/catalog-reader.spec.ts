// Achado de qualidade (onda 3): região do exercício fora da lista falha com DB_VALUE_UNKNOWN; antes sumia calada.
import { describe, expect, it } from 'vitest';
import type { ExerciseSqlRow } from '../infra/exercise.repository.js';
import { toRow } from './catalog-reader.js';

const row = (stress_regions: string[]): ExerciseSqlRow => ({
  id: 'e1', tenant_id: null, slug: 'agachamento', name_pt: 'Agachamento', name_key: 'agachamento', pattern_code: 'squat', kind: 'strength',
  is_technique: false, high_impact: false, stress_regions, video_query: 'agachamento execucao', archived: false, equipment: [],
});

describe('toRow: stress_regions do banco', () => {
  it('regiões conhecidas saem na ordem do catálogo', () => {
    expect(toRow(row(['knee', 'hip', 'lower_back']), {}).stressRegions).toEqual(['lower_back', 'hip', 'knee']);
  });
  it('região desconhecida: DB_VALUE_UNKNOWN', () => {
    expect(() => toRow(row(['knee', 'cauda']), {})).toThrow('DB_VALUE_UNKNOWN: valor desconhecido em exercises.stress_regions');
  });
});
