import { describe, expect, it } from 'vitest';
import { AUTH, describeRoutes, opOf, type ExpectedRoute } from '../../../../test/support/route-contract.js';
import { fromContract, fromZod, openapi, type ContractCase, type Json } from '../../../testing/contract-compare.js';
import { ACTION_BY_REJECTION, SYNC_ACTIONS, actionOf } from '../../../platform/sync/sync-result.js';
import { SYNC_REJECTION_CODES, type SyncOpResult } from '../../../platform/sync/sync-entity-handler.js';
import { SYNC_LIMITS } from '../../../platform/sync/sync-rate-limiter.js';
import {
  BATCH_TOO_LARGE_REASONS, batchTooLargeDetails, batchTooLargeDetailsSchema, painAlertOpDataSchema, sessionOpDataSchema, setOpDataSchema, syncAppliedSchema,
  syncBatchBodySchema, syncBatchResponseSchema, syncDuplicateSchema, syncItemResultSchema, syncOpSchema, syncRejectedSchema, syncStaleSchema,
} from './sync.dto.js';

// Rota 64 (HIST-ET-018). O contrato sai antes do controlador (pendingS4 em test/authz/matrix.ts).
const expected: ExpectedRoute[] = [
  {
    n: 64, key: 'post /v1/sync/batch', roles: ['athlete'], success: 200, details: [413], idempotency: 'none',
    errors: { 400: ['VALIDATION_FAILED'], 401: AUTH, 403: ['FORBIDDEN'], 413: ['BATCH_TOO_LARGE'], 422: ['VALIDATION_FAILED'], 429: ['RATE_LIMITED'] },
  },
];
describeRoutes(expected);

const schemas = openapi.components.schemas as Record<string, Json>;
const cases: ContractCase[] = [
  ['SyncOp', syncOpSchema, 'input'],
  ['SyncBatchRequest', syncBatchBodySchema, 'input'],
  ['SyncSessionData', sessionOpDataSchema, 'input'],
  ['SyncSetData', setOpDataSchema, 'input'],
  ['SyncPainAlertData', painAlertOpDataSchema, 'input'],
  ['SyncApplied', syncAppliedSchema, 'output'],
  ['SyncDuplicate', syncDuplicateSchema, 'output'],
  ['SyncStale', syncStaleSchema, 'output'],
  ['SyncRejected', syncRejectedSchema, 'output'],
  ['SyncBatchResponse', syncBatchResponseSchema, 'output'],
];

describe('contrato OpenAPI da sincronização diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(fromContract(name)).toEqual(fromZod(schema, io));
  });
  it('o item da resposta é uma união por result, com as quatro formas', () => {
    const u = schemas.SyncItemResult as { oneOf: Array<{ $ref: string }>; discriminator: { propertyName: string; mapping: Record<string, string> } };
    expect(u.oneOf.map((o) => o.$ref.split('/').pop())).toEqual(['SyncApplied', 'SyncDuplicate', 'SyncStale', 'SyncRejected']);
    expect(u.discriminator.propertyName).toBe('result');
    expect(Object.keys(u.discriminator.mapping)).toEqual(['applied', 'duplicate', 'stale', 'rejected']);
    expect(syncItemResultSchema.options.length).toBe(4);
  });
  it('os dados de cada entidade estão no contrato (x-entity-data)', () => {
    // wod_result (HIST-ET-022) e meal (HIST-ET-023) entraram no contrato do sprint 5, e measurement (HIST-ET-025) no do sprint 6; os esquemas são conferidos nos módulos wods, nutrition e body.
    expect(Object.keys((schemas.SyncBatchRequest as Json)['x-entity-data'] as Json)).toEqual(['session', 'set', 'pain_alert', 'wod_result', 'meal', 'measurement']);
  });
  it('413 traz qual limite estourou e o valor dele', () => {
    const item = (((opOf('post /v1/sync/batch').responses as Json)['413'] as Json)['x-details-item']) as Json;
    expect(item.required).toEqual(['reason', 'max']);
    expect(((item.properties as Json).reason as Json).enum).toEqual([...BATCH_TOO_LARGE_REASONS]);
    expect(batchTooLargeDetailsSchema.safeParse(batchTooLargeDetails('ops')).success).toBe(true);
    expect(batchTooLargeDetails('ops')).toEqual({ reason: 'ops', max: 100 });
    expect(batchTooLargeDetails('bytes')).toEqual({ reason: 'bytes', max: 524288 });
  });
  it('os limites do contrato são os do código', () => {
    const req = schemas.SyncBatchRequest as Json;
    const ops = (req.properties as Json).ops as Json;
    expect([ops.minItems, ops.maxItems]).toEqual([1, SYNC_LIMITS.maxOps]);
    const d = String((opOf('post /v1/sync/batch').responses as Json)['413'] && ((opOf('post /v1/sync/batch').responses as Json)['413'] as Json).description);
    expect(d).toContain(String(SYNC_LIMITS.maxBodyBytes));
    expect(String((((opOf('post /v1/sync/batch').responses as Json)['429']) as Json).description)).toContain(`${SYNC_LIMITS.maxBatches} lotes por minuto`);
    expect(SYNC_LIMITS.maxBodyBytes).toBe(512 * 1024);
  });
});

describe('o aparelho nunca precisa adivinhar: cada recusa tem uma ação fixa', () => {
  it('os códigos de recusa do contrato são os do código, na mesma ordem', () => {
    expect((((schemas.SyncRejected!.properties as Json).code) as Json).enum).toEqual([...SYNC_REJECTION_CODES]);
  });
  it('a tabela de ações cobre todos os códigos e só usa ações do contrato', () => {
    expect(Object.keys(ACTION_BY_REJECTION).sort()).toEqual([...SYNC_REJECTION_CODES].sort());
    expect(Object.values(ACTION_BY_REJECTION).every((a) => (SYNC_ACTIONS as readonly string[]).includes(a))).toBe(true);
    expect(((schemas.SyncRejected!.properties as Json).action as Json).enum).toEqual(SYNC_ACTIONS.filter((a) => a !== 'remove'));
  });
  it('o que foi aplicado, já existia ou ficou velho sai da fila; o resto tem uma ação', () => {
    const rs: SyncOpResult[] = [{ result: 'applied', serverRev: 1 }, { result: 'duplicate', serverRev: 1 }, { result: 'stale', serverRev: 2 }];
    expect(rs.map(actionOf)).toEqual(['remove', 'remove', 'remove']);
    const rej = (code: (typeof SYNC_REJECTION_CODES)[number]) => actionOf({ result: 'rejected', code });
    expect(rej('PARENT_MISSING')).toBe('retry');
    expect(rej('ENTITY_UNSUPPORTED')).toBe('retry_after_update');
    expect(rej('CONSENT_REQUIRED')).toBe('retry_after_consent');
    expect(rej('ID_CONFLICT')).toBe('retry_with_new_id');
    for (const c of ['VALIDATION', 'PERMISSION', 'DUPLICATE_RESULT'] as const) expect(rej(c), c).toBe('give_up');
  });
  it('a resposta recusa combinação errada de result e action', () => {
    const base = { seq: 1, entity: 'set', id: 'a3d8f0c4-7a52-4b6e-9d63-1c2e0b5f8a71' };
    const ok = (v: unknown) => syncItemResultSchema.safeParse(v).success;
    expect(ok({ ...base, result: 'applied', action: 'remove', serverRev: 1 })).toBe(true);
    expect(ok({ ...base, result: 'applied', action: 'retry', serverRev: 1 })).toBe(false);
    expect(ok({ ...base, result: 'rejected', action: 'give_up', code: 'VALIDATION' })).toBe(true);
    expect(ok({ ...base, result: 'rejected', action: 'remove', code: 'VALIDATION' })).toBe(false);
    expect(ok({ ...base, result: 'applied', action: 'remove', serverRev: 1, clamped: true, supersededVersion: true })).toBe(true);
    expect(ok({ ...base, result: 'stale', action: 'remove', serverRev: 3, supersededVersion: true })).toBe(false);
  });
});

describe('o que o Zod aceita e recusa no corpo', () => {
  const id = 'a3d8f0c4-7a52-4b6e-9d63-1c2e0b5f8a71';
  const op = { seq: 0, entity: 'set', id, rev: 1, deleted: false, data: {} };
  it('operação válida; campo a mais (athleteId), seq negativo, id fora do formato e rev zero são recusados', () => {
    expect(syncBatchBodySchema.safeParse({ deviceId: id, ops: [op] }).success).toBe(true);
    expect(syncBatchBodySchema.safeParse({ ops: [{ ...op, athleteId: id }] }).success).toBe(false);
    expect(syncBatchBodySchema.safeParse({ ops: [{ ...op, seq: -1 }] }).success).toBe(false);
    expect(syncBatchBodySchema.safeParse({ ops: [{ ...op, id: 'x' }] }).success).toBe(false);
    expect(syncBatchBodySchema.safeParse({ ops: [{ ...op, rev: 0 }] }).success).toBe(false);
    expect(syncBatchBodySchema.safeParse({ ops: [{ seq: 0, entity: 'set', id, rev: 1, deleted: false }] }).success, 'data é obrigatório').toBe(false);
    expect(syncBatchBodySchema.safeParse({ tenantId: id, ops: [op] }).success).toBe(false);
  });
  it('o tamanho do lote não é conferido pelo Zod: 101 operações passam por aqui e param antes, em 413', () => {
    expect(syncBatchBodySchema.safeParse({ ops: Array.from({ length: 101 }, (_, i) => ({ ...op, seq: i })) }).success).toBe(true);
  });
  it('sessão: passo de 0,5 no esforço, nota de até 500 caracteres, dia de 1 a 7, sem campo a mais', () => {
    const s = { weekVersionId: id, dayIndex: 1, deviceId: id, startedAt: '2027-03-01T10:00:00.000Z', finishedAt: null, effortRpe: 7.5, note: null };
    const ok = (v: unknown) => sessionOpDataSchema.safeParse(v).success;
    expect(ok(s)).toBe(true);
    expect(ok({ ...s, effortRpe: 7.3 })).toBe(false);
    expect(ok({ ...s, effortRpe: 10.5 })).toBe(false);
    expect(ok({ ...s, note: 'x'.repeat(501) })).toBe(false);
    expect(ok({ ...s, dayIndex: 8 })).toBe(false);
    expect(ok({ ...s, athleteId: id })).toBe(false);
    expect(ok({ ...s, startedAt: '2027-03-01T10:00:00-03:00' }), 'a hora vai em UTC, com Z').toBe(false);
  });
  it('série: carga até 999 (1000 não), RPE de meio em meio ponto, setNo de 1 a 99', () => {
    const s = { sessionId: id, weekItemId: null, exerciseId: id, setNo: 1, loadKg: 999.9, reps: 10, rpe: 7.5, done: true, performedAt: '2027-03-01T10:05:00.000Z' };
    const ok = (v: unknown) => setOpDataSchema.safeParse(v).success;
    expect(ok({ ...s, loadKg: 999 })).toBe(true);
    expect(ok({ ...s, loadKg: 1000 })).toBe(false);
    expect(ok({ ...s, rpe: 10.3 })).toBe(false);
    expect(ok({ ...s, setNo: 0 })).toBe(false);
    expect(ok({ ...s, reps: 3.5 })).toBe(false);
  });
  it('alerta de dor: nota de até 300 caracteres e nenhum campo a mais', () => {
    const p = { sessionId: id, exerciseId: id, note: 'x'.repeat(300) };
    expect(painAlertOpDataSchema.safeParse(p).success).toBe(true);
    expect(painAlertOpDataSchema.safeParse({ ...p, note: 'x'.repeat(301) }).success).toBe(false);
    expect(painAlertOpDataSchema.safeParse({ ...p, region: 'knee' }).success).toBe(false);
  });
});

describe('as horas: do aparelho e do servidor', () => {
  const d = String((opOf('post /v1/sync/batch')).description);
  it('a descrição diz quais horas vêm do aparelho, a regra das 24 horas e o que ordena', () => {
    expect(d).toContain('startedAt, finishedAt e performedAt vêm do aparelho');
    expect(d).toContain('mais de 24 horas à frente');
    expect(d).toContain('23 horas à frente fica como veio');
    expect(d).toContain('receivedAt');
  });
  it('a descrição diz o que acontece sem a autorização de saúde e que o resto do lote é aplicado', () => {
    expect(d).toContain('não grava o alerta nem a nota em lugar nenhum');
    expect(d).toContain('code CONSENT_REQUIRED');
    expect(d).toContain('o resto do lote é aplicado');
  });
  it('a descrição diz que a sessão numa versão substituída vale e é marcada', () => {
    expect(d).toContain('supersededVersion true');
  });
  it('nenhuma resposta da rota cita lesão ou região do corpo', () => {
    const text = JSON.stringify([opOf('post /v1/sync/batch').responses, ...Object.keys(schemas).filter((n) => n.startsWith('Sync')).map((n) => schemas[n]!)]);
    expect(text).not.toMatch(/les[aã]o|lesion|injur|region/i);
  });
  it('a rota 64 não leva x-health: a autorização é conferida por operação (@NoHealth)', () => {
    expect(opOf('post /v1/sync/batch')['x-health']).toBeUndefined();
  });
});
