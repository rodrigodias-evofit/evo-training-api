import { describe, expect, it } from 'vitest';
import { AUTH, codesIn, describeRoutes, opOf, type ExpectedRoute } from '../../../../test/support/route-contract.js';
import { fromContract, fromZod, norm, openapi, paramsFromContract, type ContractCase, type Json } from '../../../testing/contract-compare.js';
import { photoContentQuerySchema, photoIdParamSchema, photoLinkResponseSchema, photoSchema, uploadPhotoFieldsSchema } from './photo.dto.js';

// Rotas 88 a 91 (HIST-ET-023): contrato do sprint 5. Os controladores estão implementados; este teste confere o contrato com os DTOs.
const VF = ['VALIDATION_FAILED'];
const CONSENT = ['CONSENT_REQUIRED', 'FORBIDDEN'];
const expected: ExpectedRoute[] = [
  {
    n: 88, key: 'post /v1/athletes/me/photos', roles: ['athlete'], success: 201, details: [403, 409], idempotency: 'none', health: ['health_diary', 'album'],
    errors: { 400: VF, 401: AUTH, 403: CONSENT, 409: ['PHOTO_LIMIT_REACHED'], 413: ['FILE_TOO_LARGE'], 415: ['FILE_TYPE_INVALID'], 422: VF, 429: ['RATE_LIMITED'], 503: ['STORAGE_UNAVAILABLE'] },
  },
  {
    n: 89, key: 'get /v1/photos/{photoId}/link', roles: ['athlete', 'coach'], success: 200, details: [403], idempotency: 'none', health: ['health_diary', 'album'],
    errors: { 400: VF, 401: AUTH, 403: CONSENT, 404: ['NOT_FOUND'] },
  },
  { n: 91, key: 'delete /v1/photos/{photoId}', roles: ['athlete'], success: 204, details: [], idempotency: 'none', errors: { 400: VF, 401: AUTH, 403: ['FORBIDDEN'], 404: ['NOT_FOUND'] } },
];
describeRoutes(expected);

const schemas = openapi.components.schemas as Record<string, Json>;
const cases: ContractCase[] = [
  ['PhotoDto', photoSchema, 'output'],
  ['PhotoLinkResponse', photoLinkResponseSchema, 'output'],
];

describe('contrato OpenAPI das fotos diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(fromContract(name)).toEqual(fromZod(schema, io));
  });
  it('corpo multipart da rota 88: file binário mais os campos de texto do DTO', () => {
    const body = (((opOf('post /v1/athletes/me/photos').requestBody as Json).content as Json)['multipart/form-data'] as Json).schema;
    expect(body).toEqual({ $ref: '#/components/schemas/UploadPhotoRequest' });
    const upload = schemas.UploadPhotoRequest!;
    expect((upload.properties as Json).file).toMatchObject({ type: 'string', format: 'binary' });
    const { file, ...fields } = upload.properties as Json;
    void file;
    const withoutFile = { ...upload, required: (upload.required as string[]).filter((r) => r !== 'file'), properties: fields };
    expect(norm(withoutFile, schemas)).toEqual(fromZod(uploadPhotoFieldsSchema, 'input'));
  });
  it('parâmetros de caminho e a consulta do link assinado', () => {
    expect(paramsFromContract('/v1/photos/{photoId}/link', 'get', 'path')).toEqual(fromZod(photoIdParamSchema, 'input'));
    expect(paramsFromContract('/v1/photos/{photoId}', 'delete', 'path')).toEqual(fromZod(photoIdParamSchema, 'input'));
    expect(paramsFromContract('/v1/photos/{photoId}/content', 'get', 'path')).toEqual(fromZod(photoIdParamSchema, 'input'));
    expect(paramsFromContract('/v1/photos/{photoId}/content', 'get', 'query')).toEqual(fromZod(photoContentQuerySchema, 'input'));
  });
  it('a url do link é o caminho da rota 90 com exp, u e sig no formato da consulta', () => {
    const id = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
    const url = `/v1/photos/${id}/content?exp=1798000000&u=${id}.${id}&sig=${'a'.repeat(64)}`;
    expect(photoLinkResponseSchema.safeParse({ url, expiresAt: '2027-01-04T10:05:00Z' }).success).toBe(true);
    expect(photoLinkResponseSchema.safeParse({ url: `https://exemplo.test${url}`, expiresAt: '2027-01-04T10:05:00Z' }).success).toBe(false);
    expect(photoContentQuerySchema.safeParse({ exp: '1798000000', u: `${id}.${id}`, sig: 'a'.repeat(64) }).success).toBe(true);
  });
});

describe('rota 90: link assinado, sem token', () => {
  const op = (): Json => opOf('get /v1/photos/{photoId}/content');
  const responses = (): Record<string, Json> => op().responses as Record<string, Json>;
  it('não pede token nem papel, e leva a marca de saúde', () => {
    expect(op().security).toBeUndefined();
    expect(op()['x-roles']).toBeUndefined();
    expect(op()['x-health']).toEqual(['health_diary', 'album']);
  });
  it('erros: 404 para qualquer link errado, 410 só para link vencido com assinatura válida, 403 para autorização revogada; nunca 400 nem 401', () => {
    expect(Object.keys(responses()).sort()).toEqual(['200', '403', '404', '410', '429', '500']);
    expect(codesIn(String(responses()['403']!.description))).toEqual(['CONSENT_REQUIRED']);
    expect(responses()['403']!['x-details-item']).toMatchObject({ required: ['kinds'] });
    expect(codesIn(String(responses()['404']!.description))).toEqual(['NOT_FOUND']);
    expect(codesIn(String(responses()['410']!.description))).toEqual(['LINK_EXPIRED']);
  });
  it('a resposta é jpeg sem cache e com nosniff', () => {
    const ok = responses()['200']!;
    expect(Object.keys(ok.content as Json)).toEqual(['image/jpeg']);
    expect(Object.keys(ok.headers as Json).sort()).toEqual(['Cache-Control', 'X-Content-Type-Options']);
  });
});
