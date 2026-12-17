// HIST-ET-015, critério 6: depois de publicada ou arquivada, a árvore e o conteúdo da versão não mudam, nem por SQL direto pelo papel app.
// (Critério 7, rota 51 em versão publicada, é da HIST-ET-014 e fica para a junção.)
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, createTestDatabase, type TestDatabase } from '../../support/db.js';
import { seedFull, type TeamSeed } from '../../support/seed-full.js';

let td: TestDatabase;
let admin: pg.Client;
let app: pg.Client; // papel `app`, com a equipe A no contexto, numa transação por teste
let A: TeamSeed;
beforeAll(async () => {
  td = await createTestDatabase('weekimmut');
  admin = await connect(td.adminUrl);
  ({ teamA: A } = await seedFull(td.adminUrl));
  app = new pg.Client({ connectionString: td.appUrl });
  await app.connect();
});
afterAll(async () => {
  await app?.end();
  await admin?.end();
  await td?.drop();
});

interface Tree { weekId: string; versionId: string; dayId: string; blockId: string; itemId: string }
let n = 0;
/** Versão com um dia, um bloco e um item, no estado pedido (a árvore é gravada enquanto rascunho; depois a versão muda de estado). */
async function tree(state: 'draft' | 'published' | 'archived'): Promise<Tree> {
  const start = new Date(Date.UTC(2040, 0, 1) + n++ * 7 * 86_400_000).toISOString().slice(0, 10);
  const weekId = (await admin.query('INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, $4) RETURNING id', [A.tenantId, A.athleteId, A.coachId, start])).rows[0].id as string;
  const versionId = (await admin.query(
    `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by) VALUES ($1, $2, 1, 'draft', 'progredir', 'base', 'manual', 'empty', 'method-v1', $3) RETURNING id`,
    [A.tenantId, weekId, A.coachId])).rows[0].id as string;
  const dayId = (await admin.query('INSERT INTO week_days (tenant_id, version_id, day_index) VALUES ($1, $2, 1) RETURNING id', [A.tenantId, versionId])).rows[0].id as string;
  const blockId = (await admin.query("INSERT INTO week_blocks (tenant_id, day_id, part, position, kind) VALUES ($1, $2, 1, 0, 'strength') RETURNING id", [A.tenantId, dayId])).rows[0].id as string;
  const itemId = (await admin.query("INSERT INTO week_items (tenant_id, block_id, position, exercise_id, load_kind, origin) VALUES ($1, $2, 0, $3, 'none', 'coach') RETURNING id", [A.tenantId, blockId, A.ids.exerciseId])).rows[0].id as string;
  if (state !== 'draft') await admin.query("UPDATE week_versions SET state = 'published', approved_by = $2, approved_at = now(), published_at = now() WHERE id = $1", [versionId, A.adminId]);
  if (state === 'archived') await admin.query("UPDATE week_versions SET state = 'archived' WHERE id = $1", [versionId]);
  return { weekId, versionId, dayId, blockId, itemId };
}

/** Roda uma instrução como papel `app` com a equipe A e devolve o código de erro (ou 'ok'). Sempre desfaz. */
async function asApp(sql: string, args: unknown[] = []): Promise<string> {
  await app.query('BEGIN');
  try {
    await app.query("SELECT set_config('app.tenant_id', $1, true)", [A.tenantId]);
    await app.query('SAVEPOINT s');
    await app.query(sql, args);
    return 'ok';
  } catch (e) {
    return (e as { code?: string; message?: string }).code === 'P0001' ? (e as Error).message : ((e as { code?: string }).code ?? 'sem-codigo');
  } finally {
    await app.query('ROLLBACK');
  }
}

describe.each(['published', 'archived'] as const)('árvore de versão %s', (state) => {
  it('INSERT, UPDATE e DELETE nas três tabelas falham com WEEK_TREE_IMMUTABLE, pelo papel app', async () => {
    const t = await tree(state);
    const E = 'WEEK_TREE_IMMUTABLE';
    expect(await asApp('INSERT INTO week_days (tenant_id, version_id, day_index) VALUES ($1, $2, 2)', [A.tenantId, t.versionId])).toBe(E);
    expect(await asApp("INSERT INTO week_blocks (tenant_id, day_id, part, position, kind) VALUES ($1, $2, 1, 1, 'core')", [A.tenantId, t.dayId])).toBe(E);
    expect(await asApp("INSERT INTO week_items (tenant_id, block_id, position, exercise_id, load_kind, origin) VALUES ($1, $2, 1, $3, 'none', 'coach')", [A.tenantId, t.blockId, A.ids.exerciseId])).toBe(E);
    expect(await asApp("UPDATE week_days SET title = 'x' WHERE id = $1", [t.dayId])).toBe(E);
    expect(await asApp("UPDATE week_blocks SET title = 'x' WHERE id = $1", [t.blockId])).toBe(E);
    expect(await asApp('UPDATE week_items SET sets = 9 WHERE id = $1', [t.itemId])).toBe(E);
    expect(await asApp('DELETE FROM week_items WHERE id = $1', [t.itemId])).toBe(E);
    expect(await asApp('DELETE FROM week_blocks WHERE id = $1', [t.blockId])).toBe(E);
    expect(await asApp('DELETE FROM week_days WHERE id = $1', [t.dayId])).toBe(E);
    expect(await asApp('DELETE FROM week_days WHERE version_id = $1', [t.versionId])).toBe(E); // o mesmo caminho que replaceTree usa
  });
});

describe('árvore de rascunho', () => {
  it('continua editável: INSERT, UPDATE e DELETE passam', async () => {
    const t = await tree('draft');
    expect(await asApp("UPDATE week_items SET sets = 9 WHERE id = $1", [t.itemId])).toBe('ok');
    expect(await asApp('INSERT INTO week_days (tenant_id, version_id, day_index) VALUES ($1, $2, 2)', [A.tenantId, t.versionId])).toBe('ok');
    expect(await asApp('DELETE FROM week_days WHERE version_id = $1', [t.versionId])).toBe('ok');
  });
  it('apagar a versão rascunho leva a árvore junto (a cascata passa)', async () => {
    const t = await tree('draft');
    expect(await asApp('DELETE FROM week_versions WHERE id = $1', [t.versionId])).toBe('ok');
  });
  it('apagar a semana inteira, com versão publicada, remove a árvore por cascata (apagamento de conta)', async () => {
    const t = await tree('published');
    await admin.query('DELETE FROM weeks WHERE id = $1', [t.weekId]);
    expect(Number((await admin.query('SELECT count(*) AS n FROM week_days WHERE id = $1', [t.dayId])).rows[0].n)).toBe(0);
  });
});

describe('mover linha entre versões', () => {
  it('bloco de dia de rascunho para dia publicado: recusado (pai novo)', async () => {
    const draft = await tree('draft');
    const pub = await tree('published');
    expect(await asApp('UPDATE week_blocks SET day_id = $2 WHERE id = $1', [draft.blockId, pub.dayId])).toBe('WEEK_TREE_IMMUTABLE');
  });
  it('bloco de dia publicado para dia de rascunho: recusado (pai antigo)', async () => {
    const draft = await tree('draft');
    const pub = await tree('published');
    expect(await asApp('UPDATE week_blocks SET day_id = $2 WHERE id = $1', [pub.blockId, draft.dayId])).toBe('WEEK_TREE_IMMUTABLE');
  });
  it('item e dia também: movê-los para ou de uma versão publicada é recusado', async () => {
    const draft = await tree('draft');
    const pub = await tree('published');
    expect(await asApp('UPDATE week_items SET block_id = $2 WHERE id = $1', [draft.itemId, pub.blockId])).toBe('WEEK_TREE_IMMUTABLE');
    expect(await asApp('UPDATE week_items SET block_id = $2 WHERE id = $1', [pub.itemId, draft.blockId])).toBe('WEEK_TREE_IMMUTABLE');
    expect(await asApp('UPDATE week_days SET version_id = $2 WHERE id = $1', [draft.dayId, pub.versionId])).toBe('WEEK_TREE_IMMUTABLE');
  });
});

describe('conteúdo da versão (week_versions)', () => {
  it('mudar intent, phase, change_summary, published_at e demais colunas de conteúdo falha com WEEK_VERSION_IMMUTABLE', async () => {
    const t = await tree('published');
    const E = 'WEEK_VERSION_IMMUTABLE';
    for (const set of [
      "intent = 'deload'", "phase = 'pico'", "change_summary = 'outro'", 'published_at = now()', "method_version = 'x'", "source = 'ai'", "started_from = 'ai'", 'version_no = 9',
      'approved_at = now()', `approved_by = '${A.coachId}'`, `restriction_confirmed_by = '${A.coachId}'`, 'restriction_confirmed_at = now()', "warnings_ack = '[\"W01\"]'",
    ]) expect(await asApp(`UPDATE week_versions SET ${set} WHERE id = $1`, [t.versionId]), set).toBe(E);
    expect(await asApp("UPDATE week_versions SET state = 'draft' WHERE id = $1", [t.versionId])).toBe(E);
    expect(await asApp("UPDATE week_versions SET state = 'in_review' WHERE id = $1", [t.versionId])).toBe(E);
  });
  it('arquivada: não volta a published nem muda conteúdo', async () => {
    const t = await tree('archived');
    expect(await asApp("UPDATE week_versions SET state = 'published' WHERE id = $1", [t.versionId])).toBe('WEEK_VERSION_IMMUTABLE');
    expect(await asApp("UPDATE week_versions SET intent = 'deload' WHERE id = $1", [t.versionId])).toBe('WEEK_VERSION_IMMUTABLE');
  });
  it('passam: published para archived, delivered_at, revision e updated_at', async () => {
    const t = await tree('published');
    expect(await asApp('UPDATE week_versions SET delivered_at = now() WHERE id = $1', [t.versionId])).toBe('ok');
    expect(await asApp('UPDATE week_versions SET revision = revision + 1 WHERE id = $1', [t.versionId])).toBe('ok');
    expect(await asApp('UPDATE week_versions SET updated_at = now() WHERE id = $1', [t.versionId])).toBe('ok');
    expect(await asApp("UPDATE week_versions SET state = 'archived' WHERE id = $1", [t.versionId])).toBe('ok');
  });
  it('rascunho: conteúdo livre e a publicação passam', async () => {
    const t = await tree('draft');
    expect(await asApp("UPDATE week_versions SET intent = 'deload', phase = 'deload' WHERE id = $1", [t.versionId])).toBe('ok');
    expect(await asApp("UPDATE week_versions SET state = 'in_review' WHERE id = $1", [t.versionId])).toBe('ok');
  });
  it('apagar o pedido de IA de uma versão publicada continua solto (ON DELETE SET NULL não é barrado)', async () => {
    const t = await tree('published');
    const req = (await admin.query("INSERT INTO ai_requests (tenant_id, kind, requested_by, athlete_id, status, reserved_micro, period) VALUES ($1, 'week', $2, $3, 'failed', 0, '2000-01') RETURNING id", [A.tenantId, A.coachId, A.athleteId])).rows[0].id as string;
    await admin.query('UPDATE week_versions SET ai_request_id = $2 WHERE id = $1', [t.versionId, req]);
    await admin.query('DELETE FROM ai_requests WHERE id = $1', [req]);
    expect((await admin.query('SELECT ai_request_id FROM week_versions WHERE id = $1', [t.versionId])).rows[0].ai_request_id).toBeNull();
  });
});
