// Auditoria final (v0.7.0): rotação da chave mestra. keys:rewrap embrulha de novo só as DEKs de fotos e exportações, sem decifrar o conteúdo.
// Migração 031: o mesmo comando cifra de novo, com a versão atual, o texto livre de saúde (que não tem DEK).
import type { INestApplication } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { commands } from '../../src/cli/commands.js';
import { rewrapKeys } from '../../src/cli/keys-rewrap.js';
import { ENV } from '../../src/platform/config/config.module.js';
import { healthTextRing, open, openText, seal, sealText, textKeyVersion, type KeyRing } from '../../src/platform/crypto/index.js';
import { createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let A: TeamSeed;
let B: TeamSeed;

beforeAll(async () => {
  td = await createTestDatabase('rewrap');
  admin = await connect(td.adminUrl);
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl });
  // As fotos da semente têm DEK de mentira (nenhuma chave a abre). Aqui elas contam como já atuais, para o teste medir só as suas.
  await admin.query('UPDATE photos SET key_version = 2');
  // O texto de saúde da semente está cifrado com a chave do ambiente, fora dos anéis deste teste: sai, para o teste medir só o seu.
  await admin.query('UPDATE injuries SET note_enc = NULL; UPDATE pain_alerts SET note_enc = NULL; UPDATE workout_sessions SET note_enc = NULL; UPDATE meals SET description_enc = NULL; UPDATE meal_analyses SET foods_enc = NULL');
});
afterAll(async () => {
  await app?.close();
  await admin?.end();
  await td?.drop();
});

const k1 = randomBytes(32);
const k2 = randomBytes(32);
const ring1: KeyRing = { current: 1, keys: new Map([[1, k1]]) };
const ring2: KeyRing = { current: 2, keys: new Map([[1, k1], [2, k2]]) };

async function insertPhoto(t: TeamSeed, plain: Buffer, ring: KeyRing) {
  const id = randomUUID();
  const b = seal(plain, id, ring);
  await admin.query(
    `INSERT INTO photos (id, tenant_id, athlete_id, purpose, storage_key, bytes, width, height, sha256, dek_wrapped, nonce, key_version, status)
     VALUES ($1, $2, $3, 'meal', $4, $5, 10, 10, $6, $7, $8, $9, 'active')`,
    [id, t.tenantId, t.athleteId, `teste/${id}`, b.ciphertext.length, createHash('sha256').update(b.ciphertext).digest(), b.dekWrapped, b.nonce, b.keyVersion],
  );
  return { id, ...b };
}
async function insertExport(t: TeamSeed, plain: Buffer, ring: KeyRing) {
  const id = randomUUID();
  const b = seal(plain, id, ring);
  await admin.query(
    `INSERT INTO export_requests (id, tenant_id, user_id, status, storage_key, bytes, sha256, dek_wrapped, nonce, key_version, expires_at)
     VALUES ($1, $2, $3, 'ready', $4, $5, $6, $7, $8, $9, now() + interval '1 day')`,
    [id, t.tenantId, t.athleteId, `teste/${id}`, b.ciphertext.length, createHash('sha256').update(b.ciphertext).digest(), b.dekWrapped, b.nonce, b.keyVersion],
  );
  return { id, ...b };
}
const stored = async (table: 'photos' | 'export_requests', id: string) =>
  (await admin.query(`SELECT dek_wrapped, nonce, key_version FROM ${table} WHERE id = $1`, [id])).rows[0] as { dek_wrapped: Buffer; nonce: Buffer; key_version: number };

describe('keys:rewrap', () => {
  it('passa as DEKs da versão 1 para a 2 nas duas equipes; o texto cifrado não muda e abre sem a chave 1', async () => {
    const plain = randomBytes(1500);
    const pa = await insertPhoto(A, plain, ring1);
    const pb = await insertPhoto(B, plain, ring1);
    const ea = await insertExport(A, plain, ring1);
    const r = await rewrapKeys(app, ring2);
    expect(r).toEqual({ photos: 2, exports: 1, healthText: 0, failed: 0, version: 2 });
    const only2: KeyRing = { current: 2, keys: new Map([[2, k2]]) };
    for (const [table, x] of [['photos', pa], ['photos', pb], ['export_requests', ea]] as const) {
      const row = await stored(table, x.id);
      expect(row.key_version).toBe(2);
      expect(Buffer.from(row.nonce).equals(x.nonce)).toBe(true); // o nonce do arquivo é o mesmo: o arquivo não foi cifrado de novo
      expect(open({ ciphertext: x.ciphertext, nonce: row.nonce, dekWrapped: row.dek_wrapped, keyVersion: row.key_version }, x.id, only2).equals(plain)).toBe(true);
    }
    // Segunda rodada: nada a fazer.
    expect(await rewrapKeys(app, ring2)).toEqual({ photos: 0, exports: 0, healthText: 0, failed: 0, version: 2 });
  });

  it('texto de saúde: cifra de novo da versão 1 para a 2 nas duas equipes; abre só com a chave 2; o texto é o mesmo; segunda rodada não muda nada', async () => {
    const ref = (t: TeamSeed, id: string) => ({ table: 'pain_alerts' as const, column: 'note', tenantId: t.tenantId, id });
    const put = async (t: TeamSeed, text: string) => {
      const id = t.ids.painAlertId!;
      await admin.query('UPDATE pain_alerts SET note_enc = $2 WHERE id = $1', [id, sealText(text, ref(t, id), healthTextRing(ring1))]);
      return id;
    };
    const ia = await put(A, 'Dor no joelho, equipe A');
    const ib = await put(B, 'Dor no ombro, equipe B');
    const r = await rewrapKeys(app, ring2);
    expect(r).toEqual({ photos: 0, exports: 0, healthText: 2, failed: 0, version: 2 });
    const only2 = healthTextRing({ current: 2, keys: new Map([[2, k2]]) });
    for (const [t, id, text] of [[A, ia, 'Dor no joelho, equipe A'], [B, ib, 'Dor no ombro, equipe B']] as const) {
      const enc = (await admin.query('SELECT note_enc FROM pain_alerts WHERE id = $1', [id])).rows[0].note_enc as Buffer;
      expect(textKeyVersion(enc)).toBe(2);
      expect(openText(enc, ref(t, id), only2)).toBe(text);
      expect(() => openText(enc, ref(t, id), healthTextRing(ring1))).toThrow();
    }
    expect(await rewrapKeys(app, ring2)).toEqual({ photos: 0, exports: 0, healthText: 0, failed: 0, version: 2 });
    await admin.query('UPDATE pain_alerts SET note_enc = NULL WHERE id = ANY($1)', [[ia, ib]]);
  });

  it('o comando está na lista; chave gravada numa versão fora do anel conta como falha, sai com 1 e fica como está; as outras seguem', async () => {
    const cmd = commands.find((c) => c.name === 'keys:rewrap')!;
    expect(cmd.role).toBe('app');
    const lost = await insertPhoto(A, Buffer.from('versao perdida'), { current: 5, keys: new Map([[5, randomBytes(32)]]) });
    const fine = await insertPhoto(A, Buffer.from('versao 1'), ring1);
    const env = { PHOTO_MASTER_KEY: k2.toString('base64'), PHOTO_MASTER_KEY_VERSION: 2, PHOTO_MASTER_KEYS_OLD: `1:${k1.toString('base64')}` };
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const code = await cmd.run([], { get: (t: unknown) => (t === ENV ? env : app.get(t as never)) } as never);
      expect(code).toBe(1);
      expect(String(err.mock.calls[0]?.[0])).toContain('1 chaves ou textos de saúde não abriram');
    } finally {
      err.mockRestore();
      log.mockRestore();
    }
    expect((await stored('photos', lost.id)).key_version).toBe(5);
    expect((await stored('photos', fine.id)).key_version).toBe(2);
    await admin.query('DELETE FROM photos WHERE id = $1', [lost.id]);
  });
});
