import { describe, expect, it } from 'vitest';
import { AUTH, codesIn, describeRoutes, opOf, type ExpectedRoute } from '../../../../test/support/route-contract.js';
import { fromContract, fromZod, paramsFromContract, type ContractCase, type Json } from '../../../testing/contract-compare.js';
import {
  albumAthleteParamSchema, albumCompareResponseSchema, albumPageSchema, albumPhotoSchema, compareAlbumQuerySchema, compareSideSchema, deleteAlbumQuerySchema,
  deleteAlbumResponseSchema, listAlbumQuerySchema,
} from './album.dto.js';

// Rotas 93 a 96 (HIST-ET-026): contrato do sprint 6. Os controladores respondem 501 até a etapa 2.
const VF = ['VALIDATION_FAILED'];
const CONSENT = ['CONSENT_REQUIRED', 'FORBIDDEN'];
const expected: ExpectedRoute[] = [
  {
    n: 93, key: 'get /v1/athletes/{athleteId}/album', roles: ['athlete', 'coach'], success: 200, details: [403], idempotency: 'none', health: ['album', 'album_coach'],
    errors: { 400: VF, 401: AUTH, 403: CONSENT, 404: ['NOT_FOUND'] },
  },
  {
    n: 94, key: 'get /v1/athletes/me/album/compare', roles: ['athlete'], success: 200, details: [403], idempotency: 'none', health: ['album'],
    errors: { 400: VF, 401: AUTH, 403: CONSENT, 404: ['NOT_FOUND'], 422: ['COMPARE_INVALID'] },
  },
  // Apagar não exige autorização (como a rota 91): sem marca de saúde.
  { n: 95, key: 'delete /v1/athletes/me/album', roles: ['athlete'], success: 202, details: [], idempotency: 'none', errors: { 400: VF, 401: AUTH, 403: ['FORBIDDEN'], 404: ['NOT_FOUND'] } },
  { n: 96, key: 'post /v1/athletes/me/body-fat', roles: ['athlete'], success: 200, details: [], idempotency: 'none', errors: { 401: AUTH, 403: ['FEATURE_DISABLED', 'FORBIDDEN'] } },
];
describeRoutes(expected);

const cases: ContractCase[] = [
  ['AlbumPhotoDto', albumPhotoSchema, 'output'],
  ['AlbumPage', albumPageSchema, 'output'],
  ['CompareSideDto', compareSideSchema, 'output'],
  ['AlbumCompareResponse', albumCompareResponseSchema, 'output'],
  ['DeleteAlbumResponse', deleteAlbumResponseSchema, 'output'],
];

describe('contrato OpenAPI do álbum diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(fromContract(name)).toEqual(fromZod(schema, io));
  });
  it('parâmetros de caminho e de consulta', () => {
    expect(paramsFromContract('/v1/athletes/{athleteId}/album', 'get', 'path')).toEqual(fromZod(albumAthleteParamSchema, 'input'));
    expect(paramsFromContract('/v1/athletes/{athleteId}/album', 'get', 'query')).toEqual(fromZod(listAlbumQuerySchema, 'input'));
    expect(paramsFromContract('/v1/athletes/me/album/compare', 'get', 'query')).toEqual(fromZod(compareAlbumQuerySchema, 'input'));
    expect(paramsFromContract('/v1/athletes/me/album', 'delete', 'query')).toEqual(fromZod(deleteAlbumQuerySchema, 'input'));
  });
});

describe('regras do contrato do álbum', () => {
  const id = (n: number) => `0190a1b2-c3d4-7e5f-8a9b-${String(n).padStart(12, '0')}`;
  it('rota 95: até 100 ids separados por vírgula; 101 ids, vírgula sobrando ou id mal escrito são recusados', () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => id(i)).join(',');
    expect(deleteAlbumQuerySchema.safeParse({}).success).toBe(true);
    expect(deleteAlbumQuerySchema.safeParse({ ids: ids(1) }).success).toBe(true);
    expect(deleteAlbumQuerySchema.safeParse({ ids: ids(100) }).success).toBe(true);
    expect(deleteAlbumQuerySchema.safeParse({ ids: ids(101) }).success).toBe(false);
    expect(deleteAlbumQuerySchema.safeParse({ ids: `${ids(2)},` }).success).toBe(false);
    expect(deleteAlbumQuerySchema.safeParse({ ids: 'abc' }).success).toBe(false);
  });
  it('a lista do álbum nunca traz link nem chave de armazenamento', () => {
    expect(Object.keys(albumPhotoSchema.shape).sort()).toEqual(['angle', 'createdAt', 'height', 'photoId', 'takenOn', 'width']);
  });
  it('rota 96: sempre FEATURE_DISABLED; o 200 do contrato não tem corpo', () => {
    const responses = opOf('post /v1/athletes/me/body-fat').responses as Record<string, Json>;
    expect(responses['200']!.content).toBeUndefined();
    expect(codesIn(String(responses['403']!.description))).toContain('FEATURE_DISABLED');
  });
});
