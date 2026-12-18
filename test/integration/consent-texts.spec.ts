// Critério 9 (texto): o que está no banco é igual ao JSON de seed, com o SHA-256 certo.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';

let td: TestDatabase;
let admin: pg.Client;
beforeAll(async () => {
  td = await createTestDatabase('consent');
  admin = await connect(td.adminUrl);
});
afterAll(async () => {
  await admin?.end();
  await td?.drop();
});

type Seed = { texts: Array<{ kind: string; version: number; body: string }> };
const seedV1 = JSON.parse(readFileSync(new URL('../../prisma/seed/consent-texts.v1.json', import.meta.url), 'utf8')) as Seed;
const seedV2 = JSON.parse(readFileSync(new URL('../../prisma/seed/consent-texts.v2.json', import.meta.url), 'utf8')) as Seed;
const seed = { texts: [...seedV1.texts, ...seedV2.texts] };

describe('consent_texts', () => {
  it('o JSON v1 tem terms, privacy e as seis autorizações na versão 1', () => {
    expect(seedV1.texts.map((t) => `${t.kind}:${t.version}`)).toEqual(['terms:1', 'privacy:1', 'health:1', 'health_diary:1', 'meal_ai:1', 'album:1', 'album_coach:1', 'bodyfat:1']);
  });
  it('o JSON v2 (aviso versão 2) tem privacy e as seis autorizações na versão 2, sem terms', () => {
    expect(seedV2.texts.map((t) => `${t.kind}:${t.version}`)).toEqual(['privacy:2', 'health:2', 'health_diary:2', 'meal_ai:2', 'album:2', 'album_coach:2', 'bodyfat:2']);
    expect(seedV2.texts.find((t) => t.kind === 'privacy')!.body).toMatch(/^Aviso de privacidade do Evo-Training, versão 2\..*O que mudou da versão 1 para a 2: /);
  });
  it.each(seed.texts.map((t) => [t.kind, t] as const))('%s: body_pt e body_sha256 iguais ao JSON', async (_k, t) => {
    const r = await admin.query('SELECT body_pt, body_sha256 FROM consent_texts WHERE kind = $1 AND version = $2', [t.kind, t.version]);
    expect(r.rowCount).toBe(1);
    expect(r.rows[0].body_pt).toBe(t.body);
    expect(Buffer.from(r.rows[0].body_sha256).equals(createHash('sha256').update(t.body, 'utf8').digest())).toBe(true);
  });
  it('só existem esses quinze textos e o app só lê', async () => {
    expect((await admin.query('SELECT count(*)::int AS n FROM consent_texts')).rows[0].n).toBe(15);
    const c = await connect(td.appUrl);
    try {
      expect((await c.query('SELECT 1 FROM consent_texts')).rowCount).toBe(15);
      await expect(c.query(`UPDATE consent_texts SET body_pt = 'x'`)).rejects.toThrow(/permission denied/);
    } finally {
      await c.end();
    }
  });
});
