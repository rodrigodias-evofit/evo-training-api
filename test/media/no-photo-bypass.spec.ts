// HIST-ET-023, critério 7: só photo.service.ts (e a montagem do módulo e a varredura) usa o repositório de fotos; só `media` e `nutrition` citam `photos`;
// `media` não importa `access` nem outro módulo.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../..', import.meta.url).pathname;
function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (name !== 'generated') yield* walk(p); } else if (/\.ts$/.test(name) && !name.endsWith('.spec.ts')) yield p;
  }
}
const files = [...walk(join(ROOT, 'src'))].map((p) => ({ rel: relative(ROOT, p), src: readFileSync(p, 'utf8') }));

describe('sem desvio da foto', () => {
  it('o repositório de fotos é importado só dentro de media (serviço, varredura e módulo)', () => {
    const importers = files.filter((f) => /from '[^']*photo\.repository\.js'/.test(f.src)).map((f) => f.rel).sort();
    expect(importers).toEqual(['src/modules/media/app/photo-sweep.ts', 'src/modules/media/app/photo.service.ts', 'src/modules/media/media.module.ts']);
  });
  it('nenhum módulo além de media cita a tabela photos em SQL', () => {
    const sql = /\b(FROM|JOIN|INTO|UPDATE)\s+photos\b/i;
    expect(files.filter((f) => sql.test(f.src) && !f.rel.startsWith('src/modules/media/')).map((f) => f.rel)).toEqual([]);
  });
  it('media não importa nenhum módulo (nem access)', () => {
    const bad: string[] = [];
    for (const f of files.filter((x) => x.rel.startsWith('src/modules/media/'))) {
      for (const m of f.src.matchAll(/from '(\.[^']+)'/g)) {
        const target = relative(ROOT, resolve(dirname(join(ROOT, f.rel)), m[1]!));
        if (target.startsWith('src/modules/') && !target.startsWith('src/modules/media/')) bad.push(`${f.rel} -> ${target}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
