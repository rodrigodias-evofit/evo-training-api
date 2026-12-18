/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Mundo dos testes da HIST-ET-023: duas equipes do seed, a API inteira, armazenamento em disco numa pasta temporária e relógio ajustável.
import type { INestApplication } from '@nestjs/common';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { PhotoUploadLimiter } from '../../src/modules/media/api/photo-upload.interceptor.js';
import { Clock } from '../../src/platform/clock/index.js';
import { BossService } from '../../src/platform/queue/index.js';
import { OBJECT_STORE, type ObjectStore } from '../../src/platform/storage/index.js';
import { SyncRateLimiter } from '../../src/platform/sync/index.js';
import { api, baseUrl, createTestApp, uniqueIp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { grantConsent, seedFull, type TeamSeed } from '../support/seed-full.js';
import { jpegWithMetadata } from './images.js';

/** Relógio da API: o teste avança `offsetMs` (por exemplo, 301 s para o link vencer). */
export class TestClock extends Clock {
  offsetMs = 0;
  now(): Date { return new Date(Date.now() + this.offsetMs); }
}

export interface MediaWorld {
  td: TestDatabase; admin: pg.Client; app: INestApplication; A: TeamSeed; B: TeamSeed; clock: TestClock; storageDir: string;
  store: ObjectStore; boss: BossService; close(): Promise<void>;
}

export async function buildMediaWorld(label: string, opts: { overrides?: Array<[unknown, unknown]> } = {}): Promise<MediaWorld> {
  const storageDir = await mkdtemp(join(tmpdir(), 'evo-media-'));
  process.env.STORAGE_DIR = storageDir;
  const td = await createTestDatabase(label);
  const admin = await connect(td.adminUrl);
  const { teamA: A, teamB: B } = await seedFull(td.adminUrl);
  const clock = new TestClock();
  const app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl, overrides: [[Clock, clock], ...(opts.overrides ?? [])] });
  return {
    td, admin, app, A, B, clock, storageDir, store: app.get(OBJECT_STORE), boss: app.get(BossService),
    close: async () => { await app.close(); await admin.end(); await td.drop(); await rm(storageDir, { recursive: true, force: true }); },
  };
}

/** Rota 88 em multipart. `file: null` manda só os campos. */
export async function upload(w: MediaWorld, token: string, file: Buffer | null, fields: Record<string, string> = { purpose: 'meal' }, type = 'image/jpeg') {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  if (file) fd.append('file', new Blob([new Uint8Array(file)], { type }), 'foto.jpg');
  const r = await fetch(`${baseUrl(w.app)}/v1/athletes/me/photos`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'x-forwarded-for': uniqueIp() }, body: fd });
  const text = await r.text();
  let body: any = null;
  try { body = JSON.parse(text); } catch { body = null; }
  return { status: r.status, body, text };
}

/** Sobe uma foto de refeição do aluno e devolve o id. */
export async function uploadMeal(w: MediaWorld, token: string = w.A.tokens.athlete): Promise<string> {
  freeUploads(w);
  const r = await upload(w, token, await jpegWithMetadata());
  if (r.status !== 201) throw new Error(`upload respondeu ${r.status}: ${r.text.slice(0, 200)}`);
  return r.body.id as string;
}

export const link = (w: MediaWorld, token: string, photoId: string) => api<any>(w.app, 'GET', `/v1/photos/${photoId}/link`, { token });

/** Abre a URL do link sem `Authorization`. */
export async function openUrl(w: MediaWorld, url: string, headers: Record<string, string> = {}) {
  const r = await fetch(`${baseUrl(w.app)}${url}`, { headers: { 'x-forwarded-for': uniqueIp(), ...headers } });
  const bytes = Buffer.from(await r.arrayBuffer());
  let body: any = null;
  try { body = JSON.parse(bytes.toString('utf8')); } catch { body = null; }
  return { status: r.status, headers: r.headers, bytes, body };
}

export const freeUploads = (w: MediaWorld): void => { (w.app.get(PhotoUploadLimiter) as unknown as { hits: Map<string, number[]> }).hits.clear(); };
export const freeSync = (w: MediaWorld): void => { (w.app.get(SyncRateLimiter) as unknown as { hits: Map<string, number[]> }).hits.clear(); };

/** Concede (a) `health` ao aluno: com a (f) do seed, o treinador vinculado passa a ler. */
export const grantHealth = (w: MediaWorld, t: TeamSeed = w.A): Promise<void> => grantConsent(w.admin, t.tenantId, t.athleteId, 'health');

/** Decisão do aluno pela rota 39 (caminho real, com o despacho de revogação). */
export const decide = (w: MediaWorld, token: string, kind: string, decision: 'granted' | 'revoked', opts: { eraseData?: boolean; textVersion?: number } = {}) =>
  api<any>(w.app, 'POST', '/v1/athletes/me/consents', { token, body: { kind, textVersion: opts.textVersion ?? 2, decision, ...(opts.eraseData === undefined ? {} : { eraseData: opts.eraseData }) } });

export const photoRow = async (w: MediaWorld, id: string): Promise<{ status: string; storage_key: string } | undefined> =>
  (await w.admin.query('SELECT status, storage_key FROM photos WHERE id = $1', [id])).rows[0];

export const count = async (w: MediaWorld, sql: string, args: unknown[] = []): Promise<number> => Number((await w.admin.query(sql, args)).rows[0].n);

/** Roda a fila `media.purge` até esvaziar. */
export const drainPurge = (w: MediaWorld) => w.boss.drain('media.purge');

export const syncBatch = (w: MediaWorld, ops: unknown[], token: string = w.A.tokens.athlete) => {
  freeSync(w);
  return api<any>(w.app, 'POST', '/v1/sync/batch', { token, body: { ops } });
};
let seq = 1000;
export const mealOp = (id: string, data: Record<string, unknown> | null, over: { rev?: number; deleted?: boolean } = {}) => ({
  seq: seq++, entity: 'meal', id, rev: over.rev ?? 1, deleted: over.deleted ?? false,
  data: data === null ? {} : { eatenAt: '2026-11-04T12:30:00.000Z', kind: 'lunch', description: 'Arroz, feijão e salada', kcal: 650, proteinG: 32.25, carbsG: 80, fatG: 18, photoId: null, ...data },
});

/** Linha de foto inserida por SQL (como evo_migrator), com idade em minutos e, se pedido, um objeto no armazenamento. */
export async function insertPhoto(
  w: MediaWorld, o: { status: 'pending' | 'active' | 'deleting'; ageMinutes?: number; purpose?: 'meal' | 'album'; withObject?: boolean; athleteId?: string; tenantId?: string },
): Promise<{ id: string; key: string }> {
  const { randomUUID } = await import('node:crypto');
  const id = randomUUID();
  const tenantId = o.tenantId ?? w.A.tenantId;
  const key = `${tenantId}/photos/${id}.bin`;
  const age = `${o.ageMinutes ?? 0} minutes`;
  const album = o.purpose === 'album';
  await w.admin.query(
    `INSERT INTO photos (id, tenant_id, athlete_id, purpose, angle, taken_on, storage_key, bytes, width, height, sha256, dek_wrapped, nonce, key_version, status, created_at, deleted_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 10, 10, 10, $8, $9, $10, 1, $11, now() - $12::interval, CASE WHEN $11 = 'deleting' THEN now() - $12::interval END)`,
    [id, tenantId, o.athleteId ?? w.A.athleteId, o.purpose ?? 'meal', album ? 'front' : null, album ? '2027-01-04' : null, key,
      Buffer.alloc(32, 1), Buffer.alloc(60, 2), Buffer.alloc(12, 3), o.status, age],
  );
  if (o.withObject) await w.store.put(key, Buffer.from('objeto cifrado de exemplo'), { contentType: 'application/octet-stream' });
  return { id, key };
}
