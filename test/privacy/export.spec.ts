// HIST-ET-027, critérios 2, 3, 5 e 7c: exportação completa, cifrada, com limites, e a porta EXPORT_CONTEXT.
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PhotoService } from '../../src/modules/media/index.js';
import { ENV, type Env } from '../../src/platform/config/index.js';
import { PersonalDataRegistry } from '../../src/platform/privacy/index.js';
import { storedFiles } from '../body/album/support.js';
import { decide } from '../media/support.js';
import {
  asTenant, buildPrivacyWorld, exportLink, exportNow, fullSubject, json, listExports, person, photoBytes, requestExport, SENTINELS, text,
  type PrivacyWorld, type Subject,
} from './support.js';

let w: PrivacyWorld;
let s: Subject;

beforeAll(async () => {
  w = await buildPrivacyWorld('privexp');
  s = await fullSubject(w);
}, 120_000);
afterAll(async () => { await w?.close(); });

describe('exportação completa (critério 2)', () => {
  let files: Record<string, Uint8Array>;
  let exportId: string;
  beforeAll(async () => { ({ files, exportId } = await exportNow(w, s.token)); }, 60_000);

  it('traz um arquivo por conjunto, as duas fotos decifradas, o manifesto e o leia-me', async () => {
    const dados = ['refeicoes', 'analises-refeicao', 'medidas', 'fotos', 'ia', 'wod-resultados', 'turmas', 'sessoes', 'series', 'alertas-dor', 'pdfs', 'semanas',
      'perfil', 'marcas', 'lesoes', 'vinculos', 'autorizacoes', 'conta', 'termos'];
    for (const d of dados) expect(Object.keys(files), d).toContain(`dados/${d}.json`);
    const photos = Object.keys(files).filter((p) => p.startsWith('fotos/'));
    expect(photos).toHaveLength(2);
    expect(photos).toContain(`fotos/album/2026-11-04-${s.ids.albumPhotoId}.jpg`);
    expect(photos.some((p) => new RegExp(`^fotos/meal/\\d{4}-\\d{2}-\\d{2}-${s.ids.mealPhotoId}\\.jpg$`).test(p))).toBe(true);
    const mealPath = photos.find((p) => p.includes(s.ids.mealPhotoId))!;
    expect(Buffer.from(files[mealPath]!).equals(await photoBytes(w, s.token, s.ids.mealPhotoId))).toBe(true);
    expect(Buffer.from(files[`fotos/album/2026-11-04-${s.ids.albumPhotoId}.jpg`]!).equals(await photoBytes(w, s.token, s.ids.albumPhotoId))).toBe(true);
    const manifest = json(files['manifest.json']);
    expect(manifest).toMatchObject({ version: 1, userId: s.id, skipped: [] });
    for (const f of manifest.files as Array<{ path: string; bytes: number; sha256: string }>) {
      expect(files[f.path], f.path).toBeDefined();
      expect(createHash('sha256').update(files[f.path]!).digest('hex')).toBe(f.sha256);
      expect(files[f.path]!.length).toBe(f.bytes);
    }
    expect(Object.keys(files).length).toBe(manifest.files.length + 1);
    expect(text(files['leia-me.txt'])).toContain('Estes são os seus dados guardados no Evo Training');
    expect(text(files['leia-me.txt'])).toContain('privacidade@exemplo.test');
    expect(json(files['dados/refeicoes.json'])[0].descricao).toBe(SENTINELS.meal);
    expect(json(files['dados/conta.json'])).toMatchObject({ nome: SENTINELS.name, email: SENTINELS.email, dataNascimento: '1990-01-01' });
    expect(json(files['dados/semanas.json'])).toHaveLength(2);
    expect(json(files['dados/lesoes.json'])[0].nota).toBe(SENTINELS.injury);
    expect(exportId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('não traz hash de senha, chave de armazenamento, chave cifrada, id da equipe nem dado de outro aluno ou de outra equipe', async () => {
    const all = Object.entries(files).filter(([p]) => !p.startsWith('fotos/')).map(([, b]) => text(b)).join('\n');
    const hash = (await w.admin.query('SELECT password_hash FROM users WHERE id = $1', [s.id])).rows[0].password_hash as string;
    expect(all).not.toContain(hash);
    expect(all).not.toContain('$argon2');
    for (const k of ['storage_key', 'storageKey', 'dek_wrapped', 'dekWrapped', 'tenant_id', 'tenantId', '/photos/', '/pdf/']) expect(all, k).not.toContain(k);
    expect(all).not.toContain(s.t.tenantId);
    for (const t of [w.A, w.B]) {
      expect(all).not.toContain(t.athleteId);
      expect(all).not.toContain(t.emails.athlete);
    }
    expect(all).not.toContain(w.B.tenantId);
    expect(all).not.toContain('Refeição de exemplo'); // descrição da refeição do aluno do seed
  });
});

describe('autorização revogada e a porta EXPORT_CONTEXT (critérios 2 e 7c)', () => {
  it('com o álbum revogado sem apagar, a foto de álbum sai em bytes no ZIP e continua recusada ao treinador', async () => {
    const p = await person(w, { consents: ['health_diary', 'album', 'album_coach'] });
    const { albumPhoto } = await import('../body/album/support.js');
    const photoId = await albumPhoto(w, p);
    const before = await photoBytes(w, p.token, photoId);
    expect((await decide(w, p.token, 'album', 'revoked', { eraseData: false })).status).toBe(200);
    const { files } = await exportNow(w, p.token);
    expect(Buffer.from(files[`fotos/album/2026-11-04-${photoId}.jpg`]!).equals(before)).toBe(true);
    const { link } = await import('../media/support.js');
    expect((await link(w, w.A.tokens.coach, photoId)).status).not.toBe(200);
  }, 60_000);

  it('readForOwnExport: sem exportação em andamento, de outro usuário ou foto de outro aluno, NOT_FOUND; com a exportação running do próprio aluno, a foto sai', async () => {
    const photos = w.app.get(PhotoService);
    const exportId = randomUUID();
    await w.admin.query(`INSERT INTO export_requests (id, tenant_id, user_id, status) VALUES ($1, $2, $3, 'queued')`, [exportId, s.t.tenantId, s.id]);
    const read = (athleteId: string, photoId: string, eid = exportId) => asTenant(w, s.t.tenantId, () => photos.readForOwnExport(athleteId, photoId, eid));
    await expect(read(s.id, s.ids.mealPhotoId)).rejects.toMatchObject({ code: 'NOT_FOUND' }); // `queued`, não `running`
    await w.admin.query(`UPDATE export_requests SET status = 'running' WHERE id = $1`, [exportId]);
    expect((await read(s.id, s.ids.mealPhotoId)).equals(await photoBytes(w, s.token, s.ids.mealPhotoId))).toBe(true);
    await expect(read(s.id, w.A.ids.photoId!)).rejects.toMatchObject({ code: 'NOT_FOUND' }); // foto de outro aluno
    await expect(read(w.A.athleteId, w.A.ids.photoId!)).rejects.toMatchObject({ code: 'NOT_FOUND' }); // exportação de outro usuário
    await expect(read(s.id, s.ids.mealPhotoId, randomUUID())).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await w.admin.query(`UPDATE export_requests SET status = 'failed' WHERE id = $1`, [exportId]);
  });
});

describe('arquivo cifrado e estado (critério 3)', () => {
  it('o objeto não é um ZIP aberto, não traz nome de arquivo do pacote e a rota 99 responde 409 antes de ready', async () => {
    const p = await person(w, { consents: ['health_diary'] });
    const r = await requestExport(w, p.token);
    expect(r.status).toBe(202);
    expect((await exportLink(w, p.token, r.body.exportId)).status).toBe(409);
    expect((await listExports(w, p.token)).body.items[0]).toMatchObject({ id: r.body.exportId, status: 'queued', expiresAt: null, bytes: null });
    await w.boss.drain('privacy.export');
    const row = (await w.admin.query('SELECT status, storage_key, expires_at, created_at FROM export_requests WHERE id = $1', [r.body.exportId])).rows[0];
    expect(row.status).toBe('ready');
    expect(row.storage_key).toBe(`${p.t.tenantId}/exports/${r.body.exportId}.bin`);
    const raw = await w.store.get(row.storage_key);
    expect(raw.subarray(0, 2).toString('latin1')).not.toBe('PK');
    for (const name of ['manifest.json', 'leia-me.txt', 'dados/', 'conta.json']) expect(raw.includes(Buffer.from(name)), name).toBe(false);
    expect(new Date(row.expires_at).getTime() - Date.now()).toBeGreaterThan(47.9 * 3600_000);
    const items = (await listExports(w, p.token)).body.items;
    expect(items[0]).toMatchObject({ status: 'ready', failureCode: null });
    expect(items[0].bytes).toBeGreaterThan(0);
  }, 60_000);
});

describe('limites (critério 5)', () => {
  it('segundo pedido com um aberto: 409; quarto pedido no dia: 429', async () => {
    const p = await person(w, { consents: ['health_diary'] });
    expect((await requestExport(w, p.token)).status).toBe(202);
    expect((await requestExport(w, p.token)).status).toBe(409);
    await w.boss.drain('privacy.export');
    expect((await requestExport(w, p.token)).status).toBe(202);
    await w.boss.drain('privacy.export');
    expect((await requestExport(w, p.token)).status).toBe(202);
    await w.boss.drain('privacy.export');
    const fourth = await requestExport(w, p.token);
    expect(fourth.status).toBe(429);
    expect(fourth.body.error.code).toBe('RATE_LIMITED');
    expect(Number((await w.admin.query('SELECT count(*) AS n FROM export_requests WHERE user_id = $1', [p.id])).rows[0].n)).toBe(3);
    expect(Number((await w.admin.query(`SELECT count(*) AS n FROM audit_log WHERE action = 'export.request' AND subject_user_id = $1 AND meta = '{}'::jsonb`, [p.id])).rows[0].n)).toBe(3);
  }, 60_000);

  it('ZIP acima de EXPORT_MAX_BYTES: failed com EXPORT_TOO_LARGE e nenhum arquivo gravado', async () => {
    const env = w.app.get<Env>(ENV);
    const old = env.EXPORT_MAX_BYTES;
    const p = await person(w, { consents: ['health_diary'] });
    const before = (await storedFiles(w.storageDir)).length;
    (env as { EXPORT_MAX_BYTES: number }).EXPORT_MAX_BYTES = 1024;
    try {
      const r = await requestExport(w, p.token);
      await w.boss.drain('privacy.export');
      const row = (await w.admin.query('SELECT status, failure_code, storage_key FROM export_requests WHERE id = $1', [r.body.exportId])).rows[0];
      expect(row).toEqual({ status: 'failed', failure_code: 'EXPORT_TOO_LARGE', storage_key: null });
      expect((await storedFiles(w.storageDir)).length).toBe(before);
      expect((await listExports(w, p.token)).body.items[0]).toMatchObject({ status: 'failed', failureCode: 'EXPORT_TOO_LARGE' });
    } finally {
      (env as { EXPORT_MAX_BYTES: number }).EXPORT_MAX_BYTES = old;
    }
  }, 60_000);

  it.each(['leitura de um participante', 'armazenamento'] as const)(
    'erro inesperado (%s): failed com EXPORT_FAILED na hora, nenhum arquivo, e um novo pedido é aceito', async (where) => {
      const p = await person(w, { consents: ['health_diary'] });
      const before = (await storedFiles(w.storageDir)).length;
      const spy = where === 'armazenamento'
        ? vi.spyOn(w.store, 'put').mockRejectedValue(new Error('armazenamento fora do ar no teste'))
        : vi.spyOn(w.app.get(PersonalDataRegistry).all()[0]!, 'export').mockImplementation(async function* () { throw new Error('leitura falhou no teste'); });
      try {
        const r = await requestExport(w, p.token);
        expect(r.status).toBe(202);
        const drained = await w.boss.drain('privacy.export');
        expect(drained.failed).toBeGreaterThanOrEqual(1); // o erro sobe para a fila
        const row = (await w.admin.query('SELECT status, failure_code, storage_key FROM export_requests WHERE id = $1', [r.body.exportId])).rows[0];
        expect(row).toEqual({ status: 'failed', failure_code: 'EXPORT_FAILED', storage_key: null });
        expect((await storedFiles(w.storageDir)).length).toBe(before);
        expect((await listExports(w, p.token)).body.items[0]).toMatchObject({ status: 'failed', failureCode: 'EXPORT_FAILED' });
      } finally {
        spy.mockRestore();
      }
      const again = await requestExport(w, p.token);
      expect(again.status).toBe(202); // antes da correção: 409, até a varredura (cerca de 6 h)
      await w.boss.drain('privacy.export');
      expect((await w.admin.query('SELECT status FROM export_requests WHERE id = $1', [again.body.exportId])).rows[0].status).toBe('ready');
    }, 60_000);

  it('treinador e administrador: 403; sem token: 401', async () => {
    const { api } = await import('../support/app.js');
    expect((await requestExport(w, w.A.tokens.coach)).status).toBe(403);
    expect((await requestExport(w, w.A.tokens.admin)).status).toBe(403);
    expect((await api(w.app, 'POST', '/v1/me/exports', { headers: { 'idempotency-key': randomUUID() } })).status).toBe(401);
  });
});
