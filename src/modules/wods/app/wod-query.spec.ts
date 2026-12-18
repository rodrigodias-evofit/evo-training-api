// Achado de qualidade (onda 3): formato, modalidade e divisão do WOD lidos do banco passam pela lista fechada.
import { describe, expect, it } from 'vitest';
import type { Db } from '../../../platform/db/index.js';
import type { CatalogReader } from '../../catalog/index.js';
import type { WodRepository, WodRow } from '../infra/wod.repository.js';
import { WodQueryServiceImpl } from './wod-query.service.js';

const repo = { blocksOf: async () => [], movementsOf: async () => [] } as unknown as WodRepository;
const catalog = { byIds: async () => [] } as unknown as CatalogReader;
const svc = new WodQueryServiceImpl({} as Db, repo, catalog);
const row = (over: Partial<WodRow>): WodRow => ({
  id: 'w1', title: 'WOD Exemplo', format: 'amrap', format_params: { minutes: 12, rounds: null, step: null, everyMin: null, times: null }, time_cap_sec: null,
  modality: 'pair', pair_split: 'alternate', state: 'published', cohort_id: null, cohort_name: null, notes: null, published_at: null, author_id: 'u1',
  created_at: new Date(0), updated_at: new Date(0), ...over,
});

describe('assemble: valores do banco', () => {
  it('valores conhecidos passam', async () => {
    expect(await svc.assemble(row({}))).toMatchObject({ format: 'amrap', modality: 'pair', pairSplit: 'alternate' });
    expect(await svc.assemble(row({ modality: 'solo', pair_split: null }))).toMatchObject({ modality: 'solo', pairSplit: null });
  });
  it('formato desconhecido: DB_VALUE_UNKNOWN', async () => {
    await expect(svc.assemble(row({ format: 'maratona' }))).rejects.toThrow('DB_VALUE_UNKNOWN: valor desconhecido em wods.format');
  });
  it('modalidade desconhecida: DB_VALUE_UNKNOWN', async () => {
    await expect(svc.assemble(row({ modality: 'quarteto' }))).rejects.toThrow('DB_VALUE_UNKNOWN: valor desconhecido em wods.modality');
  });
  it('divisão desconhecida: DB_VALUE_UNKNOWN', async () => {
    await expect(svc.assemble(row({ pair_split: 'metade' }))).rejects.toThrow('DB_VALUE_UNKNOWN: valor desconhecido em wods.pair_split');
  });
});
