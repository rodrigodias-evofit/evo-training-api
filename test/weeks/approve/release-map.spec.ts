// HIST-ET-015, critério 15: a etiqueta v0.4.0 aponta para a última migração do sprint 3 (a 0015).
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = new URL('../../..', import.meta.url).pathname;
const map = JSON.parse(readFileSync(`${root}scripts/release-map.json`, 'utf8')) as Record<string, string>;
const dirs = readdirSync(`${root}prisma/migrations`, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();

describe('scripts/release-map.json', () => {
  it('tem a linha v0.4.0 com 202701010015', () => {
    expect(map['v0.4.0']).toBe('202701010015');
  });
  it('202701010015 existe e é a maior pasta de migração do sprint 3 (nenhuma pasta S3 vem depois)', () => {
    const s3 = dirs.filter((d) => d.includes('_s3_'));
    expect(s3.at(-1)!.startsWith('202701010015_')).toBe(true);
    expect(dirs.some((d) => d.startsWith('202701010015_'))).toBe(true);
  });
  it('as etiquetas vão em ordem crescente e cada uma aponta para uma migração que existe', () => {
    const stamps = Object.values(map);
    expect([...stamps].sort()).toEqual(stamps);
    for (const s of stamps) expect(dirs.some((d) => d.startsWith(`${s}_`)), s).toBe(true);
  });
});
