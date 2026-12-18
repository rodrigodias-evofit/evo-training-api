/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-027, critérios 4 e 17: link da exportação só com a senha de novo, validade de 300 s, assinatura presa ao usuário e à equipe.
import { unzipSync } from 'fflate';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openUrl } from '../media/support.js';
import { asTenant, buildPrivacyWorld, exportLink, freePasswords, patchMe, person, requestDeletion, requestExport, TEST_PASSWORD, type PrivacyWorld } from './support.js';

let w: PrivacyWorld;
let p: Awaited<ReturnType<typeof person>>;
let exportId: string;

const ready = async (who: { token: string }): Promise<string> => {
  const r = await requestExport(w, who.token);
  expect(r.status).toBe(202);
  await w.boss.drain('privacy.export');
  return r.body.exportId as string;
};

beforeAll(async () => {
  w = await buildPrivacyWorld('privdl');
  p = await person(w, { consents: ['health_diary'] });
  exportId = await ready(p);
}, 120_000);
afterAll(async () => { await w?.close(); });
beforeEach(async () => { await freePasswords(w); w.clock.offsetMs = 0; });

describe('senha de novo (L-46)', () => {
  it('senha vazia ou errada: 422 PASSWORD_INVALID e nenhum link; sem o campo: 400 (formato do contrato)', async () => {
    for (const pw of ['', 'senha-errada-1']) {
      const r = await exportLink(w, p.token, exportId, pw);
      expect([r.status, r.body.error.code]).toEqual([422, 'PASSWORD_INVALID']);
      expect(r.text).not.toContain('/download');
      expect(r.text).not.toContain(pw || 'nada');
    }
    const { api } = await import('../support/app.js');
    expect((await api(w.app, 'POST', `/v1/me/exports/${exportId}/link`, { token: p.token, body: {} })).status).toBe(400);
  });

  it('a 5ª senha errada em 15 minutos e as seguintes: 429, mesmo com a senha certa; o contador é o mesmo das rotas 101 e 8', async () => {
    expect((await exportLink(w, p.token, exportId, 'errada-1')).status).toBe(422);
    expect((await requestDeletion(w, p.token, 'errada-2')).status).toBe(422);
    expect((await patchMe(w, p.token, { email: 'novo-email@exemplo.test', currentPassword: 'errada-3' })).status).toBe(422);
    expect((await exportLink(w, p.token, exportId, 'errada-4')).status).toBe(422);
    const fifth = await exportLink(w, p.token, exportId, 'errada-5');
    expect([fifth.status, fifth.body.error.code]).toEqual([429, 'RATE_LIMITED']);
    expect(Number(fifth.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await exportLink(w, p.token, exportId, TEST_PASSWORD)).status).toBe(429);
    expect((await requestDeletion(w, p.token, TEST_PASSWORD)).status).toBe(429);
    expect((await w.admin.query('SELECT status FROM users WHERE id = $1', [p.id])).rows[0].status).toBe('active');
    w.clock.offsetMs = 15 * 60_000 + 1000; // a janela passou
    expect((await exportLink(w, p.token, exportId, TEST_PASSWORD)).status).toBe(200);
  });
});

describe('contador de senha no banco (auditoria final, v0.7.0)', () => {
  it('outra instância (ou o processo reiniciado) vê as 4 falhas: a 5ª trava com 429; o contador está em login_throttle', async () => {
    for (let i = 1; i <= 4; i++) expect((await exportLink(w, p.token, exportId, `errada-${i}`)).status).toBe(422);
    const { PasswordThrottle } = await import('../../src/modules/privacy/app/password-throttle.js');
    const { PASSWORD_VERIFIER } = await import('../../src/platform/ports/index.js');
    const { GateService } = await import('../../src/platform/db/index.js');
    const { ENV } = await import('../../src/platform/config/index.js');
    const { hmacEmail } = await import('../../src/platform/crypto/index.js');
    const { TEST_AUTH_HMAC_KEY } = await import('../support/env.js');
    // Uma instância nova, sem memória das falhas anteriores: só o banco sabe delas.
    const fresh = new PasswordThrottle(w.clock, w.app.get(PASSWORD_VERIFIER), w.app.get(GateService), w.app.get(ENV));
    await expect(asTenant(w, p.t.tenantId, () => fresh.check(p.id, 'errada-5'))).rejects.toMatchObject({ code: 'RATE_LIMITED', status: 429 });
    const key = hmacEmail(`privacidade:${p.id}`, TEST_AUTH_HMAC_KEY);
    expect((await w.admin.query('SELECT failures FROM login_throttle WHERE email_hmac = $1', [key])).rows[0]?.failures).toBe(5);
    expect((await exportLink(w, p.token, exportId, TEST_PASSWORD)).status).toBe(429); // a instância da API também vê a trava
  });
});

describe('link assinado (rota 100)', () => {
  it('com a senha certa o link baixa o ZIP com os cabeçalhos do contrato e grava export.download só com ids', async () => {
    const l = await exportLink(w, p.token, exportId);
    expect(l.status).toBe(200);
    expect(l.body.url).toMatch(new RegExp(`^/v1/me/exports/${exportId}/download\\?exp=\\d+&u=${p.t.tenantId}\\.${p.id}&sig=[0-9a-f]{64}$`));
    expect(new Date(l.body.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(301_000);
    const d = await openUrl(w, l.body.url);
    expect(d.status).toBe(200);
    expect(d.headers.get('content-type')).toBe('application/zip');
    expect(d.headers.get('content-disposition')).toBe('attachment; filename="meus-dados.zip"');
    expect(d.headers.get('cache-control')).toBe('private, no-store');
    expect(Object.keys(unzipSync(new Uint8Array(d.bytes)))).toContain('manifest.json');
    const a = (await w.admin.query(`SELECT actor_user_id, object_id, subject_user_id, meta FROM audit_log WHERE action = 'export.download' AND object_id = $1`, [exportId])).rows;
    expect(a.at(-1)).toEqual({ actor_user_id: p.id, object_id: exportId, subject_user_id: p.id, meta: { exportId } });
  });

  it('assinatura com o segredo puro ou com a chave de foto não abre a exportação: 404; o link emitido abre (chave por finalidade)', async () => {
    const { createHmac } = await import('node:crypto');
    const { linkKey } = await import('../../src/platform/http/signed-link.js');
    const secret = process.env.PHOTO_LINK_SECRET!;
    const exp = Math.floor(Date.now() / 1000) + 300;
    const msg = `export.${exportId}.${p.t.tenantId}.${p.id}.${exp}`;
    const url = (sig: string) => `/v1/me/exports/${exportId}/download?exp=${exp}&u=${p.t.tenantId}.${p.id}&sig=${sig}`;
    expect((await openUrl(w, url(createHmac('sha256', secret).update(msg).digest('hex')))).status).toBe(404);
    expect((await openUrl(w, url(createHmac('sha256', linkKey(secret, 'photo')).update(msg).digest('hex')))).status).toBe(404);
    expect((await openUrl(w, url(createHmac('sha256', linkKey(secret, 'export')).update(msg).digest('hex')))).status).toBe(200);
  });

  it('depois de 301 s: 410 LINK_EXPIRED; sig, u, exp ou exportId alterados: 404', async () => {
    const url: string = (await exportLink(w, p.token, exportId)).body.url;
    const other = await person(w, { consents: ['health_diary'] });
    const alter: Array<[string, string]> = [
      ['sig', url.replace(/sig=([0-9a-f])/, (_m, c: string) => `sig=${c === 'a' ? 'b' : 'a'}`)],
      ['u (outro usuário)', url.replace(`u=${p.t.tenantId}.${p.id}`, `u=${p.t.tenantId}.${other.id}`)],
      ['u (outra equipe)', url.replace(`u=${p.t.tenantId}.`, `u=${w.B.tenantId}.`)],
      ['exp', url.replace(/exp=(\d+)/, (_m, e: string) => `exp=${Number(e) + 1000}`)],
      ['exportId', url.replace(exportId, other.id)],
      ['sem sig', url.replace(/&sig=[0-9a-f]+/, '')],
    ];
    for (const [label, u] of alter) expect((await openUrl(w, u)).status, label).toBe(404);
    w.clock.offsetMs = 301_000;
    const late = await openUrl(w, url);
    expect([late.status, late.body?.error?.code]).toEqual([410, 'LINK_EXPIRED']);
  });

  it('exportação expired: 404 no link e na rota 99 (409)', async () => {
    const p2 = await person(w, { consents: ['health_diary'] });
    const id = await ready(p2);
    const url: string = (await exportLink(w, p2.token, id)).body.url;
    await w.admin.query(`UPDATE export_requests SET expires_at = now() - interval '1 minute' WHERE id = $1`, [id]);
    expect((await openUrl(w, url)).status).toBe(404);
    expect((await exportLink(w, p2.token, id)).status).toBe(409);
    await w.admin.query(`UPDATE export_requests SET status = 'deleted', expires_at = now() + interval '1 hour' WHERE id = $1`, [id]);
    expect((await openUrl(w, url)).status).toBe(404);
  });
});
describe('isolamento (critério 17)', () => {
  it('outro aluno da equipe e usuário da equipe B recebem 404 ao pedir link da exportação; nada vaza', async () => {
    const mate = await person(w, { consents: ['health_diary'] });
    const r1 = await exportLink(w, mate.token, exportId);
    expect([r1.status, r1.body.error.code]).toEqual([404, 'NOT_FOUND']);
    const bAthlete = await person(w, { t: w.B, consents: ['health_diary'] });
    const r2 = await exportLink(w, bAthlete.token, exportId);
    expect([r2.status, r2.body.error.code]).toEqual([404, 'NOT_FOUND']);
    expect((await exportLink(w, w.B.tokens.athlete, exportId)).status).toBe(404);
  });

  it('a lista (rota 98) mostra só as exportações do próprio aluno', async () => {
    const { listExports } = await import('./support.js');
    const mine = (await listExports(w, p.token)).body.items.map((i: any) => i.id);
    expect(mine).toContain(exportId);
    const mate = await person(w, { consents: ['health_diary'] });
    expect((await listExports(w, mate.token)).body.items).toEqual([]);
    expect((await listExports(w, w.B.tokens.athlete)).body.items.map((i: any) => i.id)).not.toContain(exportId);
  });
});
