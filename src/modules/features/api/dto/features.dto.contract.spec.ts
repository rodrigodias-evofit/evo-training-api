import { describe, expect, it } from 'vitest';
import { fromContract, fromZod } from '../../../../testing/contract-compare.js';
import { featuresResponseSchema } from './features.dto.js';

describe('contrato OpenAPI das chaves gerais diz o mesmo que o DTO Zod', () => {
  it('FeaturesResponse', () => {
    expect(fromContract('FeaturesResponse')).toEqual(fromZod(featuresResponseSchema, 'output'));
  });
});
