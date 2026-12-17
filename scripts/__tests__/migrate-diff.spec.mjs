import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { evaluate, parseDiff } from '../migrate-diff-check.mjs';

const script = new URL('../migrate-diff-check.mjs', import.meta.url).pathname;
const fx = (n) => new URL(`./fixtures/migrate-diff/${n}`, import.meta.url).pathname;
const run = (diff, allow) => spawnSync(process.execPath, [script, '--diff-file', fx(diff), '--allow', fx(allow)], { encoding: 'utf8' });

describe('migrate-diff-check', () => {
  it('(a) diff vazio com lista vazia passa', () => {
    const r = run('empty.sql', 'allow-empty.json');
    expect(r.status, r.stderr).toBe(0);
  });
  it('(b) diferença fora da lista reprova citando o nome', () => {
    const r = run('extra.sql', 'allow-empty.json');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('ix_fora_da_lista');
  });
  it('diferença que está na lista passa', () => {
    expect(run('extra.sql', 'allow-extra.json').status).toBe(0);
  });
  it('entrada da lista que não aparece mais no diff reprova', () => {
    const r = run('empty.sql', 'allow-stale.json');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('ix_velho');
  });
  it('parseDiff extrai nomes de índice e de restrição', () => {
    const d = parseDiff('CREATE UNIQUE INDEX "a_ix" ON "t"("c");\nALTER TABLE "t" ADD CONSTRAINT "t_fk" FOREIGN KEY ("c") REFERENCES "u"("id");');
    expect(d.map((x) => x.name)).toEqual(['a_ix', 't_fk']);
  });
  it('a lista real do repositório só tem diferenças justificadas, uma entrada por nome', async () => {
    const { readFileSync } = await import('node:fs');
    const real = JSON.parse(readFileSync(new URL('../migrate-diff.allow.json', import.meta.url), 'utf8'));
    expect(real.allowed.map((a) => a.name)).toEqual(['week_versions_ai_fkey']);
    expect(real.allowed.every((a) => typeof a.reason === 'string' && a.reason.length > 20)).toBe(true);
    expect(evaluate('-- This is an empty migration.\n', { allowed: [] })).toEqual([]);
  });
});
