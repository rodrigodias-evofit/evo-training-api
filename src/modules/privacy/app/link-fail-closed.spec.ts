// Cobertura (auditoria final, onda 3): sem segredo do link ou sem equipe, o link de exportação falha fechado;
// e o módulo de privacidade não sobe sem PHOTO_MASTER_KEY ou PHOTO_LINK_SECRET.
import { describe, expect, it } from 'vitest';
import type { Clock } from '../../../platform/clock/index.js';
import type { Env } from '../../../platform/config/index.js';
import type { KeyRing } from '../../../platform/crypto/index.js';
import type { Db } from '../../../platform/db/index.js';
import type { BossService } from '../../../platform/queue/index.js';
import type { ObjectStore } from '../../../platform/storage/index.js';
import { als, type Actor } from '../../../platform/tenancy/index.js';
import type { AuditService } from '../../audit/index.js';
import type { ExportRepository } from '../infra/export.repository.js';
import { PrivacyModule } from '../privacy.module.js';
import { ExportService, PRIVACY_KEYRING } from './export.service.js';
import type { PasswordThrottle } from './password-throttle.js';

const NOW = new Date('2027-01-04T10:00:00Z');
const clock = { now: () => NOW } as Clock;
const KEY = Buffer.alloc(32, 7).toString('base64'); // valor de teste montado em tempo de execução
const SECRET = 'x'.repeat(40);
const actor: Actor = { userId: 'u1', sessionId: 's', roles: { admin: false, coach: false, athlete: true } };

function exportService(env: Partial<Env>) {
  const db = { transaction: <T>(fn: () => Promise<T>) => fn() } as unknown as Db;
  const repo = { findOwn: async () => ({ status: 'ready', expires_at: new Date(NOW.getTime() + 3600_000) }) } as unknown as ExportRepository;
  const throttle = { check: async () => undefined } as unknown as PasswordThrottle;
  return new ExportService(db, repo, {} as AuditService, {} as BossService, clock, throttle, env as Env, {} as ObjectStore, {} as KeyRing);
}
const inTenant = <T>(fn: () => Promise<T>) => als.run({ requestId: 'r1', tenantId: 't1', inTx: false }, fn);

describe('link da exportação (rota 99) falha fechado', () => {
  it('sem PHOTO_LINK_SECRET: PRIVACY_LINK_UNAVAILABLE', async () => {
    await expect(inTenant(() => exportService({}).link(actor, 'e1', 'senha'))).rejects.toThrow('PRIVACY_LINK_UNAVAILABLE');
  });
  it('sem equipe no contexto: PRIVACY_LINK_UNAVAILABLE', async () => {
    await expect(exportService({ PHOTO_LINK_SECRET: SECRET }).link(actor, 'e1', 'senha')).rejects.toThrow('PRIVACY_LINK_UNAVAILABLE');
  });
  it('com segredo e equipe: o link sai com 300 s', async () => {
    const r = await inTenant(() => exportService({ PHOTO_LINK_SECRET: SECRET }).link(actor, 'e1', 'senha'));
    expect(r.expiresAt).toBe('2027-01-04T10:05:00.000Z');
  });
});

/** A fábrica do anel de chaves declarada no próprio @Module: é ela que derruba a partida. */
function keyringFactory(mod: object, token: symbol): (env: Partial<Env>) => unknown {
  const providers = Reflect.getMetadata('providers', mod) as Array<{ provide?: unknown; useFactory?: (env: Partial<Env>) => unknown }>;
  const p = providers.find((x) => x.provide === token);
  if (!p?.useFactory) throw new Error('fábrica do anel não encontrada');
  return p.useFactory;
}

describe('partida do PrivacyModule', () => {
  const factory = keyringFactory(PrivacyModule, PRIVACY_KEYRING);
  it('sem PHOTO_MASTER_KEY: recusa', () => {
    expect(() => factory({ PHOTO_LINK_SECRET: SECRET })).toThrow(/PHOTO_MASTER_KEY/);
  });
  it('sem PHOTO_LINK_SECRET: recusa', () => {
    expect(() => factory({ PHOTO_MASTER_KEY: KEY })).toThrow(/PHOTO_LINK_SECRET/);
  });
  it('com as duas: monta o anel', () => {
    expect(factory({ PHOTO_MASTER_KEY: KEY, PHOTO_LINK_SECRET: SECRET })).toHaveProperty('keys');
  });
});
