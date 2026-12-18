// Cobertura (auditoria final, onda 3): purgeNow recusa transação aberta (PHOTO_PURGE_OUTSIDE_TX) e o link recusa contexto sem equipe (PHOTO_REQUIRES_TENANT).
import { describe, expect, it } from 'vitest';
import type { KeyRing } from '../../../platform/crypto/index.js';
import type { Db } from '../../../platform/db/index.js';
import type { ExportContextPort } from '../../../platform/ports/index.js';
import type { BossService } from '../../../platform/queue/index.js';
import type { ObjectStore } from '../../../platform/storage/index.js';
import { als, type Actor } from '../../../platform/tenancy/index.js';
import type { PhotoDeletingHooks } from '../domain/photo-deleting-hook.js';
import type { PhotoPolicyRegistry } from '../domain/photo-policy.js';
import type { PhotoRepository } from '../infra/photo.repository.js';
import type { PhotoLinkService } from './photo-link.service.js';
import { PhotoService } from './photo.service.js';

const PHOTO = '0190a1b2-c3d4-7e5f-8a9b-000000000010';
const actor: Actor = { userId: '0190a1b2-c3d4-7e5f-8a9b-000000000001', sessionId: 's', roles: { admin: false, coach: false, athlete: true } };

function build(inTx: boolean) {
  const calls: string[] = [];
  const db = { hasTransaction: () => inTx, transaction: <T>(fn: () => Promise<T>) => (calls.push('tx'), fn()) } as unknown as Db;
  const repo = {
    findActive: async () => ({ id: PHOTO, athleteId: actor.userId, purpose: 'meal' }),
    deletingKey: async () => (calls.push('deletingKey'), null),
  } as unknown as PhotoRepository;
  const policies = { for: () => ({ assertCanView: async () => undefined }) } as unknown as PhotoPolicyRegistry;
  const links = { issue: () => (calls.push('issue'), { url: '/x', expiresAt: 'y' }) } as unknown as PhotoLinkService;
  const objects = { delete: async () => void calls.push('delete') } as unknown as ObjectStore;
  const svc = new PhotoService(db, repo, policies, {} as PhotoDeletingHooks, links, {} as BossService, objects, {} as KeyRing, {} as ExportContextPort);
  return { svc, calls };
}

describe('PhotoService: guardas de contexto', () => {
  it('purgeNow com transação aberta: PHOTO_PURGE_OUTSIDE_TX e nada é apagado', async () => {
    const { svc, calls } = build(true);
    await expect(svc.purgeNow(PHOTO)).rejects.toThrow('PHOTO_PURGE_OUTSIDE_TX');
    expect(calls).toEqual([]);
  });
  it('issueLink sem equipe no contexto: PHOTO_REQUIRES_TENANT e nenhum link sai', async () => {
    const { svc, calls } = build(false);
    await expect(svc.issueLink(actor, PHOTO)).rejects.toThrow('PHOTO_REQUIRES_TENANT');
    await expect(als.run({ requestId: 'r1', inTx: false }, () => svc.issueLink(actor, PHOTO))).rejects.toThrow('PHOTO_REQUIRES_TENANT');
    expect(calls).not.toContain('issue');
  });
  it('issueLink com a equipe: o link sai', async () => {
    const { svc, calls } = build(false);
    await expect(als.run({ requestId: 'r2', tenantId: 't1', inTx: false }, () => svc.issueLink(actor, PHOTO))).resolves.toEqual({ url: '/x', expiresAt: 'y' });
    expect(calls).toContain('issue');
  });
});
