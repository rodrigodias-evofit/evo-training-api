import { describe, expect, it } from 'vitest';
import { AUTH, describeRoutes, opOf, type ExpectedRoute } from '../../../../test/support/route-contract.js';
import { fromContract, fromZod, openapi, paramsFromContract, type ContractCase, type Json } from '../../../testing/contract-compare.js';
import {
  PDF_FAILURE_CODES, PDF_FILE_HEADERS, PDF_STATUSES, pdfMetaQuerySchema, pdfMetaSchema, pdfNotPublishedDetailsSchema, pdfProblemSchema, pdfQaFailedDetailsSchema,
  pdfRequestBodySchema, pdfVersionParamSchema, requestPdfResponseSchema,
} from './dto.js';

// Rotas 59 e 60 (HIST-ET-017). O contrato sai antes dos controladores (pendingS4 em test/authz/matrix.ts).
const VF = ['VALIDATION_FAILED'];
const base = { 400: VF, 401: AUTH, 403: ['FORBIDDEN'], 404: ['NOT_FOUND'] };
const expected: ExpectedRoute[] = [
  {
    n: 59, key: 'post /v1/week-versions/{versionId}/pdf', roles: ['coach'], success: 202, details: [409], idempotency: 'required',
    errors: { ...base, 409: ['WEEK_NOT_PUBLISHED', 'IDEMPOTENCY_IN_PROGRESS'], 422: ['VALIDATION_FAILED', 'IDEMPOTENCY_KEY_REUSED'] },
  },
  { n: 60, key: 'get /v1/week-versions/{versionId}/pdf', roles: ['athlete', 'coach'], success: 200, details: [409], idempotency: 'none', errors: { ...base, 409: ['PDF_NOT_READY', 'PDF_QA_FAILED'] } },
];
describeRoutes(expected);

const cases: ContractCase[] = [
  ['EmptyBody', pdfRequestBodySchema, 'input'],
  ['RequestPdfResponse', requestPdfResponseSchema, 'output'],
  ['PdfProblem', pdfProblemSchema, 'output'],
  ['PdfMeta', pdfMetaSchema, 'output'],
];
const schemas = openapi.components.schemas as Record<string, Json>;

describe('contrato OpenAPI do PDF da semana diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(fromContract(name)).toEqual(fromZod(schema, io));
  });
  it('parâmetros: versionId nas duas rotas e meta na rota 60', () => {
    expect(paramsFromContract('/v1/week-versions/{versionId}/pdf', 'post', 'path')).toEqual(fromZod(pdfVersionParamSchema, 'input'));
    expect(paramsFromContract('/v1/week-versions/{versionId}/pdf', 'get', 'path')).toEqual(fromZod(pdfVersionParamSchema, 'input'));
    expect(paramsFromContract('/v1/week-versions/{versionId}/pdf', 'get', 'query')).toEqual(fromZod(pdfMetaQuerySchema, 'input'));
  });
  it('detalhes dos erros 409: PDF_QA_FAILED traz os problemas e WEEK_NOT_PUBLISHED traz o estado', () => {
    const item = (key: string): { oneOf: Json[] } => ((opOf(key).responses as Json)['409'] as Json)['x-details-item'] as { oneOf: Json[] };
    const qa = item('get /v1/week-versions/{versionId}/pdf').oneOf.find((o) => o.title === 'PDF_QA_FAILED')!;
    expect(qa.required).toEqual(['problems']);
    expect((fromZod(pdfQaFailedDetailsSchema, 'output') as Json).required).toEqual(['problems']);
    const np = item('post /v1/week-versions/{versionId}/pdf').oneOf.find((o) => o.title === 'WEEK_NOT_PUBLISHED')!;
    expect(((np.properties as Json).state as Json).enum).toEqual(['draft', 'in_review', 'archived']);
    expect(pdfNotPublishedDetailsSchema.safeParse({ state: 'published' }).success).toBe(false);
  });
});

describe('estados e códigos do PDF', () => {
  it('os seis estados são os de WeekPdfState (rota 50) e os do PdfMeta', () => {
    const enumOf = (n: string): unknown => ((schemas[n]!.properties as Json).status as Json).enum;
    expect(enumOf('PdfMeta')).toEqual([...PDF_STATUSES]);
    expect(enumOf('WeekPdfState')).toEqual([...PDF_STATUSES]);
  });
  it('failureCode lista os dois motivos e o nulo', () => {
    expect(((schemas.PdfMeta!.properties as Json).failureCode as Json).enum).toEqual([...PDF_FAILURE_CODES, null]);
  });
  it('a rota 59 só devolve pending ou rendering', () => {
    expect(((schemas.RequestPdfResponse!.properties as Json).status as Json).enum).toEqual(['pending', 'rendering']);
    expect(requestPdfResponseSchema.safeParse({ artifactId: 'a3d8f0c4-7a52-4b6e-9d63-1c2e0b5f8a71', status: 'ready' }).success).toBe(false);
  });
});

describe('rota 60: arquivo e estado', () => {
  const get = (): Json => opOf('get /v1/week-versions/{versionId}/pdf');
  it('o 200 tem o arquivo e o JSON, e os cabeçalhos do arquivo', () => {
    const ok = (get().responses as Json)['200'] as Json;
    expect(Object.keys(ok.content as Json).sort()).toEqual(['application/json', 'application/pdf']);
    expect(Object.keys(ok.headers as Json).sort()).toEqual(['Cache-Control', 'Content-Disposition', 'ETag']);
    expect(PDF_FILE_HEADERS.contentType).toBe('application/pdf');
    expect(PDF_FILE_HEADERS.cacheControl).toBe('private, no-store');
    expect(PDF_FILE_HEADERS.disposition('Aluno_Exemplo_Sem_3.pdf')).toBe('attachment; filename="Aluno_Exemplo_Sem_3.pdf"');
    expect(PDF_FILE_HEADERS.etag('ab12')).toBe('"ab12"');
  });
  it('meta aceita só o valor 1', () => {
    expect(pdfMetaQuerySchema.safeParse({}).success).toBe(true);
    expect(pdfMetaQuerySchema.safeParse({ meta: '1' }).success).toBe(true);
    for (const v of ['0', 'true', '', '2']) expect(pdfMetaQuerySchema.safeParse({ meta: v }).success, v).toBe(false);
  });
  it('o nome do arquivo não tem espaço nem acento', () => {
    const ok = (n: string) => pdfMetaSchema.shape.fileName.safeParse(n).success;
    expect(ok('Aluno_Exemplo_Sem_3.pdf')).toBe(true);
    expect(ok('Aluno Exemplo Sem 3.pdf')).toBe(false);
    expect(ok('José_Sem_1.pdf')).toBe(false);
  });
  it('a descrição fixa o que o aluno nunca recebe', () => {
    const d = String(get().description);
    expect(d).toContain('problems é sempre lista vazia');
    expect(d).toContain('failureCode é sempre nulo');
    expect(d).toContain('qa_failed aparece como failed');
  });
  it('nenhuma das duas rotas leva x-health: o PDF não carrega saúde (@NoHealth)', () => {
    expect(get()['x-health']).toBeUndefined();
    expect(opOf('post /v1/week-versions/{versionId}/pdf')['x-health']).toBeUndefined();
  });
  it('o PDF não alcança esquema de saúde: nenhum campo de lesão, medida, refeição, foto ou autorização', () => {
    const props = Object.keys(schemas.PdfMeta!.properties as Json).concat(Object.keys(schemas.PdfProblem!.properties as Json), Object.keys(schemas.RequestPdfResponse!.properties as Json));
    expect(props.filter((p) => /injur|lesao|region|meal|photo|measure|consent|health/i.test(p))).toEqual([]);
  });
});
