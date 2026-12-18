// Achado de qualidade (onda 3): só a violação do índice `meal_analyses_one_open` vira 409; outra unicidade não é mascarada como conflito.
import { describe, expect, it } from 'vitest';
import type { Db } from '../../../../platform/db/index.js';
import { AppError } from '../../../../platform/errors/index.js';
import type { FlagReader } from '../../../../platform/features/index.js';
import type { BossService } from '../../../../platform/queue/index.js';
import type { Actor } from '../../../../platform/tenancy/index.js';
import type { AccessGate } from '../../../access/index.js';
import type { AiRequestService } from '../../../ai/index.js';
import type { PhotoService } from '../../../media/index.js';
import type { AnalysisRepository } from '../../infra/analysis.repository.js';
import { RequestAnalysis } from './request-analysis.js';

/** Erro no formato do Prisma para SQL cru: código do PostgreSQL nos metadados e o nome da restrição na mensagem. */
const uniqueError = (name: string) =>
  Object.assign(new Error(`Raw query failed. Code: \`23505\`. Message: \`duplicate key value violates unique constraint "${name}"\``), { meta: { code: '23505' } });
const withTxError = (err: Error) =>
  new RequestAnalysis(
    { transaction: async () => { throw err; } } as unknown as Db,
    {} as AccessGate, {} as AnalysisRepository, {} as AiRequestService, {} as PhotoService, {} as BossService, {} as FlagReader,
  );
const actor: Actor = { userId: 'u1', sessionId: 's', roles: { admin: false, coach: false, athlete: true } };

describe('RequestAnalysis: corrida na abertura da análise', () => {
  it('violação de meal_analyses_one_open: 409 CONFLICT', async () => {
    const p = withTxError(uniqueError('meal_analyses_one_open')).run(actor, 'm1');
    await expect(p).rejects.toBeInstanceOf(AppError);
    await expect(withTxError(uniqueError('meal_analyses_one_open')).run(actor, 'm1')).rejects.toMatchObject({ code: 'CONFLICT', status: 409 });
  });
  it('violação de outra restrição: o erro original sobe (não vira 409)', async () => {
    const err = uniqueError('ai_requests_pkey');
    await expect(withTxError(err).run(actor, 'm1')).rejects.toBe(err);
  });
});
