// HIST-ET-018, passo 7: scripts/loadtest.mjs sync contra a API de teste (em processo) e o banco de teste.
import { spawn } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { baseUrl } from '../support/app.js';
import { buildTrainingWorld, count, type TrainingWorld } from './harness.js';

let w: TrainingWorld;
beforeAll(async () => { w = await buildTrainingWorld('loadtest'); });
afterAll(async () => { await w?.close(); });

const root = new URL('../..', import.meta.url).pathname;
/** O servidor roda neste processo: o script sai em outro, sem bloquear o laço de eventos. */
function run(args: string[], env: Record<string, string>): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['scripts/loadtest.mjs', ...args], { cwd: root, env: { ...process.env, ...env } });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => resolve({ code, out, err }));
  });
}

describe('scripts/loadtest.mjs sync', () => {
  it('envia 100 operações duas vezes: sai com 0, imprime { firstMs, secondMs, rowsInDb: 100 } e apaga o que criou', async () => {
    const teamsBefore = await count(w, 'SELECT count(*) AS n FROM teams');
    const r = await run(['sync'], { LOADTEST_API: baseUrl(w.app), MIGRATION_DATABASE_URL: w.td.adminUrl });
    expect(r.code, r.err).toBe(0);
    expect(r.err).toBe('');
    const out = JSON.parse(r.out.trim());
    expect(Object.keys(out)).toEqual(['firstMs', 'secondMs', 'rowsInDb']);
    expect(out.rowsInDb).toBe(100);
    expect(out.firstMs + out.secondMs).toBeLessThan(60_000);
    expect(await count(w, 'SELECT count(*) AS n FROM teams')).toBe(teamsBefore);
  });

  it('sai com 1 se a API recusar (token sem lote aceito) e com 2 sem cenário; recusa banco que não é de teste', async () => {
    const down = await run(['sync'], { LOADTEST_API: 'http://127.0.0.1:1', MIGRATION_DATABASE_URL: w.td.adminUrl });
    expect(down.code).not.toBe(0);
    expect((await run([], { MIGRATION_DATABASE_URL: w.td.adminUrl })).code).toBe(2);
    const prod = await run(['sync'], { MIGRATION_DATABASE_URL: w.td.adminUrl.replace(/\/[^/]+$/, '/producao') });
    expect([prod.code, prod.err]).toEqual([1, expect.stringContaining('banco recusado')]);
  });
});
