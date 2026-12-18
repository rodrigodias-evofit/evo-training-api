/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-028, critério 6: o ciclo completo com duas equipes no mesmo banco, com a API em processo (IA falsa, PDF falso, e-mail em arquivo,
// armazenamento em disco e fila em modo de teste com `drain()`). Cada passo roda nas equipes A e B ao mesmo tempo (Promise.all).
// Um describe sequencial: cada `it` depende do anterior.
// Os passos 7 (exportação) e 8 (apagar a conta) usam a HIST-ET-027: os trabalhos `privacy.export` e `privacy.erase` rodam pelo `drain()`.
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AI_GATEWAY } from '../../src/modules/ai/infra/ai-gateway.js';
import type { FakeAiGateway } from '../../src/modules/ai/infra/fake-ai.gateway.js';
import { PhotoUploadLimiter } from '../../src/modules/media/api/photo-upload.interceptor.js';
import { PDF_CLIENT } from '../../src/modules/pdf/infra/pdf.client.js';
import { PasswordThrottle } from '../../src/modules/privacy/app/password-throttle.js';
import { tableRegistry } from '../../src/platform/db/index.js';
import type { FakePdfClient } from '../../src/modules/pdf/infra/fake-pdf.client.js';
import { LOG_STREAM } from '../../src/platform/logging/index.js';
import { BossService } from '../../src/platform/queue/index.js';
import { OBJECT_STORE, type ObjectStore } from '../../src/platform/storage/index.js';
import { SyncRateLimiter } from '../../src/platform/sync/index.js';
import { jpegWithMetadata } from '../media/images.js';
import { api, baseUrl, createTestApp, uniqueIp, type ApiResult } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';
import { acceptBody, ATHLETE_ROLES, brasiliaDate, COACH_ROLES, createInvite, inviteTokenOf, mails, mailsTo } from '../support/team-flows.js';
import { addExercises } from '../weeks/harness.js';

// Sentinelas do roteiro: nenhuma delas pode aparecer no registro, nem no e-mail, na IA ou no PDF.
const MEAL_SENTINEL = 'refeicao-sentinela-7f3a';
const WEIGHT_SENTINEL = 97.3;
const ATHLETE_EMAIL_A = 'aluno.exemplo@exemplo.test';
const PASSWORD = 'senha-sentinela-ciclo-9Qx!';

type Who = 'admin' | 'coach' | 'athlete';
interface Team {
  key: 'A' | 'B';
  seed: TeamSeed;
  coachEmail: string;
  athleteEmail: string;
  coachName: string;
  athleteName: string;
  tok: Record<Who, string>;
  coachId: string;
  athleteId: string;
  versionId: string;
  aiRequestId: string;
  version: any;
  wodId: string;
  sessionId: string;
  mealId: string;
  mealPhotoId: string;
  albumPhotoId: string;
  measurementId: string;
  exportId: string;
  deletionId: string;
  pdfKey: string;
  responses: string[]; // corpo de toda resposta autenticada desta equipe
}

let td: TestDatabase;
let admin: pg.Client;
let app: INestApplication;
let boss: BossService;
let A: Team;
let B: Team;
const logs: string[] = [];
const capture = { write: (chunk: string) => void logs.push(...String(chunk).split('\n').filter((l) => l.trim() !== '')) };
const aiBodies: string[] = [];
const pdfBodies: string[] = [];
let mailDir = '';
let storageDir = '';
let t0: Date;
/** Ids de todas as linhas de cada equipe, lidos antes do apagamento do passo 8 (a asserção a procura também os ids que o apagamento removeu). */
const idsBeforeErase: Record<'A' | 'B', Set<string>> = { A: new Set(), B: new Set() };
/** Tabelas que ficam depois do apagamento (L-8) e as colunas de usuário de cada tabela, como em test/privacy/erase.spec.ts. */
const KEEPS = new Set(['users', 'consents', 'terms_acceptances', 'audit_log', 'deletion_requests', 'ai_requests']);
const USER_COLS: Array<[string, string]> = [
  ...tableRegistry.filter((t) => t.athleteColumn).map((t) => [t.name, t.athleteColumn!] as [string, string]),
  ['sessions', 'user_id'], ['password_resets', 'user_id'], ['idempotency_keys', 'user_id'], ['terms_acceptances', 'user_id'], ['ai_requests', 'requested_by'],
  ['invites', 'created_by'],
];
const count = async (sql: string, params: unknown[]): Promise<number> => Number((await admin.query(sql, params)).rows[0].n);

const team = (key: 'A' | 'B', seed: TeamSeed): Team => {
  const s = key.toLowerCase();
  return {
    key, seed, coachEmail: `treinador.ciclo.${s}@exemplo.test`, athleteEmail: key === 'A' ? ATHLETE_EMAIL_A : `aluno.exemplo.${s}@exemplo.test`,
    coachName: `Treinador Ciclo ${key}`, athleteName: `Aluno Exemplo Ciclo ${key}`,
    tok: { admin: seed.tokens.admin, coach: '', athlete: '' }, coachId: '', athleteId: '', versionId: '', aiRequestId: '', version: null,
    wodId: '', sessionId: randomUUID(), mealId: randomUUID(), mealPhotoId: '', albumPhotoId: '', measurementId: randomUUID(),
    exportId: '', deletionId: '', pdfKey: '', responses: [],
  };
};

/** Chamada autenticada que guarda o corpo da resposta na lista da equipe (asserção a). */
async function call(t: Team, who: Who, method: string, path: string, opts: { body?: unknown; headers?: Record<string, string> } = {}): Promise<ApiResult<any>> {
  const r = await api<any>(app, method, path, { token: t.tok[who], ...opts });
  t.responses.push(r.text);
  return r;
}
const idem = () => ({ 'idempotency-key': randomUUID() });
const freePasswords = (): void => { (app.get(PasswordThrottle) as unknown as { fails: Map<string, number[]> }).fails.clear(); };
/** Tabelas do esquema public com `tenant_id` e `id`. */
async function tenantTables(): Promise<string[]> {
  return (await admin.query(
    `SELECT c.table_name FROM information_schema.columns c
      JOIN information_schema.columns i ON i.table_schema = c.table_schema AND i.table_name = c.table_name AND i.column_name = 'id'
     WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' ORDER BY 1`,
  )).rows.map((r) => r.table_name as string);
}
async function idsOf(tenantId: string): Promise<Set<string>> {
  const ids = new Set<string>([tenantId]);
  for (const tb of await tenantTables()) for (const r of (await admin.query(`SELECT id::text AS id FROM ${tb} WHERE tenant_id = $1`, [tenantId])).rows) ids.add(r.id);
  return ids;
}
/** Todos os arquivos do armazenamento em disco. */
function storedFiles(): string[] {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d, { withFileTypes: true })) {
      if (n.isDirectory()) walk(join(d, n.name));
      else files.push(join(d, n.name));
    }
  };
  walk(storageDir);
  return files;
}
const both = <T>(fn: (t: Team) => Promise<T>): Promise<[T, T]> => Promise.all([fn(A), fn(B)]);

function freeLimiters(): void {
  for (const L of [SyncRateLimiter, PhotoUploadLimiter]) (app.get(L) as unknown as { hits: Map<string, number[]> }).hits.clear();
}
async function sync(t: Team, ops: unknown[]): Promise<any[]> {
  freeLimiters();
  const r = await call(t, 'athlete', 'POST', '/v1/sync/batch', { body: { ops } });
  expect(r.status, r.text).toBe(200);
  return r.body.results;
}
/** Rota 88 em multipart, como o aplicativo envia. */
async function upload(t: Team, fields: Record<string, string>): Promise<string> {
  freeLimiters();
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  fd.append('file', new Blob([new Uint8Array(await jpegWithMetadata())], { type: 'image/jpeg' }), 'foto.jpg');
  const r = await fetch(`${baseUrl(app)}/v1/athletes/me/photos`, { method: 'POST', headers: { authorization: `Bearer ${t.tok.athlete}`, 'x-forwarded-for': uniqueIp() }, body: fd });
  const text = await r.text();
  t.responses.push(text);
  expect(r.status, text).toBe(201);
  return JSON.parse(text).id as string;
}

beforeAll(async () => {
  mailDir = mkdtempSync(join(tmpdir(), 'evo-ciclo-mail-'));
  storageDir = mkdtempSync(join(tmpdir(), 'evo-ciclo-disk-'));
  process.env.STORAGE_DIR = storageDir;
  for (const k of Object.keys(process.env)) if (k.startsWith('AI_') && k !== 'AI_PROVIDER') delete process.env[k];
  process.env.AI_LIMIT_WEEK_PER_HOUR = '1000';
  td = await createTestDatabase('fullcycle');
  admin = await connect(td.adminUrl);
  const { teamA, teamB } = await seedFull(td.adminUrl);
  await addExercises(admin, teamA);
  await addExercises(admin, teamB);
  await admin.query('UPDATE teams SET ai_limit_micro = 100000000 WHERE id = ANY($1)', [[teamA.tenantId, teamB.tenantId]]);
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl, mailDir, poolMax: 20, logLevel: 'info', overrides: [[LOG_STREAM, capture]] });
  boss = app.get(BossService);
  // Espiões: guardam o corpo que sai para a IA falsa e para o cliente de PDF falso (asserção c). As funções reais continuam rodando.
  const ai = app.get(AI_GATEWAY) as FakeAiGateway;
  const genWeek = ai.generateWeek.bind(ai);
  vi.spyOn(ai, 'generateWeek').mockImplementation(async (req, ctx) => { aiBodies.push(JSON.stringify(req)); return genWeek(req, ctx); });
  const pdf = app.get(PDF_CLIENT) as FakePdfClient;
  const render = pdf.render.bind(pdf);
  vi.spyOn(pdf, 'render').mockImplementation(async (kind, body, ctx) => { pdfBodies.push(JSON.stringify(body)); return render(kind, body, ctx); });
  A = team('A', teamA);
  B = team('B', teamB);
  t0 = (await admin.query('SELECT clock_timestamp() AS t')).rows[0].t as Date;
  logs.length = 0; // só o que acontece no ciclo entra na varredura do registro
}, 120_000);

afterAll(async () => {
  vi.restoreAllMocks();
  await app?.close();
  await admin?.end();
  await td?.drop();
  rmSync(mailDir, { recursive: true, force: true });
  rmSync(storageDir, { recursive: true, force: true });
});

describe('ciclo completo com as equipes A e B em paralelo', { timeout: 120_000 }, () => {
  it('1 administrador convida treinador e aluno; os dois aceitam pelo e-mail (.eml) e entram', async () => {
    await both(async (t) => {
      const ic = await createInvite(app, t.tok.admin, { email: t.coachEmail, roles: COACH_ROLES });
      expect(ic.status, ic.text).toBe(201);
      const coachToken = inviteTokenOf(mailsTo(mailDir, t.coachEmail).at(-1)!);
      const ac = await api<any>(app, 'POST', '/v1/auth/invites/accept', { body: acceptBody(coachToken, { name: t.coachName, password: PASSWORD }) });
      expect(ac.status, ac.text).toBe(201);
      t.tok.coach = ac.body.token;
      t.coachId = ac.body.user.id;
      const ia = await createInvite(app, t.tok.admin, { email: t.athleteEmail, roles: ATHLETE_ROLES, coachId: t.coachId });
      expect(ia.status, ia.text).toBe(201);
      const athleteToken = inviteTokenOf(mailsTo(mailDir, t.athleteEmail).at(-1)!);
      const aa = await api<any>(app, 'POST', '/v1/auth/invites/accept', {
        body: acceptBody(athleteToken, { name: t.athleteName, password: PASSWORD, client: 'mobile', birthDate: await brasiliaDate(admin, '-30 years') }),
      });
      expect(aa.status, aa.text).toBe(201);
      t.tok.athlete = aa.body.token;
      t.athleteId = aa.body.user.id;
      const me = await call(t, 'athlete', 'GET', '/v1/me');
      expect(me.status).toBe(200);
      expect(me.body.id ?? me.body.user?.id).toBe(t.athleteId);
    });
  });

  it('2 ficha preenchida, vínculo com o treinador (C1) e autorizações ativadas; bodyfat fica desligada (FEATURE_DISABLED)', async () => {
    await both(async (t) => {
      // A ficha é do treinador (L-19): ele grava objetivo, nível, dias e equipamento. O aluno grava a preferência dele.
      const p = await call(t, 'coach', 'PUT', `/v1/athletes/${t.athleteId}/profile`, { body: { goal: 'general', level: 'beginner', daysPerWeek: 3, minutesPerSession: 60, equipment: [] } });
      expect(p.status, p.text).toBe(200);
      expect(p.body.complete).toBe(true);
      expect((await call(t, 'athlete', 'PUT', '/v1/athletes/me/preferences', { body: { showOnBoard: true } })).status).toBe(204);
      const list = await call(t, 'coach', 'GET', '/v1/athletes');
      expect(list.status).toBe(200);
      expect(JSON.stringify(list.body)).toContain(t.athleteId); // o convite com coachId criou o vínculo
      const texts = await call(t, 'athlete', 'GET', '/v1/consents/texts');
      const version = (kind: string) => texts.body.texts.find((x: any) => x.kind === kind).version as number;
      for (const kind of ['health', 'meal_ai', 'album', 'album_coach', 'health_diary']) {
        const r = await call(t, 'athlete', 'POST', '/v1/athletes/me/consents', { body: { kind, textVersion: version(kind), decision: 'granted' } });
        expect([kind, r.status, r.body.state]).toEqual([kind, 200, 'granted']);
      }
      // (e) bodyfat: a chave `body_fat_estimate` está desligada nesta versão; conceder responde FEATURE_DISABLED.
      const bf = await call(t, 'athlete', 'POST', '/v1/athletes/me/consents', { body: { kind: 'bodyfat', textVersion: version('bodyfat'), decision: 'granted' } });
      expect([bf.status, bf.body.error?.code]).toEqual([403, 'FEATURE_DISABLED']);
    });
  });

  it('3 treinador pede a semana à IA falsa, edita, aprova e publica; o PDF sai pelo cliente falso', async () => {
    const startDate = await brasiliaDate(admin, '+1 day');
    await both(async (t) => {
      const r = await call(t, 'coach', 'POST', `/v1/athletes/${t.athleteId}/weeks`, { body: { startDate, intent: 'progredir', startedFrom: 'ai', restrictionConfirmed: true }, headers: idem() });
      expect(r.status, r.text).toBe(202);
      t.versionId = r.body.versionId;
      t.aiRequestId = r.body.aiRequestId;
    });
    expect(await boss.drain('ai.week')).toMatchObject({ processed: 2, failed: 0 });
    await both(async (t) => {
      const st = await call(t, 'coach', 'GET', `/v1/ai-requests/${t.aiRequestId}`);
      expect(st.body.status).toBe('succeeded');
      const v = await call(t, 'coach', 'GET', `/v1/week-versions/${t.versionId}`);
      expect([v.status, v.body.source, v.body.days.length]).toEqual([200, 'ai', 3]);
      // edita: a primeira série de força do dia 1 ganha uma repetição; a árvore inteira volta (a rota troca tudo)
      const days = v.body.days.map((d: any) => ({
        dayIndex: d.dayIndex, title: d.title, parts: d.parts,
        blocks: d.blocks.map((b: any) => ({
          part: b.part, kind: b.kind, title: b.title, format: b.format, formatParams: b.formatParams, description: b.description,
          items: b.items.map((i: any) => ({
            id: i.id, exerciseId: i.exerciseId, sets: i.sets, reps: i.reps, perSide: i.perSide, durationSec: i.durationSec, distanceM: i.distanceM,
            calories: i.calories, loadKind: i.loadKind, loadValue: i.loadValue, rpe: i.rpe, note: i.note,
          })),
        })),
      }));
      const target = days.find((d: any) => d.dayIndex === 1).blocks.find((b: any) => b.kind === 'strength').items[0];
      target.reps = (target.reps ?? 5) + 1;
      const put = await call(t, 'coach', 'PUT', `/v1/week-versions/${t.versionId}/content`, { body: { days }, headers: { 'if-match': String(v.body.revision) } });
      expect(put.status, put.text).toBe(200);
      let version = put.body.version;
      if (put.body.validation.pendingChangeCount > 0) {
        const pending = version.days.flatMap((d: any) => d.blocks).flatMap((b: any) => b.items).filter((i: any) => i.change);
        const dec = await call(t, 'coach', 'PUT', `/v1/week-versions/${t.versionId}/change-decisions`, {
          body: { decisions: pending.map((i: any) => ({ itemId: i.id, decision: 'confirm' })) }, headers: { 'if-match': String(version.revision) },
        });
        expect(dec.status, dec.text).toBe(200);
        version = dec.body.version;
      }
      let ap = await call(t, 'coach', 'POST', `/v1/week-versions/${t.versionId}/approve`, { body: { confirmedWarnings: [], restrictionConfirmed: true }, headers: idem() });
      if (ap.status === 422 && ap.body.error.code === 'WARNING_NOT_CONFIRMED') {
        ap = await call(t, 'coach', 'POST', `/v1/week-versions/${t.versionId}/approve`, { body: { confirmedWarnings: ap.body.error.details[0].codes, restrictionConfirmed: true }, headers: idem() });
      }
      expect(ap.status, ap.text).toBe(200);
      expect(ap.body.state).toBe('published');
      t.version = (await call(t, 'coach', 'GET', `/v1/week-versions/${t.versionId}`)).body;
    });
    expect(await boss.drain('pdf.render')).toMatchObject({ failed: 0 });
    await both(async (t) => {
      const m = await call(t, 'coach', 'GET', `/v1/week-versions/${t.versionId}/pdf?meta=1`);
      expect([m.status, m.body.status]).toEqual([200, 'ready']);
      const cur = await call(t, 'athlete', 'GET', '/v1/athletes/me/weeks/current');
      expect(cur.body.next.versionId).toBe(t.versionId); // a semana começa amanhã: é a próxima, não a vigente
    });
  });

  it('4 treinador publica um WOD; o aluno registra o resultado sem internet (lote wod_result)', async () => {
    await both(async (t) => {
      const ex = (await admin.query("SELECT id FROM exercises WHERE tenant_id = $1 AND slug LIKE 'ex\\_%' ORDER BY slug LIMIT 1", [t.seed.tenantId])).rows[0].id;
      const movement = { exerciseId: ex, reps: 10, durationSec: null, distanceM: null, calories: null, rxText: null, scaledExerciseId: null, scaledText: null };
      const made = await call(t, 'coach', 'POST', '/v1/wods', {
        body: {
          title: `WOD Ciclo ${t.key}`, format: 'for_time', formatParams: { minutes: null, rounds: null, step: null, everyMin: null, times: null }, timeCapSec: null,
          modality: 'solo', pairSplit: null, cohortId: null, notes: null, blocks: [{ title: null, description: null, movements: [movement] }],
        },
      });
      expect(made.status, made.text).toBe(201);
      t.wodId = made.body.id;
      const pub = await call(t, 'coach', 'POST', `/v1/wods/${t.wodId}/publish`, { body: {}, headers: idem() });
      expect(pub.status, pub.text).toBe(200);
    });
    expect(await boss.drain('pdf.render')).toMatchObject({ failed: 0 });
    await both(async (t) => {
      const performedAt = new Date(Date.now() - 30 * 60_000).toISOString();
      const [res] = await sync(t, [{ seq: 1, entity: 'wod_result', id: randomUUID(), rev: 1, deleted: false, data: { wodId: t.wodId, scale: 'rx', resultKind: 'time', timeMs: 540_000, rounds: null, extraReps: null, loadKg: null, performedAt } }]);
      expect(res).toMatchObject({ result: 'applied' });
    });
  });

  it('5 aluno registra sessão e séries, refeição manual com foto, uma medida e uma foto de álbum', async () => {
    await both(async (t) => {
      const day1 = t.version.days.find((d: any) => d.dayIndex === 1);
      const items = day1.blocks.flatMap((b: any) => b.items);
      const started = new Date(Date.now() - 60 * 60_000).toISOString();
      const ops: any[] = [{ seq: 0, entity: 'session', id: t.sessionId, rev: 1, deleted: false, data: { weekVersionId: t.versionId, dayIndex: 1, deviceId: randomUUID(), startedAt: started, finishedAt: null, effortRpe: null, note: null } }];
      for (let i = 0; i < 3; i++) {
        const it = items[i % items.length];
        ops.push({ seq: i + 1, entity: 'set', id: randomUUID(), rev: 1, deleted: false, data: { sessionId: t.sessionId, weekItemId: it.id, exerciseId: it.exerciseId, setNo: Math.floor(i / items.length) + 1, loadKg: 40, reps: 8, rpe: 7, done: true, performedAt: started } });
      }
      expect((await sync(t, ops)).map((r) => r.result)).toEqual(['applied', 'applied', 'applied', 'applied']);
      t.mealPhotoId = await upload(t, { purpose: 'meal' });
      const [meal] = await sync(t, [{ seq: 10, entity: 'meal', id: t.mealId, rev: 1, deleted: false, data: { eatenAt: started, kind: 'lunch', description: `Prato do dia ${MEAL_SENTINEL}`, kcal: 650, proteinG: 32, carbsG: 80, fatG: 18, photoId: t.mealPhotoId } }]);
      expect(meal).toMatchObject({ result: 'applied' });
      const today = await brasiliaDate(admin, '0 days');
      const [m] = await sync(t, [{ seq: 11, entity: 'measurement', id: t.measurementId, rev: 1, deleted: false, data: { measuredOn: today, weightKg: WEIGHT_SENTINEL, waistCm: 88, hipCm: null, chestCm: null, armCm: null, thighCm: null } }]);
      expect(m).toMatchObject({ result: 'applied' });
      t.albumPhotoId = await upload(t, { purpose: 'album', angle: 'front', takenOn: today });
    });
  });

  it('6 treinador lê tudo (84, 85, 92, 93, 89) e a auditoria grava cada leitura de saúde e cada abertura de foto', async () => {
    await both(async (t) => {
      const today = await brasiliaDate(admin, '0 days');
      const meals = await call(t, 'coach', 'GET', `/v1/athletes/${t.athleteId}/meals`);
      expect(meals.status, meals.text).toBe(200);
      expect(JSON.stringify(meals.body)).toContain(t.mealId);
      const summary = await call(t, 'coach', 'GET', `/v1/athletes/${t.athleteId}/meals/summary?date=${today}`);
      expect(summary.status, summary.text).toBe(200);
      const meas = await call(t, 'coach', 'GET', `/v1/athletes/${t.athleteId}/measurements`);
      expect(meas.status, meas.text).toBe(200);
      expect(JSON.stringify(meas.body)).toContain(t.measurementId);
      const album = await call(t, 'coach', 'GET', `/v1/athletes/${t.athleteId}/album`);
      expect(album.status, album.text).toBe(200);
      expect(JSON.stringify(album.body)).toContain(t.albumPhotoId);
      for (const photo of [t.mealPhotoId, t.albumPhotoId]) {
        const l = await call(t, 'coach', 'GET', `/v1/photos/${photo}/link`);
        expect(l.status, l.text).toBe(200);
      }
      const sessions = await call(t, 'coach', 'GET', `/v1/athletes/${t.athleteId}/sessions`);
      expect(JSON.stringify(sessions.body)).toContain(t.sessionId);
    });
  });

  it('6b as fotos gravadas no disco local não são JPEG em claro (o objeto guardado é cifrado)', () => {
    const photos = storedFiles().filter((f) => f.includes('/photos/'));
    expect(photos.length).toBeGreaterThanOrEqual(4);
    for (const f of photos) expect([...readFileSync(f).subarray(0, 3)]).not.toEqual([0xff, 0xd8, 0xff]);
  });

  it('7 aluno exporta os dados (rota 97), baixa com a senha (99) e pelo link (100) e confere o conteúdo', async () => {
    await both(async (t) => {
      const r = await call(t, 'athlete', 'POST', '/v1/me/exports', { headers: idem() });
      expect(r.status, r.text).toBe(202);
      t.exportId = r.body.exportId;
    });
    expect(await boss.drain('privacy.export')).toMatchObject({ processed: 2, failed: 0 });
    freePasswords();
    await both(async (t) => {
      // L-46: a rota 99 pede a senha de novo; senha errada não devolve link
      const wrong = await call(t, 'athlete', 'POST', `/v1/me/exports/${t.exportId}/link`, { body: { password: 'senha-errada-ciclo' } });
      expect([wrong.status, wrong.body.url]).toEqual([422, undefined]);
      const l = await call(t, 'athlete', 'POST', `/v1/me/exports/${t.exportId}/link`, { body: { password: PASSWORD } });
      expect(l.status, l.text).toBe(200);
      const d = await fetch(`${baseUrl(app)}${l.body.url}`, { headers: { 'x-forwarded-for': uniqueIp() } }); // rota 100: sem Authorization
      expect(d.status).toBe(200);
      const files = unzipSync(new Uint8Array(await d.arrayBuffer()));
      const text = (p: string) => Buffer.from(files[p] ?? new Uint8Array()).toString('utf8');
      const json = (p: string) => JSON.parse(text(p));
      for (const p of Object.keys(files)) if (p.endsWith('.json')) t.responses.push(text(p)); // o pacote também entra na asserção (a)
      expect(json('dados/conta.json')).toMatchObject({ nome: t.athleteName, email: t.athleteEmail });
      expect(json('dados/refeicoes.json').map((m: any) => [m.id, m.descricao])).toEqual([[t.mealId, `Prato do dia ${MEAL_SENTINEL}`]]);
      expect(json('dados/medidas.json').map((m: any) => [m.id, m.pesoKg])).toEqual([[t.measurementId, WEIGHT_SENTINEL]]);
      expect(json('dados/sessoes.json').map((x: any) => x.id)).toEqual([t.sessionId]);
      expect(json('dados/series.json')).toHaveLength(3);
      expect(json('dados/wod-resultados.json')).toHaveLength(1);
      expect(json('dados/semanas.json')).toHaveLength(1);
      const kinds = json('dados/autorizacoes.json').filter((c: any) => c.decisao === 'granted').map((c: any) => c.tipo).sort();
      expect(kinds).toEqual(['album', 'album_coach', 'health', 'health_diary', 'meal_ai']);
      // fotos decifradas, uma por finalidade, com o id no nome
      const photos = Object.keys(files).filter((p) => p.startsWith('fotos/'));
      expect(photos.some((p) => p.startsWith('fotos/meal/') && p.endsWith(`-${t.mealPhotoId}.jpg`)), 'foto da refeição').toBe(true);
      expect(photos.some((p) => p.startsWith('fotos/album/') && p.endsWith(`-${t.albumPhotoId}.jpg`)), 'foto do álbum').toBe(true);
      for (const p of photos) expect([...files[p]!.subarray(0, 3)], p).toEqual([0xff, 0xd8, 0xff]);
      // manifesto: todo arquivo listado existe; nada da outra equipe no pacote
      for (const f of json('manifest.json').files as Array<{ path: string }>) expect(files[f.path], f.path).toBeDefined();
      const other = t === A ? B : A;
      const all = Object.keys(files).map((p) => (p.endsWith('.jpg') ? p : `${p}\n${text(p)}`)).join('\n');
      for (const v of [other.athleteId, other.mealId, other.sessionId, other.measurementId, other.mealPhotoId, other.albumPhotoId, other.athleteEmail, other.seed.tenantId]) {
        expect(all, `equipe ${other.key} no pacote da ${t.key}`).not.toContain(v);
      }
    });
  });

  it('8 aluno apaga a conta (rota 101, com a senha); privacy.erase corre; as varreduras de erase.spec.ts valem e birth_date fica nulo', async () => {
    idsBeforeErase.A = await idsOf(A.seed.tenantId);
    idsBeforeErase.B = await idsOf(B.seed.tenantId);
    const store = app.get<ObjectStore>(OBJECT_STORE);
    for (const t of [A, B]) {
      t.pdfKey = (await admin.query(`SELECT storage_key FROM pdf_artifacts WHERE week_version_id = $1 AND status = 'ready'`, [t.versionId])).rows[0].storage_key as string;
      expect(await store.exists(t.pdfKey), `${t.key}: PDF antes`).toBe(true);
      expect((await admin.query('SELECT birth_date FROM users WHERE id = $1', [t.athleteId])).rows[0].birth_date).not.toBeNull();
    }
    freePasswords();
    await both(async (t) => {
      const r = await call(t, 'athlete', 'POST', '/v1/me/deletion', { body: { password: PASSWORD }, headers: idem() });
      expect(r.status, r.text).toBe(202);
      t.deletionId = r.body.deletionId;
      expect((await api(app, 'GET', '/v1/me', { token: t.tok.athlete })).status).toBe(401); // as sessões caem na hora (L-42)
    });
    expect(await boss.drain('privacy.erase')).toMatchObject({ processed: 2, failed: 0 });
    // varredura (a) de erase.spec.ts: nenhuma coluna de texto do esquema public guarda o nome, o e-mail ou a sentinela da refeição
    const cols = (await admin.query(
      `SELECT table_name, column_name FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
        WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND c.data_type IN ('text', 'character varying', 'jsonb')`,
    )).rows as Array<{ table_name: string; column_name: string }>;
    expect(cols.length).toBeGreaterThan(50);
    const found: string[] = [];
    for (const { table_name, column_name } of cols) {
      for (const v of [A.athleteName, B.athleteName, A.athleteEmail, B.athleteEmail, MEAL_SENTINEL]) {
        if ((await count(`SELECT count(*) AS n FROM "${table_name}" WHERE "${column_name}"::text ILIKE $1`, [`%${v}%`])) > 0) found.push(`${table_name}.${column_name}:${v}`);
      }
    }
    expect(found).toEqual([]);
    // varredura (d): a fila não tem trabalho cujo objectId é id apagado
    const gone = [A, B].flatMap((t) => [t.mealPhotoId, t.albumPhotoId, t.versionId, t.exportId]);
    expect(await count(`SELECT count(*) AS n FROM pgboss.job WHERE data ->> 'objectId' = ANY($1)`, [gone]), 'trabalhos com id apagado').toBe(0);
    for (const t of [A, B]) {
      // varredura (b): nenhuma tabela com coluna de aluno tem linha dele, exceto as que ficam; a semana publicada e o PDF somem
      const left: string[] = [];
      for (const [tb, c] of USER_COLS) if (!KEEPS.has(tb) && (await count(`SELECT count(*) AS n FROM ${tb} WHERE ${c} = $1`, [t.athleteId])) > 0) left.push(`${tb}.${c}`);
      expect(left, `${t.key}: linhas do aluno`).toEqual([]);
      expect(await count('SELECT count(*) AS n FROM week_versions WHERE id = $1', [t.versionId])).toBe(0);
      expect(await count('SELECT count(*) AS n FROM pdf_artifacts WHERE week_version_id = $1', [t.versionId])).toBe(0);
      expect(await count('SELECT count(*) AS n FROM invites WHERE email = $1', [t.athleteEmail])).toBe(0);
      // varredura (c): o armazenamento não tem foto, exportação nem o PDF da semana
      expect(await store.exists(t.pdfKey), `${t.key}: PDF`).toBe(false);
      expect(await store.exists(`${t.seed.tenantId}/exports/${t.exportId}.bin`), `${t.key}: exportação`).toBe(false);
      const files = storedFiles().join('\n');
      for (const id of [t.mealPhotoId, t.albumPhotoId, t.exportId]) expect(files, `${t.key}: arquivo ${id}`).not.toContain(id);
      // (e) marcador do usuário, com birth_date nulo; o pedido termina done
      const u = (await admin.query('SELECT status, name, email, password_hash, birth_date, last_login_at FROM users WHERE id = $1', [t.athleteId])).rows[0];
      expect(u).toEqual({ status: 'erased', name: 'Usuário apagado', email: `erased-${t.athleteId}@invalid`, password_hash: null, birth_date: null, last_login_at: null });
      expect((await admin.query('SELECT status FROM deletion_requests WHERE id = $1', [t.deletionId])).rows[0].status).toBe('done');
      // o login antigo falha como credencial inválida
      const login = await api<any>(app, 'POST', '/v1/auth/login', { body: { email: t.athleteEmail, password: PASSWORD, client: 'mobile' } });
      expect([login.status, login.body.error.code]).toEqual([401, 'AUTH_INVALID_CREDENTIALS']);
    }
    // o treinador segue trabalhando; o aluno apagado sai da lista dele
    await both(async (t) => {
      const r = await call(t, 'coach', 'GET', '/v1/athletes');
      expect(r.status).toBe(200);
      expect(JSON.stringify(r.body)).not.toContain(t.athleteId);
    });
  });

  it('(a) nenhuma resposta autenticada de uma equipe traz id de linha da outra', async () => {
    // No lugar do interceptor do repositório, o teste guarda o corpo de toda resposta autenticada de cada equipe e procura nele os ids
    // de todas as linhas da outra equipe (toda tabela com `tenant_id` e coluna `id`). Um id da outra equipe numa resposta é uma linha cruzada.
    expect((await tenantTables()).length).toBeGreaterThan(20);
    // ids de agora mais os lidos antes do apagamento do passo 8 (as linhas que o apagamento removeu também contam)
    expect(idsBeforeErase.A.size).toBeGreaterThan(50);
    const idsA = new Set([...await idsOf(A.seed.tenantId), ...idsBeforeErase.A]);
    const idsB = new Set([...await idsOf(B.seed.tenantId), ...idsBeforeErase.B]);
    const uuids = (texts: string[]) => new Set(texts.join('\n').toLowerCase().match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? []);
    const seenA = uuids(A.responses);
    const seenB = uuids(B.responses);
    expect(seenA.size).toBeGreaterThan(20);
    expect(seenB.size).toBeGreaterThan(20);
    expect([...seenA].filter((id) => idsB.has(id)), 'ids da B nas respostas da A').toEqual([]);
    expect([...seenB].filter((id) => idsA.has(id)), 'ids da A nas respostas da B').toEqual([]);
  });

  it('(b) como app com o contexto da A, 0 linhas da B em toda tabela com tenant_id (e o contrário)', async () => {
    const tables = (await admin.query(
      `SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'tenant_id' ORDER BY 1`,
    )).rows.map((r) => r.table_name as string);
    const c = await connect(td.appUrl);
    try {
      for (const [ctx, other] of [[A, B], [B, A]] as const) {
        await c.query('BEGIN');
        await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [ctx.seed.tenantId]);
        const leaks: string[] = [];
        let own = 0;
        for (const tb of tables) {
          await c.query('SAVEPOINT s');
          try {
            const r = await c.query(`SELECT count(*) FILTER (WHERE tenant_id = $1)::int AS other, count(*) FILTER (WHERE tenant_id = $2)::int AS own FROM ${tb}`, [other.seed.tenantId, ctx.seed.tenantId]);
            if (r.rows[0].other > 0) leaks.push(`${tb}: ${r.rows[0].other}`);
            own += r.rows[0].own;
          } catch (e) {
            if ((e as { code?: string }).code !== '42501') throw e; // tabela sem GRANT ao papel app: também não vaza
            await c.query('ROLLBACK TO s');
          }
        }
        await c.query('ROLLBACK');
        expect(leaks, `linhas da equipe ${other.key} vistas no contexto da ${ctx.key}`).toEqual([]);
        expect(own).toBeGreaterThan(50);
      }
      // dado de saúde do aluno da outra equipe, de novo pelo id do aluno
      await c.query('BEGIN');
      await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [A.seed.tenantId]);
      for (const tb of ['meals', 'photos', 'body_measurements', 'injuries', 'pain_alerts']) {
        expect((await c.query(`SELECT count(*)::int AS n FROM ${tb} WHERE athlete_id = $1`, [B.athleteId])).rows[0].n, tb).toBe(0);
      }
      await c.query('ROLLBACK');
    } finally {
      await c.end();
    }
  });

  it('(c) .eml, corpo da IA falsa e corpo do PDF falso sem foto, id de foto, refeição, medida nem dado do aluno fora do necessário', async () => {
    const eml = mails(mailDir).map((m) => m.raw).join('\n');
    expect(eml.length).toBeGreaterThan(0);
    expect(aiBodies.length).toBe(2);
    expect(pdfBodies.length).toBeGreaterThanOrEqual(4); // semana e WOD de cada equipe
    const photoIds = [A.mealPhotoId, A.albumPhotoId, B.mealPhotoId, B.albumPhotoId];
    for (const [name, text] of [['e-mail', eml], ['IA', aiBodies.join('\n')], ['PDF', pdfBodies.join('\n')]] as const) {
      expect(text, name).not.toContain(MEAL_SENTINEL);
      expect(text, name).not.toContain(String(WEIGHT_SENTINEL));
      expect(text, name).not.toMatch(/data:image|\/9j\//); // imagem em base64 (JPEG)
      for (const id of photoIds) expect(text, `${name}: id de foto`).not.toContain(id);
    }
    // A IA não recebe nome nem e-mail de ninguém; o PDF pode levar o nome do aluno (cabeçalho e nome do arquivo), nunca o e-mail.
    const ai = aiBodies.join('\n');
    for (const t of [A, B]) {
      for (const v of [t.athleteName, t.athleteEmail, t.coachEmail, t.athleteId]) expect(ai, `IA: ${v}`).not.toContain(v);
      expect(pdfBodies.join('\n'), 'PDF: e-mail').not.toContain(t.athleteEmail);
    }
  });

  it('(d) o registro capturado não contém as sentinelas, a senha nem token', () => {
    const text = logs.join('\n');
    expect(logs.length).toBeGreaterThan(10);
    for (const s of [MEAL_SENTINEL, String(WEIGHT_SENTINEL), ATHLETE_EMAIL_A, PASSWORD]) expect(text, s).not.toContain(s);
    for (const t of [A, B]) {
      for (const tok of Object.values(t.tok)) {
        expect(text).not.toContain(tok);
        expect(text).not.toContain(tok.split('.')[1]!);
      }
    }
  });

  it('(e) audit_log tem o ator e o aluno em cada leitura de saúde e abertura de foto', async () => {
    for (const t of [A, B]) {
      const rows = (await admin.query(
        `SELECT action, actor_kind, actor_user_id, subject_user_id, meta FROM audit_log
          WHERE tenant_id = $1 AND action IN ('access.health_read', 'access.photo_view') AND occurred_at >= $2 ORDER BY occurred_at, id`,
        [t.seed.tenantId, t0],
      )).rows;
      // Leitura pelo treinador: ator é o treinador. Leitura pela tarefa da IA (forSystem): ator é o sistema, sem usuário.
      for (const r of rows) {
        expect(r.subject_user_id, `${t.key}: titular de ${r.action}`).toBe(t.athleteId);
        if (r.actor_kind === 'user') expect(r.actor_user_id, `${t.key}: ator de ${r.action}`).toBe(t.coachId);
        else expect([r.actor_kind, r.actor_user_id], `${t.key}: ator de sistema`).toEqual(['system', null]);
      }
      const coachReads = rows.filter((r) => r.action === 'access.health_read' && r.actor_kind === 'user').map((r) => r.meta.reason as string);
      expect(coachReads.length, `${t.key}: leituras de saúde do treinador`).toBeGreaterThanOrEqual(3); // 84, 85 e 92 no passo 6
      const views = new Set(rows.filter((r) => r.action === 'access.photo_view').map((r) => r.meta.purpose as string));
      expect([...views].sort(), `${t.key}: aberturas de foto`).toEqual(['album', 'meal']);
      expect(rows.some((r) => r.actor_kind === 'system'), `${t.key}: leitura da IA registrada`).toBe(true);
    }
  });
});
