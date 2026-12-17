import { describe, expect, it } from 'vitest';
import { fromContract, fromZod, type ContractCase } from '../../../../testing/contract-compare.js';
import { consentsResponseSchema, consentStatusSchema, consentTextsResponseSchema, decideConsentRequestSchema } from './consent.dto.js';

const cases: ContractCase[] = [
  ['ConsentTextsResponse', consentTextsResponseSchema, 'output'],
  ['ConsentStatus', consentStatusSchema, 'output'],
  ['ConsentsResponse', consentsResponseSchema, 'output'],
  ['DecideConsentRequest', decideConsentRequestSchema, 'input'],
];

describe('contrato OpenAPI das autorizações diz o mesmo que os DTOs Zod', () => {
  it.each(cases)('%s', (name, schema, io) => {
    expect(fromContract(name)).toEqual(fromZod(schema, io));
  });
});
