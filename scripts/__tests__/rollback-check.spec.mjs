import { spawnSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, createCleanDatabase } from '../../test/support/db.ts';
import { compare, resolveTags, rowFilter, schemaHash, sumTable } from '../rollback-check.mjs';

const root = new URL('../..', import.meta.url).pathname;
const script = `${root}scripts/rollback-check.mjs`;
// O vitest já roda dentro da fila `heavy`: o script não pode chamar `heavy` de novo (L-31).
const run = (args, extra = {}) => spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, EVO_NO_HEAVY: '1', ...extra } });
const map = { 'v0.3.0': '202701010011', 'v0.4.0': '202701010015', 'v0.5.0': '202701010018' };

describe('rollback-check: argumentos', () => {
  it('recusa rodar sem <tagAlvo>', () => {
    const r = run([]);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('uso: rollback-check.mjs <tagAlvo>');
  });
  it('a etiqueta atual padrão é a última do mapa; --prev escolhe a penúltima', () => {
    expect(resolveTags(['v0.4.0'], map)).toMatchObject({ target: 'v0.4.0', from: 'v0.5.0', targetStamp: '202701010015' });
    expect(resolveTags(['--prev'], map)).toMatchObject({ target: 'v0.4.0', from: 'v0.5.0' });
    expect(resolveTags(['v0.3.0', '--from', 'v0.4.0'], map)).toMatchObject({ target: 'v0.3.0', from: 'v0.4.0' });
    expect(() => resolveTags(['v0.5.0'], map)).toThrow(/anterior/);
    expect(() => resolveTags(['v9.9.9'], map)).toThrow(/desconhecida/);
  });
  it('_prisma_migrations é conferida só nas linhas que a etiqueta alvo conhece', () => {
    expect(rowFilter('public._prisma_migrations', '202701010015')).toContain("<= '202701010015'");
    expect(rowFilter('public.teams', '202701010015')).toBe('');
  });
  it('uma tabela da lista sem conferência fica marcada (e faz o script sair com 1)', () => {
    const s = new Map([['public.a', { count: 1, sum: '5' }]]);
    const { rows, unchecked } = compare(['public.a', 'public.b'], s, s);
    expect(rows).toHaveLength(1);
    expect(unchecked).toEqual(['public.b']);
  });
});

describe('rollback-check: soma e hash num banco pequeno', () => {
  let td;
  let c;
  beforeAll(async () => {
    td = await createCleanDatabase('rbcheck');
    c = await connect(td.adminUrl);
    await c.query('CREATE TABLE t (id int PRIMARY KEY, a text NOT NULL, c text)');
    await c.query("INSERT INTO t VALUES (1, 'um', 'x'), (2, 'dois', 'y'), (3, 'tres', NULL)");
  });
  afterAll(async () => {
    await c?.end();
    await td?.drop();
  });

  it('alterar uma linha muda a soma; desfazer volta a soma', async () => {
    const s0 = await sumTable(c, 'public.t', ['id', 'a', 'c']);
    expect(s0.count).toBe(3);
    await c.query("UPDATE t SET a = 'outro' WHERE id = 2");
    const s1 = await sumTable(c, 'public.t', ['id', 'a', 'c']);
    expect(s1.count).toBe(3);
    expect(s1.sum).not.toBe(s0.sum);
    await c.query("UPDATE t SET a = 'dois' WHERE id = 2");
    expect(await sumTable(c, 'public.t', ['id', 'a', 'c'])).toEqual(s0);
  });

  it('uma coluna que o down remove não muda contagem nem soma: a soma usa só as colunas da etiqueta alvo', async () => {
    const hash0 = await schemaHash(c);
    const before = await sumTable(c, 'public.t', ['id', 'a']);
    await c.query('ALTER TABLE t ADD COLUMN extra int DEFAULT 7');
    await c.query('ALTER TABLE t DROP COLUMN extra'); // o "down" de teste
    expect(await sumTable(c, 'public.t', ['id', 'a'])).toEqual(before);
    expect(await schemaHash(c)).toBe(hash0);
    await c.query('ALTER TABLE t DROP COLUMN c');
    expect(await sumTable(c, 'public.t', ['id', 'a'])).toEqual(before);
    expect(await schemaHash(c)).not.toBe(hash0);
  });
});

describe('rollback-check: ensaio inteiro v0.5.0 -> v0.4.0', () => {
  it('passa e sai com 0', () => {
    const r = run(['v0.4.0']);
    expect(r.stderr).toBe('');
    expect(r.stdout).toContain('rollback-check: ok');
    expect(r.stdout).toMatch(/public\.workout_sets \| existia \| sumiu no down, voltou vazia no up \| ok/);
    expect(r.status).toBe(0);
  }, 180_000);
  it('falha proposital: uma linha apagada entre as somas faz sair com 1', () => {
    const r = run(['v0.4.0'], { EVO_ROLLBACK_FAULT: 'delete-row:athlete_equipment' });
    expect(r.stdout).toMatch(/public\.athlete_equipment \| 2\/\S+ \| 1\/\S+ \| DIFERENTE/);
    expect(r.status).toBe(1);
  }, 180_000);
  it('falha proposital: uma tabela fora da conferência faz sair com 1', () => {
    const r = run(['v0.4.0'], { EVO_ROLLBACK_FAULT: 'skip-table:teams' });
    expect(r.stderr).toContain('tabelas da lista sem conferência: public.teams');
    expect(r.status).toBe(1);
  }, 180_000);
});
