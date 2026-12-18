// Auditoria final (abuso): teto de fotos vivas por aluno e finalidade (200 de álbum, 2000 de refeição), conferido na transação do insertPending.
// No teto, o envio seguinte recebe 409 PHOTO_LIMIT_REACHED e nada é guardado; apagar uma foto libera a vaga.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PHOTO_CAPS } from '../../src/modules/media/domain/photo-policy.js';
import { api } from '../support/app.js';
import { gradientJpeg } from '../support/fake-image.js';
import { athlete, type Person } from '../body/album/support.js';
import { jpegWithMetadata } from './images.js';
import { buildMediaWorld, count, freeUploads, upload, type MediaWorld } from './support.js';

let w: MediaWorld;
beforeAll(async () => {
  w = await buildMediaWorld('photo_limit');
}, 120_000);
afterAll(async () => { await w?.close(); });

/** `n` fotos `active` (ou no estado pedido) do aluno, por SQL (como evo_migrator), sem objeto no armazenamento. */
async function fill(p: { id: string; tenantId: string }, purpose: 'meal' | 'album', n: number, status: 'active' | 'pending' | 'deleting' = 'active'): Promise<void> {
  await w.admin.query(
    `INSERT INTO photos (id, tenant_id, athlete_id, purpose, angle, taken_on, storage_key, bytes, width, height, sha256, dek_wrapped, nonce, key_version, status, deleted_at)
     SELECT g.id, $1::uuid, $2::uuid, $3::text, CASE WHEN $3::text = 'album' THEN 'front' END, CASE WHEN $3::text = 'album' THEN DATE '2027-01-04' END,
            $1::text || '/photos/' || g.id::text || '.bin', 10, 10, 10, $4, $5, $6, 1, $7::text, CASE WHEN $7::text = 'deleting' THEN now() END
       FROM (SELECT gen_random_uuid() AS id FROM generate_series(1, $8::int)) g`,
    [p.tenantId, p.id, purpose, Buffer.alloc(32, 1), Buffer.alloc(60, 2), Buffer.alloc(12, 3), status, n],
  );
}
const live = (athleteId: string, purpose: string) =>
  count(w, `SELECT count(*)::int AS n FROM photos WHERE athlete_id = $1 AND purpose = $2 AND status IN ('pending', 'active')`, [athleteId, purpose]);
const sendMeal = async (token: string) => { freeUploads(w); return upload(w, token, await jpegWithMetadata()); };
const sendAlbum = async (token: string) => {
  freeUploads(w);
  return upload(w, token, await gradientJpeg(640, 480), { purpose: 'album', angle: 'front', takenOn: '2026-12-01' });
};

describe('teto de fotos por aluno e finalidade', () => {
  it('os números do teto são 200 de álbum e 2000 de refeição', () => {
    expect(PHOTO_CAPS).toEqual({ album: 200, meal: 2000 });
  });

  it('refeição: a foto 2000 entra; a 2001 recebe 409 PHOTO_LIMIT_REACHED e nada é guardado; apagar uma libera a vaga', async () => {
    const me = { id: w.A.athleteId, tenantId: w.A.tenantId };
    await fill(me, 'meal', PHOTO_CAPS.meal - 2 - (await live(me.id, 'meal')));
    await fill(me, 'meal', 5, 'deleting'); // foto em apagamento não conta
    const last = await sendMeal(w.A.tokens.athlete);
    expect(last.status, last.text).toBe(201);
    const pending = await sendMeal(w.A.tokens.athlete);
    expect(pending.status, pending.text).toBe(201);
    expect(await live(me.id, 'meal')).toBe(PHOTO_CAPS.meal);

    const over = await sendMeal(w.A.tokens.athlete);
    expect([over.status, over.body?.error?.code, over.body?.error?.details]).toEqual([409, 'PHOTO_LIMIT_REACHED', [{ purpose: 'meal', limit: 2000 }]]);
    expect(await live(me.id, 'meal')).toBe(PHOTO_CAPS.meal);

    // a foto de álbum tem teto próprio: o teto da refeição não a bloqueia (sem a autorização album, a recusa é a da autorização)
    const album = await sendAlbum(w.A.tokens.athlete);
    expect(album.body?.error?.code).not.toBe('PHOTO_LIMIT_REACHED');

    expect((await api(w.app, 'DELETE', `/v1/photos/${last.body.id}`, { token: w.A.tokens.athlete })).status).toBe(204);
    const again = await sendMeal(w.A.tokens.athlete);
    expect(again.status, again.text).toBe(201);
    expect(await live(me.id, 'meal')).toBe(PHOTO_CAPS.meal);

    // o aluno da outra equipe não é afetado
    expect((await sendMeal(w.B.tokens.athlete)).status).toBe(201);
  });

  it('álbum: com 200 fotos vivas (ativas e pendentes), a seguinte recebe 409; apagar uma libera', async () => {
    const p: Person = await athlete(w, { consents: ['album'] });
    const me = { id: p.id, tenantId: p.t.tenantId };
    await fill(me, 'album', PHOTO_CAPS.album - 1);
    await fill(me, 'album', 1, 'pending'); // pendente conta
    const over = await sendAlbum(p.token);
    expect([over.status, over.body?.error?.code, over.body?.error?.details]).toEqual([409, 'PHOTO_LIMIT_REACHED', [{ purpose: 'album', limit: 200 }]]);
    expect(await live(p.id, 'album')).toBe(PHOTO_CAPS.album);

    const one = (await w.admin.query(`SELECT id FROM photos WHERE athlete_id = $1 AND purpose = 'album' AND status = 'active' LIMIT 1`, [p.id])).rows[0].id as string;
    expect((await api(w.app, 'DELETE', `/v1/photos/${one}`, { token: p.token })).status).toBe(204);
    const ok = await sendAlbum(p.token);
    expect(ok.status, ok.text).toBe(201);
    expect(await live(p.id, 'album')).toBe(PHOTO_CAPS.album);
  });

  it('envios simultâneos não passam do teto (a trava por aluno e finalidade serializa a conta)', async () => {
    const p: Person = await athlete(w, { consents: ['album'] });
    await fill({ id: p.id, tenantId: p.t.tenantId }, 'album', PHOTO_CAPS.album - 2);
    const jpeg = await gradientJpeg(640, 480);
    freeUploads(w);
    const rs = await Promise.all(Array.from({ length: 6 }, () => upload(w, p.token, jpeg, { purpose: 'album', angle: 'front', takenOn: '2026-12-01' })));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(2);
    for (const r of rs) if (r.status !== 201) expect([r.status, r.body?.error?.code]).toEqual([409, 'PHOTO_LIMIT_REACHED']);
    expect(await live(p.id, 'album')).toBe(PHOTO_CAPS.album);
  });
});
