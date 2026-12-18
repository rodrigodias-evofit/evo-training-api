/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-026, critério 9: a foto do álbum nunca sai. Com uma foto de álbum guardada e o ciclo (semana pedida à IA falsa, aprovação, PDF pelo
// cliente falso, convite por e-mail em arquivo, análise de refeição pela IA falsa), nenhum corpo entregue à IA e ao PDF, nem arquivo .eml,
// leva o id, a chave de armazenamento, o sha256 ou os bytes (base64) da foto de álbum. Imagens fictícias (test/support/fake-image.ts).
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PhotoService } from '../../../src/modules/media/index.js';
import { Db } from '../../../src/platform/db/index.js';
import { gradientJpeg, solidJpeg } from '../../support/fake-image.js';
import { grantConsent } from '../../support/seed-full.js';
import { ATHLETE_ROLES, createInvite, mails, newMailDir } from '../../support/team-flows.js';
import { freeUploads, mealOp, syncBatch, upload } from '../../media/support.js';
import { analyze, drainMeal } from '../../nutrition/analysis/support.js';
import { buildPdfWorld, runJob, type PdfWorld } from '../../pdf/support.js';
import { approve } from '../../weeks/approve/support.js';
import { createWeek } from '../../weeks/harness.js';

let w: PdfWorld;
let mailDir: string;
/** O mundo do PDF expõe a API em `w.ai.app`; os apoios de mídia e refeição só precisam de `app`. */
let mw: any;
beforeAll(async () => {
  mailDir = newMailDir();
  w = await buildPdfWorld('album_egress', { MAIL_DIR: mailDir });
  mw = { app: w.ai.app };
}, 180_000);
afterAll(async () => {
  await w?.close();
  if (mailDir) rmSync(mailDir, { recursive: true, force: true });
});

const kindVersion = async (kind: string) => (await w.admin.query('SELECT max(version)::int AS v FROM consent_texts WHERE kind = $1', [kind])).rows[0].v as number;
const code = (r: { status: number; body: any }) => [r.status, r.body?.error?.code];

describe('a foto do álbum não sai por IA, PDF nem e-mail (critério 9)', () => {
  it('ciclo completo: corpos da IA falsa e do PDF falso e os .eml não levam id, chave, sha256 nem bytes da foto de álbum', async () => {
    const A = w.A;
    for (const k of ['album', 'meal_ai']) await grantConsent(w.admin, A.tenantId, A.athleteId, k, 'granted', await kindVersion(k)); // (f) vem do seed
    await w.admin.query(`UPDATE feature_flags SET enabled = true WHERE key = 'real_photo_ai'`);

    // Espiões: guardam tudo o que vai para a IA falsa e para o PDF falso.
    const sent: string[] = [];
    const keep = (label: string, args: unknown[]) => { sent.push(`${label}:${JSON.stringify(args)}`); };
    const fakeAi = w.ai.fake;
    const gen = fakeAi.generateWeek.bind(fakeAi);
    const meal = fakeAi.analyzeMeal.bind(fakeAi);
    const fat = fakeAi.estimateBodyFat.bind(fakeAi);
    const spyWeek = vi.spyOn(fakeAi, 'generateWeek').mockImplementation((req, ctx) => { keep('ai.week', [req, ctx]); return gen(req, ctx); });
    const spyMeal = vi.spyOn(fakeAi, 'analyzeMeal').mockImplementation((req, ctx) => { keep('ai.meal', [req, ctx]); return meal(req, ctx); });
    const spyFat = vi.spyOn(fakeAi, 'estimateBodyFat').mockImplementation((req) => { keep('ai.bodyfat', [req]); return fat(req); });
    const render = w.fake.render.bind(w.fake);
    const spyPdf = vi.spyOn(w.fake, 'render').mockImplementation((kind, body, ctx) => { keep(`pdf.${kind}`, [body, ctx]); return render(kind, body, ctx); });

    try {
      // 1. Foto de álbum pela rota 88.
      const sentJpeg = await gradientJpeg(160, 120);
      freeUploads(mw);
      const up = await upload(mw, A.tokens.athlete, sentJpeg, { purpose: 'album', angle: 'front', takenOn: '2026-11-04' });
      expect(up.status, up.text).toBe(201);
      const albumId = up.body.id as string;
      const row = (await w.admin.query('SELECT storage_key, encode(sha256, \'hex\') AS sha FROM photos WHERE id = $1', [albumId])).rows[0];
      const cipher = await w.store.get(row.storage_key);
      const cipher64 = cipher.toString('base64');
      const sent64 = sentJpeg.toString('base64');
      const needles: Array<[string, string]> = [
        ['id', albumId], ['id sem hífen', albumId.replace(/-/g, '')], ['storage_key', row.storage_key], ['sha256', row.sha],
        ['base64 do objeto (início)', cipher64.slice(0, 48)], ['base64 do objeto (meio)', cipher64.slice(Math.floor(cipher64.length / 2), Math.floor(cipher64.length / 2) + 48)],
        ['base64 do JPEG enviado (meio)', sent64.slice(Math.floor(sent64.length / 2), Math.floor(sent64.length / 2) + 48)],
      ];

      // 2. Semana pedida à IA falsa e aprovada; PDF pelo cliente falso.
      const wk = await createWeek(w, { startDate: '2041-01-07', intent: 'progredir', startedFrom: 'ai', restrictionConfirmed: true });
      expect(wk.status, wk.text).toBe(202);
      expect(await w.boss.drain('ai.week')).toMatchObject({ processed: 1, failed: 0 });
      await w.admin.query(`UPDATE week_items SET change_state = 'confirmed' WHERE change_state = 'pending'`);
      const ok = await approve(w, wk.body.versionId);
      expect(ok.status, ok.text).toBe(200);
      const artifact = (await w.admin.query('SELECT id FROM pdf_artifacts WHERE week_version_id = $1', [wk.body.versionId])).rows[0].id as string;
      await runJob(w, artifact);

      // 3. Convite por e-mail (FileMailSender grava .eml).
      const inv = await createInvite(w.ai.app, A.tokens.admin, { email: `convite-${randomUUID().slice(0, 8)}@exemplo.test`, roles: ATHLETE_ROLES, coachId: A.coachId });
      expect(inv.status, inv.text).toBe(201);

      // 4. Análise de refeição pela IA falsa (foto de refeição, outra imagem).
      freeUploads(mw);
      const mealUp = await upload(mw, A.tokens.athlete, await solidJpeg(), { purpose: 'meal' });
      expect(mealUp.status, mealUp.text).toBe(201);
      const mealId = randomUUID();
      expect((await syncBatch(mw, [mealOp(mealId, { photoId: mealUp.body.id })], A.tokens.athlete)).body.results[0]).toMatchObject({ result: 'applied' });
      expect((await analyze(mw, A.tokens.athlete, mealId)).status).toBe(202);
      await drainMeal(w as any);

      // Houve tráfego de verdade em cada saída.
      expect(spyWeek).toHaveBeenCalled();
      expect(spyMeal).toHaveBeenCalled();
      expect(spyPdf).toHaveBeenCalled();
      expect(spyFat).not.toHaveBeenCalled();
      const emails = mails(mailDir);
      expect(emails.length).toBeGreaterThan(0);

      const haystacks: Array<[string, string]> = [...sent.map((s, i) => [`chamada ${i} ${s.slice(0, s.indexOf(':'))}`, s] as [string, string]), ...emails.map((m) => [m.file, m.raw] as [string, string])];
      const leaks = haystacks.flatMap(([where, text]) => needles.filter(([, n]) => text.includes(n)).map(([what]) => `${what} em ${where}`));
      expect(leaks).toEqual([]);
    } finally {
      spyWeek.mockRestore();
      spyMeal.mockRestore();
      spyFat.mockRestore();
      spyPdf.mockRestore();
    }
  });

  it('refeição apontando para foto de álbum: a sincronização grava sem a foto e a análise responde 422; readMealPhotoBytes lança ALBUM_NEVER_LEAVES', async () => {
    const A = w.A;
    freeUploads(mw);
    const up = await upload(mw, A.tokens.athlete, await gradientJpeg(), { purpose: 'album', angle: 'side', takenOn: '2026-11-05' });
    expect(up.status, up.text).toBe(201);
    const albumId = up.body.id as string;
    // A sincronização não liga a foto de álbum à refeição: grava a refeição sem foto e avisa (`photoDropped`, L-47).
    const syncedId = randomUUID();
    const viaSync = await syncBatch(mw, [mealOp(syncedId, { photoId: albumId })], A.tokens.athlete);
    expect(viaSync.body.results[0]).toMatchObject({ result: 'applied', photoDropped: true });
    expect((await w.admin.query('SELECT photo_id FROM meals WHERE id = $1', [syncedId])).rows[0].photo_id).toBeNull();
    const mealId = (await w.admin.query(
      `INSERT INTO meals (tenant_id, athlete_id, eaten_at, kind, photo_id) VALUES ($1, $2, '2026-11-05T12:00:00Z', 'lunch', $3) RETURNING id`, // descrição cifrada vazia: o teste não a lê
      [A.tenantId, A.athleteId, albumId],
    )).rows[0].id as string;
    const calls = vi.spyOn(w.ai.fake, 'analyzeMeal');
    try {
      expect(code(await analyze(mw, A.tokens.athlete, mealId))).toEqual([422, 'VALIDATION_FAILED']);
      await drainMeal(w as any);
      expect(calls).not.toHaveBeenCalled();
    } finally {
      calls.mockRestore();
    }
    const photos = w.ai.app.get(PhotoService);
    await expect(w.ai.app.get(Db).asTenant(A.tenantId, () => photos.readMealPhotoBytes(albumId))).rejects.toThrow('ALBUM_NEVER_LEAVES');
  });
});

describe('varredura de texto das saídas (critério 9)', () => {
  const ROOT = new URL('../../..', import.meta.url).pathname;
  function* walk(dir: string): Generator<string> {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) yield* walk(p);
      else if (/\.ts$/.test(name) && !name.endsWith('.spec.ts')) yield p;
    }
  }
  const EGRESS = ['src/modules/ai', 'src/modules/pdf', 'src/platform/mail'];
  const files = EGRESS.flatMap((d) => [...walk(join(ROOT, d))]).map((p) => ({ rel: relative(ROOT, p), src: readFileSync(p, 'utf8') }));

  it('nenhum arquivo de src/modules/ai, src/modules/pdf e src/platform/mail importa media', () => {
    expect(files.length).toBeGreaterThan(10);
    const bad: string[] = [];
    for (const f of files) for (const m of f.src.matchAll(/from '(\.[^']+)'/g)) {
      const target = relative(ROOT, resolve(dirname(join(ROOT, f.rel)), m[1]!));
      if (target.startsWith('src/modules/media')) bad.push(f.rel);
    }
    expect(bad).toEqual([]);
  });
  it('nenhum deles cita album (nem em comentário)', () => {
    expect(files.filter((f) => /album|álbum/i.test(f.src)).map((f) => f.rel)).toEqual([]);
  });
});
