/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-026 (parte do critério 9 sobre registro): nenhuma foto, id de foto, chave, sha256 ou data de foto do álbum entra no registro de log nem
// na meta da auditoria. Arquivo próprio: o registro capturado precisa ser o da primeira aplicação do processo de teste.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildAnalysisWorld, type AnalysisWorld } from '../../nutrition/analysis/support.js';
import { decide, drainPurge, link, openUrl } from '../../media/support.js';
import { albumPhoto, athlete, compareAlbum, deleteAlbum, listAlbum } from './support.js';

let lw: AnalysisWorld;
beforeAll(async () => { lw = await buildAnalysisWorld('album_log', { captureLogs: true }); }, 120_000);
afterAll(async () => { await lw?.close(); });

describe('a foto do álbum não entra em registro de log nem em meta de auditoria', () => {
  it('upload, lista, link, conteúdo, comparação, apagar e revogar com apagar: o log e a meta da auditoria não levam id, chave, sha256 nem data da foto', async () => {
    lw.logs.length = 0;
    const p = await athlete(lw, { consents: ['album', 'album_coach'] });
    const ids = [await albumPhoto(lw, p, 'front', '2026-10-07'), await albumPhoto(lw, p, 'front', '2026-09-13'), await albumPhoto(lw, p, 'back', '2026-08-19')];
    const rows = (await lw.admin.query(`SELECT id, storage_key, encode(sha256, 'hex') AS sha FROM photos WHERE id = ANY($1::uuid[])`, [ids])).rows;
    expect((await listAlbum(lw, p.token)).status).toBe(200);
    expect((await listAlbum(lw, lw.A.tokens.coach, p.id)).status).toBe(200);
    const l = await link(lw, lw.A.tokens.coach, ids[0]!);
    expect((await openUrl(lw, l.body.url)).status).toBe(200);
    expect((await compareAlbum(lw, p.token, ids[0]!, ids[1]!)).status).toBe(200);
    expect((await compareAlbum(lw, p.token, ids[0]!, ids[2]!)).status).toBe(422);
    expect((await deleteAlbum(lw, p.token, [ids[1]!])).status).toBe(202);
    expect((await decide(lw, p.token, 'album', 'revoked', { eraseData: true })).status).toBe(200);
    await drainPurge(lw);
    expect(lw.logs.length).toBeGreaterThan(5); // o registro estava ligado
    const needles = [
      ...rows.flatMap((r: any) => [r.id, r.id.replace(/-/g, ''), r.storage_key, r.sha]),
      '2026-10-07', '2026-09-13', '2026-08-19',
    ];
    const log = lw.logs.join('\n');
    expect(needles.filter((n) => log.includes(n))).toEqual([]);
    const meta = (await lw.admin.query(`SELECT action, meta::text AS meta FROM audit_log WHERE subject_user_id = $1 OR actor_user_id = $1`, [p.id])).rows;
    expect(meta.length).toBeGreaterThan(0);
    expect(meta.filter((m: any) => needles.some((n) => m.meta.includes(n)))).toEqual([]);
    expect(meta.filter((m: any) => m.action === 'access.photo_view').map((m: any) => JSON.parse(m.meta))).toEqual([{ purpose: 'album' }, { purpose: 'album' }, { purpose: 'album' }]);
  });
});
