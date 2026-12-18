// HIST-ET-023, critério 3 (parte do armazenamento): o arquivo guardado é só texto cifrado; a linha guarda nonce, DEK embrulhada (60 bytes) e versão.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { processImage } from '../../src/modules/media/app/photo-pipeline.js';
import { jpegWithMetadata } from './images.js';
import { buildMediaWorld, freeUploads, upload, type MediaWorld } from './support.js';

let w: MediaWorld;
beforeAll(async () => { w = await buildMediaWorld('photo_crypto'); }, 120_000);
afterAll(async () => { await w?.close(); });

describe('foto cifrada no armazenamento', () => {
  it('o arquivo no disco não começa com FFD8FF, não contém os primeiros 64 bytes do JPEG e a linha tem a DEK embrulhada de 60 bytes', async () => {
    const input = await jpegWithMetadata();
    freeUploads(w);
    const up = await upload(w, w.A.tokens.athlete, input);
    expect(up.status).toBe(201);
    const row = (await w.admin.query('SELECT storage_key, dek_wrapped, nonce, key_version, sha256, status, bytes FROM photos WHERE id = $1', [up.body.id])).rows[0];
    expect(row.storage_key).toBe(`${w.A.tenantId}/photos/${up.body.id}.bin`);
    expect([row.dek_wrapped.length, row.nonce.length, row.key_version, row.sha256.length, row.status]).toEqual([60, 12, 1, 32, 'active']);
    const onDisk = await readFile(join(w.storageDir, row.storage_key));
    const jpeg = (await processImage(input)).jpeg;
    expect(row.bytes).toBe(jpeg.length);
    expect(onDisk.subarray(0, 3).toString('hex')).not.toBe('ffd8ff');
    expect(onDisk.includes(jpeg.subarray(0, 64))).toBe(false);
    expect(onDisk.length).toBe(jpeg.length + 16); // texto cifrado mais a etiqueta do GCM
  });
});
