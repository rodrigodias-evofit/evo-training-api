// Cobertura (auditoria final, onda 3): sem segredo, o link da foto falha fechado; o módulo de mídia não sobe sem PHOTO_MASTER_KEY ou PHOTO_LINK_SECRET.
import { describe, expect, it } from 'vitest';
import type { Clock } from '../../../platform/clock/index.js';
import type { Env } from '../../../platform/config/index.js';
import { MediaModule } from '../media.module.js';
import { PhotoLinkService } from './photo-link.service.js';
import { MEDIA_KEYRING } from './photo.service.js';

const clock = { now: () => new Date('2027-01-04T10:00:00Z') } as Clock;
const KEY = Buffer.alloc(32, 7).toString('base64'); // valor de teste montado em tempo de execução
const SECRET = 'x'.repeat(40);

describe('link da foto (rota 89) falha fechado', () => {
  it('sem PHOTO_LINK_SECRET: lança e não monta URL', () => {
    expect(() => new PhotoLinkService({} as Env, clock).issue('p1', 't1', 'u1')).toThrow('PHOTO_LINK_SECRET ausente');
    expect(() => new PhotoLinkService({ PHOTO_LINK_SECRET: '' } as Env, clock).issue('p1', 't1', 'u1')).toThrow('PHOTO_LINK_SECRET ausente');
  });
  it('com o segredo: monta a URL', () => {
    expect(new PhotoLinkService({ PHOTO_LINK_SECRET: SECRET } as Env, clock).issue('p1', 't1', 'u1').url).toMatch(/^\/v1\/photos\/p1\/content\?exp=/);
  });
});

describe('partida do MediaModule', () => {
  const providers = Reflect.getMetadata('providers', MediaModule) as Array<{ provide?: unknown; useFactory?: (env: Partial<Env>) => unknown }>;
  const factory = providers.find((x) => x.provide === MEDIA_KEYRING)?.useFactory;
  if (!factory) throw new Error('fábrica do anel não encontrada');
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
