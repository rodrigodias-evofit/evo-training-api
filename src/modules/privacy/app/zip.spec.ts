// Cobertura (auditoria final, onda 3): EXPORT_PATH_INVALID para '..', caminho absoluto, caractere fora do padrão e caminho repetido.
import { describe, expect, it } from 'vitest';
import type { ExportEntry } from '../../../platform/privacy/index.js';
import { buildExportZip } from './zip.js';

const META = { userId: 'u1', generatedAt: new Date('2027-01-04T10:00:00Z'), contactEmail: 'privacidade@exemplo.test', maxBytes: 10_000_000 };
async function* of(...entries: ExportEntry[]): AsyncIterable<ExportEntry> {
  yield* entries;
}
const json = (path: string): ExportEntry => ({ path, json: { ok: true } });
const file = (path: string): ExportEntry => ({ kind: 'file', path, read: async () => Buffer.from([0xff, 0xd8, 0xff]) });

describe('buildExportZip: caminho fora do formato é erro de programa', () => {
  it('caminhos válidos montam o ZIP com manifest e leia-me', async () => {
    const r = await buildExportZip(of(json('marcas'), file('refeicao/f1.jpg')), META);
    expect(r.files.map((f) => f.path)).toEqual(['dados/marcas.json', 'fotos/refeicao/f1.jpg', 'leia-me.txt', 'manifest.json']);
  });
  it.each([
    ['..', json('../fora')],
    ['.. no meio da foto', file('a/../../fora.jpg')],
    ['caminho absoluto', json('/etc/passwd')],
    ['caminho absoluto na foto', file('/tmp/x.jpg')],
    ['maiúscula', json('Marcas')],
    ['espaço', json('minhas marcas')],
    ['barra invertida', file('a\\b.jpg')],
  ])('%s: EXPORT_PATH_INVALID', async (_nome, entry) => {
    await expect(buildExportZip(of(entry), META)).rejects.toThrow('EXPORT_PATH_INVALID');
  });
  it('caminho repetido: EXPORT_PATH_INVALID', async () => {
    await expect(buildExportZip(of(json('marcas'), json('marcas')), META)).rejects.toThrow('EXPORT_PATH_INVALID');
  });
});
