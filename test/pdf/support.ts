/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Apoio dos testes do PDF da semana (HIST-ET-017): mundo com fila de teste, armazenamento em pasta temporária e cliente de PDF falso.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { PdfRenderJob } from '../../src/modules/pdf/app/pdf-render.job.js';
import { FakePdfClient } from '../../src/modules/pdf/infra/fake-pdf.client.js';
import { PDF_CLIENT } from '../../src/modules/pdf/infra/pdf.client.js';
import { TenantJob } from '../../src/platform/queue/index.js';
import { OBJECT_STORE, type ObjectStore } from '../../src/platform/storage/index.js';
import { api } from '../support/app.js';
import type { TeamSeed } from '../support/seed-full.js';
import { approve, draftWeek, freeExercises, putTree, type ItemSpec } from '../weeks/approve/support.js';
import { buildWeeksWorld, idem, publishedWeek, type WeeksWorld } from '../weeks/harness.js';

export interface PdfWorld extends WeeksWorld {
  dir: string;
  fake: FakePdfClient;
  store: ObjectStore;
  ex: string[];
}

export async function buildPdfWorld(label: string, env: Record<string, string> = {}): Promise<PdfWorld> {
  const dir = await mkdtemp(join(tmpdir(), 'evo-pdf-test-'));
  const w = await buildWeeksWorld(label, { STORAGE_DIR: dir, ...env });
  const close = w.close;
  return {
    ...w, dir, fake: w.ai.app.get<FakePdfClient>(PDF_CLIENT), store: w.ai.app.get<ObjectStore>(OBJECT_STORE), ex: await freeExercises(w, w.A, 12),
    close: async () => { await close(); await rm(dir, { recursive: true, force: true }); },
  };
}

/** Corpo do contrato como esquema Zod, montado do próprio JSON Schema (sem dependência nova). */
export const contractSchema = z.fromJSONSchema(JSON.parse(readFileSync(new URL('../../contract/pdf-render.v1.schema.json', import.meta.url), 'utf8')));

export const payloadOf = (objectId: string, tenantId: string, requestId = 'req-teste') => ({ tenantId, objectId, requestId });

/** Trata um trabalho `pdf.render` como a fila trata (equipe e contexto certos), direto no trabalhador. Lança se o trabalhador lançar. */
export function runJob(w: PdfWorld, artifactId: string, t: TeamSeed = w.A, requestId = 'req-teste'): Promise<void> {
  const job = w.ai.app.get(PdfRenderJob);
  return TenantJob(w.ai.db, (p) => job.handle(p))([{ data: payloadOf(artifactId, t.tenantId, requestId) }]);
}

export const artifactRow = async (w: PdfWorld, id: string): Promise<any> =>
  (await w.admin.query('SELECT * FROM pdf_artifacts WHERE id = $1', [id])).rows[0];
export const artifactsOf = async (w: PdfWorld, versionId: string): Promise<any[]> =>
  (await w.admin.query('SELECT * FROM pdf_artifacts WHERE week_version_id = $1 ORDER BY created_at, id', [versionId])).rows;
export const jobsFor = async (w: PdfWorld, objectId: string): Promise<number> =>
  Number((await w.admin.query("SELECT count(*) AS n FROM pgboss.job WHERE name = 'pdf.render' AND data->>'objectId' = $1", [objectId])).rows[0].n);

/** Semana criada e aprovada pela rota 56 (cria o artefato `pending` e o trabalho). */
export async function approvedWeek(w: PdfWorld, start: string, items?: ItemSpec[], t: TeamSeed = w.A): Promise<{ versionId: string; weekId: string; artifactId: string }> {
  const { versionId, weekId } = await draftWeek(w, { start, items: items ?? [{ exerciseId: w.ex[0]! }, { exerciseId: w.ex[1]! }], t });
  const r = await approve(w, versionId, undefined, { token: t.tokens.coach });
  if (r.status !== 200) throw new Error(`aprovação falhou: ${r.status} ${r.text}`);
  const rows = await artifactsOf(w, versionId);
  return { versionId, weekId, artifactId: rows[0].id as string };
}

/** Semana publicada sem passar pela aprovação (com ou sem resumo). `summary: undefined` deixa o resumo nulo. */
export function publishedNoApprove(w: PdfWorld, start: string, opts: { summary?: string | null; t?: TeamSeed; items?: ItemSpec[] } = {}): Promise<{ versionId: string; weekId: string }> {
  const t = opts.t ?? w.A;
  return publishedWeek(w, start, 'progredir', 'base', t, async (versionId) => {
    await putTree(w, t, versionId, opts.items ?? [{ exerciseId: w.ex[0]! }]);
    if (opts.summary !== undefined) await w.admin.query('UPDATE week_versions SET change_summary = $2 WHERE id = $1', [versionId, opts.summary]);
  });
}

/** Insere um artefato direto no banco (dono do banco), no estado pedido. */
export async function insertArtifact(w: PdfWorld, versionId: string, status: string, over: Record<string, unknown> = {}, t: TeamSeed = w.A): Promise<string> {
  const id = randomUUID();
  const cols = { id, tenant_id: t.tenantId, kind: 'week', week_version_id: versionId, status, ...over };
  const keys = Object.keys(cols);
  await w.admin.query(`INSERT INTO pdf_artifacts (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(cols));
  return id;
}

export const requestPdf = (w: PdfWorld, versionId: string, token: string, headers: Record<string, string> = idem()) =>
  api<any>(w.ai.app, 'POST', `/v1/week-versions/${versionId}/pdf`, { token, body: {}, headers });
export const getPdf = (w: PdfWorld, versionId: string, token: string, meta = false) =>
  api<any>(w.ai.app, 'GET', `/v1/week-versions/${versionId}/pdf${meta ? '?meta=1' : ''}`, { token });

export interface CItem { ex: string; sets?: number; reps?: number; perSide?: boolean; durationSec?: number; distanceM?: number; calories?: number; loadKind?: string; loadValue?: number; note?: string }
export interface CBlock { part?: 1 | 2; kind: string; title?: string; format?: string; params?: Record<string, number>; description?: string; items: CItem[] }
export interface CDay { dayIndex: number; title?: string; parts?: 1 | 2; blocks: CBlock[] }

/** Semana publicada com a árvore dada (cada bloco com os itens dados), com ou sem resumo, `intent` e `phase` à escolha. */
export async function customWeek(
  w: PdfWorld, start: string, days: CDay[], opts: { t?: TeamSeed; intent?: string; phase?: string; summary?: string | null } = {},
): Promise<{ versionId: string; weekId: string }> {
  const t = opts.t ?? w.A;
  const weekId = (await w.admin.query('INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, $4) RETURNING id', [t.tenantId, t.athleteId, t.coachId, start])).rows[0].id as string;
  const versionId = (await w.admin.query(
    `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by, approved_by, approved_at, published_at, change_summary)
     VALUES ($1, $2, 1, 'draft', $3, $4, 'manual', 'empty', 'method-v1', $5, $6, now(), now(), $7) RETURNING id`,
    [t.tenantId, weekId, opts.intent ?? 'progredir', opts.phase ?? 'base', t.coachId, t.adminId, opts.summary === undefined ? 'Subiu: 0 · Desceu: 0 · Trocado: 0 · Adicionado: 1 · Removido: 0' : opts.summary],
  )).rows[0].id as string;
  for (const d of days) {
    const dayId = (await w.admin.query('INSERT INTO week_days (tenant_id, version_id, day_index, title, parts) VALUES ($1, $2, $3, $4, $5) RETURNING id', [t.tenantId, versionId, d.dayIndex, d.title ?? null, d.parts ?? 1])).rows[0].id as string;
    let pos = 0;
    for (const b of d.blocks) {
      const blockId = (await w.admin.query(
        'INSERT INTO week_blocks (tenant_id, day_id, part, position, kind, title, format, format_params, description) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id',
        [t.tenantId, dayId, b.part ?? 1, pos++, b.kind, b.title ?? null, b.format ?? null, JSON.stringify(b.params ?? {}), b.description ?? null],
      )).rows[0].id as string;
      let ip = 0;
      for (const i of b.items) {
        await w.admin.query(
          `INSERT INTO week_items (tenant_id, block_id, position, exercise_id, sets, reps, per_side, duration_sec, distance_m, calories, load_kind, load_value, note, origin)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'coach')`,
          [t.tenantId, blockId, ip++, i.ex, i.sets ?? null, i.reps ?? null, i.perSide ?? false, i.durationSec ?? null, i.distanceM ?? null, i.calories ?? null, i.loadKind ?? 'none', i.loadValue ?? null, i.note ?? null],
        );
      }
    }
  }
  await w.admin.query("UPDATE week_versions SET state = 'published' WHERE id = $1", [versionId]);
  return { versionId, weekId };
}

/** Monta o corpo pelo provedor da semana, como a fase 1 do trabalho (equipe no contexto, dentro de transação). */
export async function buildBody(w: PdfWorld, versionId: string, t: TeamSeed = w.A): Promise<{ body: any; fileName: string; artifactId: string }> {
  const artifactId = await insertArtifact(w, versionId, 'pending', {}, t);
  const { PdfPayloadRegistry } = await import('../../src/modules/pdf/app/payload-registry.js');
  const provider = w.ai.app.get(PdfPayloadRegistry).get('week');
  const r = await w.ai.db.asTenant(t.tenantId, () => w.ai.db.transaction(() => provider.build({ tenantId: t.tenantId, artifactId, requestId: 'req-corpo' })));
  return { body: r.body, fileName: r.fileName, artifactId };
}
