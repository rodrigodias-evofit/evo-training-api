// HIST-ET-023, critério 21 (a), (b) e (d): a varredura `media.photos` apaga `pending` e `deleting` velhos e manda foto de refeição sem refeição para `deleting`.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SweepRunner } from '../../src/platform/queue/index.js';
import { buildMediaWorld, drainPurge, insertPhoto, photoRow, type MediaWorld } from './support.js';

let w: MediaWorld;
beforeAll(async () => { w = await buildMediaWorld('photo_sweep'); }, 120_000);
afterAll(async () => { await w?.close(); });

describe('varredura de fotos', () => {
  it('pending de 61 min some com o objeto; de 59 min fica. deleting de 61 min some; de 30 min fica', async () => {
    const oldPending = await insertPhoto(w, { status: 'pending', ageMinutes: 61, withObject: true });
    const newPending = await insertPhoto(w, { status: 'pending', ageMinutes: 59, withObject: true });
    const oldDeleting = await insertPhoto(w, { status: 'deleting', ageMinutes: 61, withObject: true });
    const newDeleting = await insertPhoto(w, { status: 'deleting', ageMinutes: 30, withObject: true });
    const r = await w.app.get(SweepRunner).runAll();
    expect(r.failed).toBe(0);
    expect([await photoRow(w, oldPending.id), await w.store.exists(oldPending.key)]).toEqual([undefined, false]);
    expect([(await photoRow(w, newPending.id))?.status, await w.store.exists(newPending.key)]).toEqual(['pending', true]);
    expect([await photoRow(w, oldDeleting.id), await w.store.exists(oldDeleting.key)]).toEqual([undefined, false]);
    expect((await photoRow(w, newDeleting.id))?.status).toBe('deleting');
  });

  it('foto de refeição active sem refeição: 8 dias vai para deleting e some pela fila; 6 dias fica; com refeição fica; de álbum fica', async () => {
    const old = await insertPhoto(w, { status: 'active', ageMinutes: 8 * 24 * 60, withObject: true });
    const young = await insertPhoto(w, { status: 'active', ageMinutes: 6 * 24 * 60 });
    const album = await insertPhoto(w, { status: 'active', ageMinutes: 8 * 24 * 60, purpose: 'album' });
    await w.admin.query(`UPDATE photos SET created_at = now() - interval '30 days' WHERE id = $1`, [w.A.ids.photoId]); // a do seed tem refeição
    await w.app.get(SweepRunner).runAll();
    expect((await photoRow(w, old.id))?.status).toBe('deleting');
    expect((await photoRow(w, young.id))?.status).toBe('active');
    expect((await photoRow(w, album.id))?.status).toBe('active');
    expect((await photoRow(w, w.A.ids.photoId!))?.status).toBe('active');
    await drainPurge(w);
    expect([await photoRow(w, old.id), await w.store.exists(old.key)]).toEqual([undefined, false]);
  });
});
