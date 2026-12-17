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

const seed = JSON.parse(readFileSync(new URL('../../prisma/seed/consent-texts.v1.json', import.meta.url), 'utf8')) as {
  texts: Array<{ kind: string; version: number; body: string }>;
};

describe('consent_texts', () => {
  it('o JSON tem terms, privacy e as seis autorizações, todos na versão 1', () => {
    expect(seed.texts.map((t) => `${t.kind}:${t.version}`)).toEqual(['terms:1', 'privacy:1', 'health:1', 'health_diary:1', 'meal_ai:1', 'album:1', 'album_coach:1', 'bodyfat:1']);
  });
  it.each(seed.texts.map((t) => [t.kind, t] as const))('%s: body_pt e body_sha256 iguais ao JSON', async (_k, t) => {
    const r = await admin.query('SELECT body_pt, body_sha256 FROM consent_texts WHERE kind = $1 AND version = $2', [t.kind, t.version]);
    expect(r.rowCount).toBe(1);
    expect(r.rows[0].body_pt).toBe(t.body);
    expect(Buffer.from(r.rows[0].body_sha256).equals(createHash('sha256').update(t.body, 'utf8').digest())).toBe(true);
  });
  it('só existem esses oito textos e o app só lê', async () => {
    expect((await admin.query('SELECT count(*)::int AS n FROM consent_texts')).rows[0].n).toBe(8);
    const c = await connect(td.appUrl);
    try {
      expect((await c.query('SELECT 1 FROM consent_texts')).rowCount).toBe(8);
      await expect(c.query(`UPDATE consent_texts SET body_pt = 'x'`)).rejects.toThrow(/permission denied/);
    } finally {
      await c.end();
    }
  });
});
