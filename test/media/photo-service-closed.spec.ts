// HIST-ET-023, critério 20: ninguém fora de src/modules/media consulta `photos` por SQL, marca `deleting` ou importa o repositório de fotos.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../..', import.meta.url).pathname;
const SRC = join(ROOT, 'src');
function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (name !== 'generated') yield* walk(p); } else if (/\.ts$/.test(name) && !name.endsWith('.spec.ts')) yield p;
  }
}
const files = [...walk(SRC)].map((p) => ({ rel: relative(ROOT, p), src: readFileSync(p, 'utf8') }));
const PHOTOS_SQL = /\b(FROM|JOIN|INTO|UPDATE|TABLE)\s+photos\b/i;
const MARK_DELETING_SQL = /status\s*=\s*'deleting'/i;

/** Regras do critério 20 para um conjunto de arquivos; devolve as violações. */
export function closedViolations(list: Array<{ rel: string; src: string }>): string[] {
  const out: string[] = [];
  for (const f of list) {
    const inMedia = f.rel.startsWith('src/modules/media/');
    if (!inMedia && PHOTOS_SQL.test(f.src)) out.push(`${f.rel}: SQL em photos`);
    if (!inMedia && MARK_DELETING_SQL.test(f.src) && /photos/.test(f.src)) out.push(`${f.rel}: marca deleting`);
    if (/photo\.repository/.test(f.src) && f.rel !== 'src/modules/media/app/photo.service.ts' && f.rel !== 'src/modules/media/media.module.ts' && f.rel !== 'src/modules/media/app/photo-sweep.ts' && f.rel !== 'src/modules/media/infra/photo.repository.ts')
      out.push(`${f.rel}: importa photo.repository`);
  }
  return out;
}

describe('PhotoService fechado', () => {
  it('nenhuma violação em src/', () => {
    expect(closedViolations(files)).toEqual([]);
  });
  it('a regra pega SQL direto em photos e UPDATE ... deleting fora de media', () => {
    expect(closedViolations([{ rel: 'src/modules/nutrition/app/x.ts', src: "await db.$executeRaw`UPDATE photos SET status = 'deleting' WHERE id = ${id}`" }])).toHaveLength(2);
    expect(closedViolations([{ rel: 'src/modules/nutrition/app/y.ts', src: "import { PhotoRepository } from '../../media/infra/photo.repository.js';" }])).toHaveLength(1);
  });
  it('só media marca deleting, e só pelo repositório chamado do serviço', () => {
    const marks = files.filter((f) => MARK_DELETING_SQL.test(f.src) && PHOTOS_SQL.test(f.src)).map((f) => f.rel);
    expect(marks).toEqual(['src/modules/media/infra/photo.repository.ts']);
  });
});
