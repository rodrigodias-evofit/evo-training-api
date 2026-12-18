/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-027, critérios 7, 7b e 8: o apagamento da conta alcança banco, arquivos e fila, como papel `app`, e deixa só o que fica (L-8).
// O trabalho roda pela fila (`boss.drain`), com a conexão do aplicativo (papel `app`). As gravações em andamento (L-68) entram por um
// participante falso que roda por último: ele grava o PDF e a foto ativa depois da primeira passada de arquivos.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tableRegistry } from '../../src/platform/db/index.js';
import { PersonalDataRegistry } from '../../src/platform/privacy/index.js';
import { pdfKey } from '../../src/platform/storage/index.js';
import { storedFiles } from '../body/album/support.js';
import { insertPhoto, openUrl } from '../media/support.js';
import { api } from '../support/app.js';
import { buildPrivacyWorld, exportLink, exportNow, fullSubject, requestDeletion, SENTINELS, TEST_PASSWORD, type PrivacyWorld, type Subject } from './support.js';

let w: PrivacyWorld;
let s: Subject;
let exportId: string;
let exportUrl: string;
let photoUrl: string;
const late = { pdfId: randomUUID(), photo: null as null | { id: string; key: string }, pendingPhoto: null as null | { id: string; key: string } };
/** Tabelas que ficam (L-8) e as colunas de usuário de cada tabela. */
const KEEPS = new Set(['users', 'consents', 'terms_acceptances', 'audit_log', 'deletion_requests', 'ai_requests']);
const USER_COLS: Array<[string, string]> = [
  ...tableRegistry.filter((t) => t.athleteColumn).map((t) => [t.name, t.athleteColumn!] as [string, string]),
  ['sessions', 'user_id'], ['password_resets', 'user_id'], ['idempotency_keys', 'user_id'], ['terms_acceptances', 'user_id'], ['ai_requests', 'requested_by'],
  ['invites', 'created_by'],
];
const countBy = async (table: string, col: string, id: string): Promise<number> =>
  Number((await w.admin.query(`SELECT count(*) AS n FROM ${table} WHERE ${col} = $1`, [id])).rows[0].n);
async function snapshot(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const [t, c] of USER_COLS) out[`${t}.${c}:A`] = await countBy(t, c, w.A.athleteId);
  for (const t of tableRegistry.filter((x) => x.scope === 'T' && x.tenantCol)) out[`${t.name}:B`] = await countBy(t.name, t.tenantCol!, w.B.tenantId);
  return out;
}
let before: Record<string, number>;
let jobIds: string[];

beforeAll(async () => {
  w = await buildPrivacyWorld('priverase');
  s = await fullSubject(w);
  ({ exportId } = await exportNow(w, s.token));
  exportUrl = (await exportLink(w, s.token, exportId)).body.url;
  photoUrl = (await api<any>(w.app, 'GET', `/v1/photos/${s.ids.mealPhotoId}/link`, { token: s.token })).body.url;
  // (a) foto `pending` com objeto quando o pedido começa.
  late.pendingPhoto = await insertPhoto(w, { status: 'pending', athleteId: s.id, withObject: true });
  // (b) PDF `rendering` sem `storage_key`, na versão publicada: a linha some com a semana e o render grava o arquivo depois.
  await w.admin.query(`INSERT INTO pdf_artifacts (id, tenant_id, kind, week_version_id, status) VALUES ($1, $2, 'week', $3, 'rendering')`, [late.pdfId, s.t.tenantId, s.ids.versionIds[0]]);
  // Trabalhos na fila com ids que vão sumir (devem sair da fila).
  jobIds = [];
  for (const [q, objectId] of [['pdf.render', late.pdfId], ['ai.meal', s.ids.analysisId], ['privacy.export', exportId], ['pdf.render', s.ids.pdfIds[0]]] as const) {
    jobIds.push((await w.boss.boss.send(q, { tenantId: s.t.tenantId, objectId, requestId: 'teste-apagamento' }))!);
  }
  // Participante falso, por último: na primeira passada de arquivos grava o PDF atrasado e uma foto que ficou `active` entre as fases (evo_migrator).
  let first = true;
  w.app.get(PersonalDataRegistry).register({
    module: 'corrida-de-teste', tables: [], keeps: [], order: 999,
    async *export() { /* nada */ },
    erase: async () => undefined,
    finalize: async () => {
      if (!first) return;
      first = false;
      await w.store.put(pdfKey(s.t.tenantId, late.pdfId), Buffer.from('%PDF atrasado'), { contentType: 'application/pdf' });
      late.photo = await insertPhoto(w, { status: 'active', athleteId: s.id, withObject: true });
    },
  });
  before = await snapshot();
  const r = await requestDeletion(w, s.token, TEST_PASSWORD);
  expect(r.status).toBe(202);
  const d = await w.boss.drain('privacy.erase');
  expect(d.failed).toBe(0);
}, 180_000);
afterAll(async () => { await w?.close(); });

describe('nada do aluno sobra (critério 7)', () => {
  it('(a) nenhuma coluna text, varchar ou jsonb do esquema public tem sentinela', async () => {
    const cols = (await w.admin.query(
      `SELECT table_name, column_name FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
       WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND c.data_type IN ('text', 'character varying', 'jsonb')`,
    )).rows as Array<{ table_name: string; column_name: string }>;
    expect(cols.length).toBeGreaterThan(50);
    const found: string[] = [];
    for (const { table_name, column_name } of cols) {
      for (const v of Object.values(SENTINELS)) {
        const n = Number((await w.admin.query(`SELECT count(*) AS n FROM "${table_name}" WHERE "${column_name}"::text ILIKE $1`, [`%${v}%`])).rows[0].n);
        if (n > 0) found.push(`${table_name}.${column_name}:${v}`);
      }
    }
    expect(found).toEqual([]);
  });

  it('(b) nenhuma tabela com coluna de aluno tem linha dele, exceto as que ficam; árvore das semanas e PDFs com 0 linhas', async () => {
    const left: string[] = [];
    for (const [t, c] of USER_COLS) if (!KEEPS.has(t) && (await countBy(t, c, s.id)) > 0) left.push(`${t}.${c}`);
    expect(left).toEqual([]);
    for (const t of ['weeks']) expect(Number((await w.admin.query(`SELECT count(*) AS n FROM ${t} WHERE id = ANY($1)`, [s.ids.weekIds])).rows[0].n)).toBe(0);
    for (const [t, c] of [['week_versions', 'id'], ['week_days', 'version_id'], ['pdf_artifacts', 'week_version_id']]) {
      expect(Number((await w.admin.query(`SELECT count(*) AS n FROM ${t} WHERE ${c} = ANY($1)`, [s.ids.versionIds])).rows[0].n), t).toBe(0);
    }
    expect(Number((await w.admin.query(`SELECT count(*) AS n FROM photos WHERE athlete_id = $1`, [s.id])).rows[0].n)).toBe(0);
    expect(Number((await w.admin.query(`SELECT count(*) AS n FROM invites WHERE email = $1`, [s.email])).rows[0].n)).toBe(0);
  });

  it('(c) o armazenamento não tem foto, exportação nem PDF do aluno (também os gravados depois da linha)', async () => {
    const files = (await storedFiles(w.storageDir)).join('\n');
    const gone = [s.ids.mealPhotoId, s.ids.albumPhotoId, late.photo!.id, late.pendingPhoto!.id, exportId, late.pdfId, ...s.ids.pdfIds];
    for (const id of gone) expect(files, id).not.toContain(id);
    for (const k of [...s.ids.pdfKeys, pdfKey(s.t.tenantId, late.pdfId), `${s.t.tenantId}/exports/${exportId}.bin`]) expect(await w.store.exists(k), k).toBe(false);
  });

  it('(d) a fila não tem trabalho cujo objectId é id apagado do aluno', async () => {
    const ids = [s.ids.mealPhotoId, s.ids.albumPhotoId, late.photo!.id, late.pendingPhoto!.id, s.ids.analysisId, exportId, late.pdfId, ...s.ids.pdfIds, ...s.ids.versionIds];
    expect(Number((await w.admin.query(`SELECT count(*) AS n FROM pgboss.job WHERE data ->> 'objectId' = ANY($1)`, [ids])).rows[0].n)).toBe(0);
    expect(Number((await w.admin.query(`SELECT count(*) AS n FROM pgboss.job WHERE id = ANY($1::uuid[])`, [jobIds])).rows[0].n)).toBe(0);
  });

  it('(e) users tem o marcador; (f) cleanup tem as fotos, as chaves dos PDFs e os objects', async () => {
    const u = (await w.admin.query('SELECT status, name, email, password_hash, birth_date, last_login_at FROM users WHERE id = $1', [s.id])).rows[0];
    expect(u).toEqual({ status: 'erased', name: 'Usuário apagado', email: `erased-${s.id}@invalid`, password_hash: null, birth_date: null, last_login_at: null });
    const d = (await w.admin.query('SELECT status, cleanup, health_purged_at, completed_at FROM deletion_requests WHERE user_id = $1', [s.id])).rows[0];
    expect(d.status).toBe('done');
    expect(d.health_purged_at).not.toBeNull();
    expect(d.completed_at).not.toBeNull();
    expect(d.cleanup.photos).toEqual(expect.arrayContaining([s.ids.mealPhotoId, s.ids.albumPhotoId, late.pendingPhoto!.id]));
    expect(d.cleanup.pdfKeys).toEqual(expect.arrayContaining([...s.ids.pdfKeys, pdfKey(s.t.tenantId, late.pdfId)]));
    expect(d.cleanup.objects).toEqual(expect.arrayContaining([s.ids.analysisId, exportId, late.pdfId, ...s.ids.pdfIds, ...s.ids.versionIds]));
    expect(d.cleanup.exportKeys).toEqual([`${s.t.tenantId}/exports/${exportId}.bin`]);
    expect(JSON.stringify(d.cleanup)).not.toMatch(/@|sentinela/);
  });

  it('os links de foto e de exportação dele respondem 404', async () => {
    expect((await openUrl(w, photoUrl)).status).toBe(404);
    expect((await openUrl(w, exportUrl)).status).toBe(404);
  });
});

describe('o que fica (critério 8)', () => {
  it('consents e terms_acceptances só com ids, tipo, versão, decisão e datas; ações de auditoria; ai_requests; deletion_requests done', async () => {
    const consents = (await w.admin.query('SELECT * FROM consents WHERE athlete_id = $1', [s.id])).rows;
    expect(consents.length).toBeGreaterThanOrEqual(5);
    for (const c of consents) expect(Object.keys(c).sort()).toEqual(['athlete_id', 'created_at', 'decided_at', 'decision', 'id', 'kind', 'tenant_id', 'text_version'].sort());
    expect(Number((await w.admin.query('SELECT count(*) AS n FROM terms_acceptances WHERE user_id = $1', [s.id])).rows[0].n)).toBe(2);
    const actions = (await w.admin.query('SELECT DISTINCT action FROM audit_log WHERE subject_user_id = $1', [s.id])).rows.map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['account.erase', 'export.request', 'export.download']));
    const metas = (await w.admin.query(`SELECT meta FROM audit_log WHERE subject_user_id = $1 AND action IN ('account.erase', 'export.request')`, [s.id])).rows;
    for (const m of metas) expect(m.meta).toEqual({});
    const ai = (await w.admin.query('SELECT id, cost_micro FROM ai_requests WHERE athlete_id = $1', [s.id])).rows;
    expect(ai).toHaveLength(2);
  });

  it('os dados do outro aluno da equipe e os da equipe B estão intactos (contagem por tabela, antes e depois)', async () => {
    const after = await snapshot();
    expect(after).toEqual(before);
    expect(before['wod_results.athlete_id:A']).toBe(1);
    expect(before['photos:B']).toBeGreaterThan(0);
  });

  it('login com o e-mail antigo falha como e-mail ou senha inválidos; a sessão antiga responde 401', async () => {
    const r = await api<any>(w.app, 'POST', '/v1/auth/login', { body: { email: SENTINELS.email, password: TEST_PASSWORD, client: 'web' } });
    expect([r.status, r.body.error.code]).toEqual([401, 'AUTH_INVALID_CREDENTIALS']);
    expect((await api(w.app, 'GET', '/v1/me', { token: s.token })).status).toBe(401);
    expect((await api(w.app, 'POST', '/v1/me/exports', { token: s.token, headers: { 'idempotency-key': randomUUID() } })).status).toBe(401);
  });
});
