import { describe, expect, it } from 'vitest';
import { OFFLINE_PACK_SECTION, OfflinePackRegistry, RESERVED_PACK_KEYS, SYNC_ENTITY_HANDLER, SyncRegistry } from '../../src/platform/sync/index.js';
import { FakeDb, FakeHandler } from './fakes.js';

const db = new FakeDb();

describe('SyncRegistry', () => {
  it('recusa tratador duplicado para a mesma entidade e não o substitui em silêncio', () => {
    const first = new FakeHandler('wod_result', db);
    const r = new SyncRegistry();
    r.register(first);
    expect(() => r.register(new FakeHandler('wod_result', db))).toThrow('tratador duplicado: wod_result');
    expect(r.get('wod_result')).toBe(first);
  });
  it('entidades diferentes convivem; entidade sem tratador devolve undefined', () => {
    const r = new SyncRegistry();
    r.register(new FakeHandler('session', db));
    r.register(new FakeHandler('set', db));
    expect(r.get('session')).toBeDefined();
    expect(r.get('meal')).toBeUndefined();
    expect(r.get('')).toBeUndefined();
  });
  it('o token SYNC_ENTITY_HANDLER entrega uma lista pronta e a lista também recusa duplicata', () => {
    expect(SYNC_ENTITY_HANDLER.description).toBe('SYNC_ENTITY_HANDLER');
    const r = new SyncRegistry([new FakeHandler('session', db), new FakeHandler('set', db)]);
    expect(r.get('set')).toBeDefined();
    expect(() => new SyncRegistry([new FakeHandler('set', db), new FakeHandler('set', db)])).toThrow('tratador duplicado: set');
  });
});

describe('OfflinePackRegistry', () => {
  const section = (key: string) => ({ key, build: async () => ({}) });
  it('aceita seção nova e a devolve na ordem do registro', () => {
    const r = new OfflinePackRegistry();
    r.register(section('wods'));
    r.register(section('meals'));
    expect(r.sections().map((s) => s.key)).toEqual(['wods', 'meals']);
  });
  it('recusa seção duplicada', () => {
    const r = new OfflinePackRegistry([section('wods')]);
    expect(() => r.register(section('wods'))).toThrow('seção duplicada: wods');
  });
  it.each(RESERVED_PACK_KEYS)('recusa a chave reservada %s', (key) => {
    expect(() => new OfflinePackRegistry().register(section(key))).toThrow(`chave reservada do pacote: ${key}`);
  });
  it('as chaves reservadas são as nove do módulo training', () => {
    expect([...RESERVED_PACK_KEYS].sort()).toEqual(['athlete', 'consents', 'exercises', 'generatedAt', 'profile', 'recentSessions', 'schemaVersion', 'team', 'weeks']);
  });
  it('recusa chave fora do formato (maiúscula inicial, símbolo, vazia)', () => {
    for (const key of ['Wods', 'wod-s', '', '1wods', 'a'.repeat(31)]) expect(() => new OfflinePackRegistry().register(section(key)), key).toThrow('chave de seção inválida');
  });
  it('o token OFFLINE_PACK_SECTION existe para injetar lista em teste', () => {
    expect(OFFLINE_PACK_SECTION.description).toBe('OFFLINE_PACK_SECTION');
  });
});
