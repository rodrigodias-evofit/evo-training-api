// Achado de qualidade (onda 3): sem a equipe no contexto, o pedido de PDF falha com erro explícito, não com TypeError.
import { describe, expect, it } from 'vitest';
import type { Db } from '../../../platform/db/index.js';
import type { ObjectStore } from '../../../platform/storage/index.js';
import { als, type Actor } from '../../../platform/tenancy/index.js';
import type { PdfArtifactsRepository } from '../infra/pdf-artifacts.repository.js';
import type { PdfPayloadRegistry } from './payload-registry.js';
import type { PdfRequester } from './pdf-requester.js';
import { PdfRoutes } from './pdf-routes.js';

const created: unknown[] = [];
const db = { transaction: <T>(fn: () => Promise<T>) => fn(), client: () => ({}) } as unknown as Db;
const repo = { lockVersion: async () => undefined, latestOfVersion: async () => null } as unknown as PdfArtifactsRepository;
const registry = { get: () => ({ authorize: async () => ({ state: 'published' }) }) } as unknown as PdfPayloadRegistry;
const requester = { create: async (_c: unknown, p: unknown) => (created.push(p), 'art-1') } as unknown as PdfRequester;
const routes = new PdfRoutes(db, repo, registry, requester, {} as ObjectStore);
const actor: Actor = { userId: 'u1', sessionId: 's', roles: { admin: false, coach: true, athlete: false } };

describe('rota 59 sem equipe no contexto', () => {
  it('sem contexto: PDF_REQUIRES_TENANT e nenhum artefato criado', async () => {
    await expect(routes.request(actor, 'v1')).rejects.toThrow('PDF_REQUIRES_TENANT');
    await expect(als.run({ requestId: 'r1', inTx: false }, () => routes.request(actor, 'v1'))).rejects.toThrow('PDF_REQUIRES_TENANT');
    expect(created).toEqual([]);
  });
  it('com a equipe: cria o artefato com equipe e requestId do contexto', async () => {
    const r = await als.run({ requestId: 'r2', tenantId: 't1', inTx: false }, () => routes.request(actor, 'v1'));
    expect(r).toEqual({ artifactId: 'art-1', status: 'pending' });
    expect(created).toEqual([{ tenantId: 't1', versionId: 'v1', requestId: 'r2' }]);
  });
});
