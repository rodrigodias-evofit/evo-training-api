// Critérios 3, 4 e 15: o arquivo do catálogo base, o conteúdo dos 120 exercícios e a lesão por região.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { filterExercises, isValidVideoQuery, validateWeek, type ExerciseRef, type Region } from '../../src/method/index.js';
import { day, item, week, ctx as athleteCtx } from '../../src/method/testing/fixtures.js';
import { parseCatalogFile, type CatalogFile, type CatalogItem } from '../../src/modules/catalog/domain/catalog-file.js';
import { nameKey } from '../../src/platform/text/index.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';

const root = new URL('../..', import.meta.url).pathname;
const read = (f: string): unknown => JSON.parse(readFileSync(`${root}prisma/seed/${f}`, 'utf8'));
const raw = read('catalog.v1.json') as CatalogFile;
const clone = (): CatalogFile => structuredClone(raw);
const problemsOf = (f: unknown) => {
  const r = parseCatalogFile(f);
  return r.ok ? [] : r.problems;
};
const refs = (): ExerciseRef[] =>
  raw.exercises.map((e) => ({
    code: e.slug, namePt: e.namePt, pattern: e.pattern, kind: e.kind, isTechnique: e.isTechnique, highImpact: e.highImpact,
    stressRegions: e.stressRegions as Region[], equipment: e.equipment, substitutes: {}, visible: true,
  }));
const removedFor = (region: Region) =>
  filterExercises(refs(), { intent: 'progredir', injuries: [{ region, pattern: null, active: true }], equipment: ['x'] }).removed
    .filter((r) => r.reason === 'injured_region').map((r) => r.code);

describe('parseCatalogFile', () => {
  it('aceita o catalog.v1.json', () => expect(parseCatalogFile(raw).ok).toBe(true));
  it.each<[string, (f: CatalogFile) => void, RegExp]>([
    ['slug repetido', (f) => { f.exercises[1]!.slug = f.exercises[0]!.slug; }, /slug repetido/],
    ['padrão desconhecido', (f) => { f.exercises[0]!.pattern = 'voo'; }, /padrão/],
    ['equipamento desconhecido', (f) => { f.exercises[0]!.equipment = ['barbell', 'foguete']; }, /equipamento desconhecido/],
    ['termo de vídeo inválido', (f) => { f.exercises[0]!.videoQuery = 'front squat & execucao'; }, /consulta de vídeo/],
    ['substituto que exige equipment[0]', (f) => { f.exercises[0]!.substitute = 'front_squat'; }, /exige o equipamento que falta/],
    ['substituto igual ao próprio', (f) => { f.exercises[0]!.substitute = f.exercises[0]!.slug; }, /próprio exercício/],
    ['substituto ausente com equipamento', (f) => { f.exercises[0]!.substitute = null; }, /falta o substituto/],
    ['substituto fora do arquivo', (f) => { f.exercises[0]!.substitute = 'nao_existe'; }, /não está no arquivo/],
    ['nome repetido', (f) => { f.exercises[1]!.namePt = 'AGACHAMENTO COSTAS'; }, /nome repetido/],
    ['região vazia', (f) => { f.exercises[0]!.stressRegions = []; }, /stressRegions/],
    ['região other', (f) => { f.exercises[0]!.stressRegions = ['other']; }, /região desconhecida/],
    ['região repetida', (f) => { f.exercises[0]!.stressRegions = ['knee', 'knee']; }, /região repetida/],
    ['highImpact que não é booleano', (f) => { (f.exercises[0] as unknown as Record<string, unknown>).highImpact = 'sim'; }, /highImpact/],
  ])('recusa %s', (_n, mutate, re) => {
    const f = clone();
    mutate(f);
    expect(problemsOf(f).join('\n')).toMatch(re);
  });
  it('lista todos os problemas de uma vez', () => {
    const f = clone();
    f.exercises[0]!.pattern = 'voo';
    f.exercises[2]!.kind = 'x' as CatalogItem['kind'];
    expect(problemsOf(f).length).toBeGreaterThanOrEqual(2);
  });
  it('recusa arquivo que não é do formato', () => {
    expect(parseCatalogFile(null).ok).toBe(false);
    expect(parseCatalogFile({ version: 2, exercises: [] }).ok).toBe(false);
  });
});

describe('conteúdo dos 120 exercícios', () => {
  const by = new Map(raw.exercises.map((e) => [e.slug, e]));
  it('120 itens com a distribuição por padrão da história', () => {
    expect(raw.exercises).toHaveLength(120);
    const count: Record<string, number> = {};
    for (const e of raw.exercises) count[e.pattern] = (count[e.pattern] ?? 0) + 1;
    expect(count).toEqual({
      squat: 14, hinge: 12, lunge: 8, push_h: 9, push_v: 8, pull_h: 8, pull_v: 9, carry: 6, core: 12, olympic: 10, jump: 5, run: 4, row: 1, bike: 2, rope: 2, other: 10,
    });
  });
  it('os 17 equipamentos aparecem em pelo menos um exercício', () => {
    expect(new Set(raw.exercises.flatMap((e) => e.equipment)).size).toBe(17);
  });
  it('os 8 itens técnicos', () => {
    expect(raw.exercises.filter((e) => e.isTechnique).map((e) => e.slug).sort()).toEqual(
      ['pvc_snatch_drill', 'mobility_flow', 'hip_mobility', 'shoulder_mobility', 'handstand_hold', 'handstand_walk', 'dead_bug', 'tempo_air_squat'].sort(),
    );
  });
  it('substituto existe, é diferente e não exige equipment[0]; sem equipamento, sem substituto; nome único; consulta válida', () => {
    const keys = new Set<string>();
    for (const e of raw.exercises) {
      keys.add(nameKey(e.namePt));
      expect(isValidVideoQuery(e.videoQuery), e.slug).toBe(true);
      if (e.equipment.length === 0) expect(e.substitute, e.slug).toBeNull();
      else {
        const s = by.get(e.substitute ?? '');
        expect(s, e.slug).toBeDefined();
        expect(s!.slug).not.toBe(e.slug);
        expect(s!.equipment.includes(e.equipment[0]!), e.slug).toBe(false);
      }
    }
    expect(keys.size).toBe(120);
  });
  it('nenhum nome proibido em prisma/seed (verificar-nomes)', () => {
    const out = execFileSync('bash', [`${root}../.squad/verificar-nomes.sh`, `${root}prisma/seed`], { encoding: 'utf8' });
    expect(out.trim().split('\n').at(-1)).toBe('LIMPO');
  });
  it('equipment.v1.json e patterns.v1.json repetem as listas da migração', async () => {
    const td: TestDatabase = await createTestDatabase('seedlist');
    const c: pg.Client = await connect(td.adminUrl);
    try {
      const eq = (await c.query('SELECT code, name_pt AS "namePt", sort FROM equipment_types ORDER BY sort')).rows;
      const pa = (await c.query('SELECT code, name_pt AS "namePt" FROM movement_patterns')).rows;
      expect((read('equipment.v1.json') as { items: unknown[] }).items).toEqual(eq);
      const filePa = (read('patterns.v1.json') as { items: { code: string }[] }).items;
      expect([...filePa].sort((a, b) => a.code.localeCompare(b.code))).toEqual([...pa].sort((a, b) => a.code.localeCompare(b.code)));
      const { KNOWN_EQUIPMENT, KNOWN_PATTERNS } = await import('../../src/modules/catalog/domain/catalog-file.js');
      expect([...KNOWN_EQUIPMENT].sort()).toEqual(eq.map((r) => r.code).sort());
      expect([...KNOWN_PATTERNS].sort()).toEqual(pa.map((r) => r.code).sort());
    } finally {
      await c.end();
      await td.drop();
    }
  });
});

describe('lesão por região (L-30)', () => {
  it('todo exercício tem ao menos uma região, só da lista', () => {
    for (const e of raw.exercises) {
      expect(e.stressRegions.length, e.slug).toBeGreaterThanOrEqual(1);
      for (const r of e.stressRegions) expect(['neck', 'shoulder', 'elbow_wrist', 'upper_back', 'lower_back', 'hip', 'knee', 'ankle_foot'], e.slug).toContain(r);
    }
  });
  it('os 21 de alto impacto: os 19 da tabela e toda corrida (L-101)', () => {
    expect(raw.exercises.filter((e) => e.highImpact).map((e) => e.slug).sort()).toEqual([
      'power_clean', 'squat_clean', 'hang_power_clean', 'power_snatch', 'squat_snatch', 'hang_power_snatch', 'clean_and_jerk', 'dumbbell_clean', 'dumbbell_snatch',
      'box_jump', 'box_jump_over', 'squat_jump', 'broad_jump', 'lateral_bound', 'sprint', 'shuttle_run', 'run_outdoor', 'treadmill_run', 'double_under', 'single_under', 'burpee',
    ].sort());
  });
  it('lesão no ombro remove os exercícios da história (injured_region)', () => {
    expect(removedFor('shoulder')).toEqual(expect.arrayContaining([
      'thruster', 'power_snatch', 'squat_snatch', 'hang_power_snatch', 'wall_ball', 'burpee', 'ring_dip', 'handstand_hold', 'handstand_walk', 'handstand_push_up',
    ]));
  });
  it('lesão no joelho remove os exercícios da história (injured_region)', () => {
    expect(removedFor('knee')).toEqual(expect.arrayContaining([
      'back_squat', 'air_squat', 'box_jump', 'run_outdoor', 'treadmill_run', 'sprint', 'walking_lunge',
    ]));
  });
  it('a R03 acusa região para um desses itens', () => {
    const ex = refs().find((r) => r.code === 'thruster')!;
    const r = validateWeek(week([day(1, [item({ exercise: ex })])]), athleteCtx({ injuries: [{ region: 'shoulder', pattern: null, active: true }], equipment: ['barbell', 'rack'] }));
    expect(r.errors.find((v) => v.rule === 'R03')?.detail.reason).toBe('region');
  });
  it('com readaptação nenhum exercício de alto impacto passa no filtro', () => {
    const r = filterExercises(refs(), { intent: 'readaptacao', injuries: [], equipment: ['barbell', 'plates', 'rack', 'bench', 'pullup_bar', 'dumbbell', 'kettlebell', 'bike', 'rower', 'jump_rope', 'box', 'wall_ball', 'sled', 'rings', 'medicine_ball', 'band', 'treadmill'] });
    expect(r.allowed.filter((e) => e.highImpact)).toEqual([]);
  });
});
