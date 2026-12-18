// HIST-ET-023, critérios 4, 5 e 16: link assinado de 300 s preso ao usuário, checagem de acesso a cada abertura, histórico de acesso e limite de envio.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api } from '../support/app.js';
import { grantConsent } from '../support/seed-full.js';
import { jpegWithMetadata } from './images.js';
import { buildMediaWorld, count, decide, freeUploads, grantHealth, link, openUrl, upload, uploadMeal, type MediaWorld } from './support.js';
import { processImage } from '../../src/modules/media/app/photo-pipeline.js';

let w: MediaWorld;
beforeAll(async () => { w = await buildMediaWorld('photo_link'); }, 120_000);
afterAll(async () => { await w?.close(); });

const photoViews = (athleteId: string) => count(w, `SELECT count(*) AS n FROM audit_log WHERE action = 'access.photo_view' AND subject_user_id = $1 AND meta->>'purpose' = 'meal'`, [athleteId]);
const healthReads = (athleteId: string) => count(w, `SELECT count(*) AS n FROM audit_log WHERE action = 'access.health_read' AND subject_user_id = $1`, [athleteId]);

describe('link e conteúdo (critério 4)', () => {
  it('o aluno recebe o link e abre sem Authorization: 200, image/jpeg, private no-store, nosniff, bytes do reprocessado', async () => {
    const input = await jpegWithMetadata();
    freeUploads(w);
    const up = await upload(w, w.A.tokens.athlete, input);
    expect(up.status).toBe(201);
    expect(up.body).toMatchObject({ purpose: 'meal', angle: null, takenOn: null, width: 200, height: 300 });
    const l = await link(w, w.A.tokens.athlete, up.body.id);
    expect(l.status).toBe(200);
    expect(l.body.url).toMatch(new RegExp(`^/v1/photos/${up.body.id}/content\\?exp=\\d+&u=${w.A.tenantId}\\.${w.A.athleteId}&sig=[0-9a-f]{64}$`));
    expect(new Date(l.body.expiresAt).getTime() - Date.now()).toBeGreaterThan(290_000);
    const r = await openUrl(w, l.body.url);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('image/jpeg');
    expect(r.headers.get('cache-control')).toBe('private, no-store');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    const expected = (await processImage(input)).jpeg;
    expect(r.bytes.equals(expected)).toBe(true);
  });

  it('depois de 301 s: 410 LINK_EXPIRED; com assinatura errada e vencido: 404', async () => {
    const id = await uploadMeal(w);
    const l = await link(w, w.A.tokens.athlete, id);
    w.clock.offsetMs = 301_000;
    try {
      const r = await openUrl(w, l.body.url);
      expect([r.status, r.body?.error?.code]).toEqual([410, 'LINK_EXPIRED']);
      const forged = l.body.url.replace(/sig=(.)/, (_m: string, c: string) => `sig=${c === 'a' ? 'b' : 'a'}`);
      expect((await openUrl(w, forged)).status).toBe(404);
    } finally {
      w.clock.offsetMs = 0;
    }
    expect((await openUrl(w, l.body.url)).status).toBe(200); // dentro do prazo de novo
  });

  it('sig, u, exp ou photoId do caminho alterado: 404; parâmetro ausente ou fora do formato: 404 (nunca 400)', async () => {
    const id = await uploadMeal(w);
    const other = await uploadMeal(w);
    const { url } = (await link(w, w.A.tokens.athlete, id)).body;
    const u = new URL(url, 'http://x');
    const variants = [
      url.replace(/sig=([0-9a-f])/, (_m: string, c: string) => `sig=${c === '0' ? '1' : '0'}`),
      url.replace(`u=${w.A.tenantId}.${w.A.athleteId}`, `u=${w.A.tenantId}.${w.A.coachId}`),
      url.replace(/exp=(\d+)/, (_m: string, e: string) => `exp=${Number(e) + 1}`),
      url.replace(id, other),
      `/v1/photos/${id}/content?exp=${u.searchParams.get('exp')}&u=${u.searchParams.get('u')}`,
      `/v1/photos/nao-e-uuid/content?${u.searchParams.toString()}`,
      `/v1/photos/${id}/content?exp=abc&u=${u.searchParams.get('u')}&sig=${u.searchParams.get('sig')}`,
      `/v1/photos/${id}/content?${u.searchParams.toString()}&sig=${u.searchParams.get('sig')}`,
    ];
    for (const v of variants) expect((await openUrl(w, v)).status, v).toBe(404);
  });

  it('foto apagada (deleting): link e conteúdo 404', async () => {
    const id = await uploadMeal(w);
    const { url } = (await link(w, w.A.tokens.athlete, id)).body;
    expect((await api(w.app, 'DELETE', `/v1/photos/${id}`, { token: w.A.tokens.athlete })).status).toBe(204);
    expect((await openUrl(w, url)).status).toBe(404);
    expect((await link(w, w.A.tokens.athlete, id)).status).toBe(404);
  });
});

describe('acesso a cada abertura (critério 5)', () => {
  it('treinador vinculado com (a) e (f) abre; o aluno revoga (a) e a mesma URL dentro do prazo responde 403 CONSENT_REQUIRED, e um link novo também', async () => {
    const id = await uploadMeal(w);
    await grantHealth(w);
    const views0 = await photoViews(w.A.athleteId);
    const reads0 = await healthReads(w.A.athleteId);
    const l = await link(w, w.A.tokens.coach, id);
    expect(l.status).toBe(200);
    expect((await openUrl(w, l.body.url)).status).toBe(200);
    expect(await photoViews(w.A.athleteId)).toBe(views0 + 2); // uma linha no link, outra no conteúdo
    expect(await healthReads(w.A.athleteId)).toBe(reads0); // abrir foto não grava access.health_read a mais
    const own = await link(w, w.A.tokens.athlete, id);
    await openUrl(w, own.body.url);
    expect(await photoViews(w.A.athleteId)).toBe(views0 + 2); // o aluno abrindo a própria foto não grava

    expect((await decide(w, w.A.tokens.athlete, 'health', 'revoked')).status).toBe(200);
    const again = await openUrl(w, l.body.url);
    expect([again.status, again.body?.error?.code]).toEqual([403, 'CONSENT_REQUIRED']);
    const fresh = await link(w, w.A.tokens.coach, id);
    expect([fresh.status, fresh.body?.error?.code]).toEqual([403, 'CONSENT_REQUIRED']);
    await grantHealth(w);
    expect((await openUrl(w, l.body.url)).status).toBe(200);
  });

  it('revogar (f) também fecha a URL já emitida', async () => {
    await grantHealth(w);
    const id = await uploadMeal(w);
    const l = await link(w, w.A.tokens.coach, id);
    expect((await decide(w, w.A.tokens.athlete, 'health_diary', 'revoked', { eraseData: false })).status).toBe(200);
    const r = await openUrl(w, l.body.url);
    expect([r.status, r.body?.error?.code]).toEqual([403, 'CONSENT_REQUIRED']);
    await grantConsent(w.admin, w.A.tenantId, w.A.athleteId, 'health_diary');
  });

  it('treinador sem vínculo, de outra equipe, administrador e usuário desativado: 404 (o administrador nunca abre)', async () => {
    await grantHealth(w);
    const id = await uploadMeal(w);
    // treinador da equipe A sem vínculo: some o vínculo e volta
    await w.admin.query('UPDATE athlete_links SET ended_at = now() WHERE athlete_id = $1 AND ended_at IS NULL', [w.A.athleteId]);
    const unlinked = await link(w, w.A.tokens.coach, id);
    expect(unlinked.status).toBe(404);
    await w.admin.query('INSERT INTO athlete_links (tenant_id, athlete_id, coach_id, created_by) VALUES ($1, $2, $3, $4)', [w.A.tenantId, w.A.athleteId, w.A.coachId, w.A.adminId]);
    expect((await link(w, w.B.tokens.coach, id)).status).toBe(404);
    expect((await link(w, w.B.tokens.athlete, id)).status).toBe(404);
    expect((await link(w, w.A.tokens.admin, id)).status).toBe(403); // papel sem a rota
    // URL do treinador vinculado; depois o treinador é desativado: 404
    const l = await link(w, w.A.tokens.coach, id);
    expect(l.status).toBe(200);
    await w.admin.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [w.A.coachId]);
    try {
      expect((await openUrl(w, l.body.url)).status).toBe(404);
    } finally {
      await w.admin.query(`UPDATE users SET status = 'active' WHERE id = $1`, [w.A.coachId]);
    }
    // link montado para o administrador (assinatura válida) também não abre: a política recusa quem não é dono nem treinador vinculado
    const { signLink } = await import('../../src/platform/http/signed-link.js');
    const exp = Math.floor(Date.now() / 1000) + 300;
    const sig = signLink(process.env.PHOTO_LINK_SECRET!, 'photo', ['photo', id, w.A.tenantId, w.A.adminId], exp);
    expect((await openUrl(w, `/v1/photos/${id}/content?exp=${exp}&u=${w.A.tenantId}.${w.A.adminId}&sig=${sig}`)).status).toBe(404);
  });
});

describe('limite de envio (critério 16)', () => {
  it('a 11ª foto em um minuto do mesmo usuário: 429 RATE_LIMITED', async () => {
    freeUploads(w);
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await upload(w, w.A.tokens.athlete, null)).status); // sem arquivo: 400, mas conta
    expect(statuses.slice(0, 10).every((s) => s === 400)).toBe(true);
    const last = await upload(w, w.A.tokens.athlete, null);
    expect([statuses[10], last.status, last.body?.error?.code]).toEqual([429, 429, 'RATE_LIMITED']);
    freeUploads(w);
  });

  it('arquivo maior que 10 MB: 413 FILE_TOO_LARGE; texto com Content-Type image/jpeg: 415 FILE_TYPE_INVALID; purpose album sem (c): 403', async () => {
    freeUploads(w);
    const big = await upload(w, w.A.tokens.athlete, Buffer.alloc(10 * 1024 * 1024 + 1, 0xff));
    expect([big.status, big.body?.error?.code]).toEqual([413, 'FILE_TOO_LARGE']);
    const txt = await upload(w, w.A.tokens.athlete, Buffer.from('texto de exemplo'), { purpose: 'meal' }, 'image/jpeg');
    expect([txt.status, txt.body?.error?.code]).toEqual([415, 'FILE_TYPE_INVALID']);
    // Desde a HIST-ET-026 a finalidade album tem política: o aluno do seed não tem (c) `album`, e nada é gravado.
    const album = await upload(w, w.A.tokens.athlete, await jpegWithMetadata(), { purpose: 'album', angle: 'front', takenOn: '2026-11-04' });
    expect([album.status, album.body?.error?.code]).toEqual([403, 'CONSENT_REQUIRED']);
    expect(await count(w, `SELECT count(*) AS n FROM photos WHERE purpose = 'album'`)).toBe(0);
  });
});
