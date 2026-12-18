// Cobertura (auditoria final, onda 3): forSystem sem a equipe no contexto lança GATE_REQUIRES_TENANT antes de qualquer leitura.
import { describe, expect, it } from 'vitest';
import type { AuditService } from '../../audit/index.js';
import type { Db } from '../../../platform/db/index.js';
import { als } from '../../../platform/tenancy/index.js';
import type { AthleteLinkRepository } from '../infra/athlete-link.repository.js';
import { AccessGate } from './access-gate.js';
import type { ConsentService } from './consent.service.js';

const ATHLETE = '0190a1b2-c3d4-7e5f-8a9b-000000000001';
const reads: string[] = [];
const db = { hasTransaction: () => true } as unknown as Db;
const repo = { athleteExists: async () => (reads.push('athleteExists'), true) } as unknown as AthleteLinkRepository;
const consents = { missing: async () => (reads.push('missing'), []) } as unknown as ConsentService;
const audit = { record: async () => void reads.push('audit') } as unknown as AuditService;
const gate = new AccessGate(db, repo, consents, audit);

describe('AccessGate.forSystem sem equipe', () => {
  it('fora de qualquer contexto: GATE_REQUIRES_TENANT', async () => {
    await expect(gate.forSystem(ATHLETE, ['health'], 'generation.context')).rejects.toThrow('GATE_REQUIRES_TENANT');
  });
  it('contexto sem tenantId: GATE_REQUIRES_TENANT, sem ler banco nem gravar auditoria', async () => {
    await expect(als.run({ requestId: 'r1', inTx: true }, () => gate.forSystem(ATHLETE, ['health'], 'generation.context'))).rejects.toThrow('GATE_REQUIRES_TENANT');
    expect(reads).toEqual([]);
  });
  it('com a equipe: segue e devolve a concessão de sistema', async () => {
    const g = await als.run({ requestId: 'r2', tenantId: '0190a1b2-c3d4-7e5f-8a9b-0000000000aa', inTx: true }, () => gate.forSystem(ATHLETE, ['health'], 'generation.context'));
    expect(g).toMatchObject({ kind: 'system', athleteId: ATHLETE, consents: ['health'] });
  });
});
