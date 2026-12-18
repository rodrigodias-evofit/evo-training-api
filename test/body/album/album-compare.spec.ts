// HIST-ET-026, critério 4: comparação lado a lado (rota 94). Só datas válidas: duas fotos ativas do álbum do próprio aluno, diferentes e do mesmo
// ângulo; cada lado com link de 300 s e a medida mais recente do dia da foto, ou null sem medida ou sem (f).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildMediaWorld, drainPurge, insertPhoto, openUrl, uploadMeal, type MediaWorld } from '../../media/support.js';
import { albumPhoto, athlete, compareAlbum, deleteAlbum, ensureMeasurementsTable, errOf, grant, insertMeasurement } from './support.js';

let w: MediaWorld;
beforeAll(async () => {
  w = await buildMediaWorld('album_compare');
  await ensureMeasurementsTable(w);
}, 120_000);
afterAll(async () => { await w?.close(); });

describe('comparação (critério 4)', () => {
  it('duas fotos de frente de datas diferentes: 200, dois links de 300 s e a medida mais recente de cada dia (ou null)', async () => {
    const p = await athlete(w, { consents: ['album', 'health_diary'] });
    const a = await albumPhoto(w, p, 'front', '2026-10-01');
    const b = await albumPhoto(w, p, 'front', '2026-11-20');
    await insertMeasurement(w, p, '2026-10-01', 80.5, '2026-10-01T08:00:00Z', 90);
    const latest = await insertMeasurement(w, p, '2026-10-01', 79.9, '2026-10-01T20:00:00Z', 89.5);
    await insertMeasurement(w, p, '2026-10-02', 70, '2026-10-03T08:00:00Z'); // outro dia: não entra
    const t0 = Date.now();
    const r = await compareAlbum(w, p.token, a, b);
    expect(r.status).toBe(200);
    expect(r.body.a).toMatchObject({ photoId: a, takenOn: '2026-10-01', angle: 'front' });
    expect(r.body.b).toMatchObject({ photoId: b, takenOn: '2026-11-20', angle: 'front', measurements: null });
    expect(r.body.a.measurements).toMatchObject({ id: latest, measuredOn: '2026-10-01', weightKg: 79.9, waistCm: 89.5, hipCm: null, rev: 1 });
    for (const side of [r.body.a, r.body.b]) {
      const ttl = (Date.parse(side.link.expiresAt) - t0) / 1000;
      expect(ttl).toBeGreaterThan(295);
      expect(ttl).toBeLessThanOrEqual(301);
      const img = await openUrl(w, side.link.url);
      expect([img.status, img.headers.get('content-type')]).toEqual([200, 'image/jpeg']);
    }
    // sem (f) em vigor: as fotos continuam, as medidas não aparecem
    await grant(w, p, 'health_diary', 'revoked');
    const noDiary = await compareAlbum(w, p.token, a, b);
    expect([noDiary.status, noDiary.body.a.measurements, noDiary.body.b.measurements]).toEqual([200, null, null]);
  });

  it('mesma foto duas vezes e ângulos diferentes: 422 COMPARE_INVALID com a mensagem da tela', async () => {
    const p = await athlete(w);
    const front = await albumPhoto(w, p, 'front', '2026-10-01');
    const side = await albumPhoto(w, p, 'side', '2026-11-01');
    for (const r of [await compareAlbum(w, p.token, front, front), await compareAlbum(w, p.token, front, side), await compareAlbum(w, p.token, front, front.toUpperCase())]) {
      expect([r.status, r.body.error.code, r.body.error.message]).toEqual([422, 'COMPARE_INVALID', 'Escolha duas fotos diferentes do mesmo ângulo.']);
    }
  });

  it('foto de outro aluno, de refeição, apagada, pendente ou inexistente: 404', async () => {
    const p = await athlete(w, { consents: ['album', 'health_diary'] });
    const other = await athlete(w);
    const mine = await albumPhoto(w, p, 'front', '2026-10-01');
    const gone = await albumPhoto(w, p, 'front', '2026-10-05');
    const theirs = await albumPhoto(w, other, 'front', '2026-10-01');
    const meal = await uploadMeal(w, p.token);
    const pending = (await insertPhoto(w, { status: 'pending', purpose: 'album', athleteId: p.id })).id;
    const deleting = (await insertPhoto(w, { status: 'deleting', purpose: 'album', athleteId: p.id })).id;
    expect((await deleteAlbum(w, p.token, [gone])).status).toBe(202);
    for (const x of [theirs, meal, gone, pending, deleting, '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b']) {
      expect(errOf(await compareAlbum(w, p.token, mine, x)), x).toEqual([404, 'NOT_FOUND', undefined]);
    }
    await drainPurge(w);
  });

  it('sem (c): CONSENT_REQUIRED; treinador: 403 (só o aluno usa a rota)', async () => {
    const p = await athlete(w, { consents: ['album', 'album_coach'] });
    const a = await albumPhoto(w, p, 'front', '2026-10-01');
    const b = await albumPhoto(w, p, 'front', '2026-10-08');
    expect((await compareAlbum(w, w.A.tokens.coach, a, b)).status).toBe(403);
    await grant(w, p, 'album', 'revoked');
    expect(errOf(await compareAlbum(w, p.token, a, b))).toEqual([403, 'CONSENT_REQUIRED', ['album']]);
  });
});
