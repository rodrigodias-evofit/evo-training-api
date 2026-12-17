import { describe, expect, it } from 'vitest';
import { toStrictSchema } from '../../src/modules/ai/contracts/to-strict-schema.js';
import { WeekDraftSchema } from '../../src/modules/ai/contracts/week.js';

type J = Record<string, unknown>;
const walk = (n: unknown, f: (o: J) => void): void => {
  if (Array.isArray(n)) return n.forEach((x) => walk(x, f));
  if (n && typeof n === 'object') {
    f(n as J);
    Object.values(n as J).forEach((x) => walk(x, f));
  }
};

describe('toStrictSchema(WeekDraftSchema)', () => {
  const schema = toStrictSchema(WeekDraftSchema);
  it('todo objeto tem todos os campos obrigatórios e additionalProperties false', () => {
    let objects = 0;
    walk(schema, (o) => {
      if (o.type === 'object' && o.properties) {
        objects += 1;
        expect((o.required as string[]).sort()).toEqual(Object.keys(o.properties as J).sort());
        expect(o.additionalProperties).toBe(false);
      }
    });
    expect(objects).toBeGreaterThan(5);
  });
  it('nullable vira anyOf com null', () => {
    const load = ((((schema.properties as J).days as J).items as J).properties as J).blocks as J;
    const items = ((load.items as J).properties as J).items as J;
    const sets = (((items.items as J).properties as J).sets as J).anyOf as J[];
    expect(sets.map((s) => s.type).sort()).toEqual(['integer', 'null']);
  });
  it('não sobra palavra-chave que quebra o modo estrito', () => {
    const found = new Set<string>();
    walk(schema, (o) => {
      for (const k of ['minimum', 'maximum', 'pattern', 'maxLength', 'minLength', 'minItems', 'maxItems', 'format', 'default', '$schema', 'multipleOf', 'exclusiveMinimum', 'exclusiveMaximum'])
        if (k in o) found.add(k);
    });
    expect([...found]).toEqual([]);
  });
});
