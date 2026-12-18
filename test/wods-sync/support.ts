/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Apoio dos testes da HIST-ET-022: o ambiente dos testes de WOD (duas equipes, API no ar), com armazenamento em pasta temporária,
// cliente de PDF falso e atalhos para publicar WOD, rodar o trabalho `pdf.render` e enviar lotes de sincronização.
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PdfRenderJob } from '../../src/modules/pdf/app/pdf-render.job.js';
import { FakePdfClient } from '../../src/modules/pdf/infra/fake-pdf.client.js';
import { PDF_CLIENT } from '../../src/modules/pdf/infra/pdf.client.js';
import { Db } from '../../src/platform/db/index.js';
import { TenantJob } from '../../src/platform/queue/index.js';
import { OBJECT_STORE, type ObjectStore } from '../../src/platform/storage/index.js';
import { SyncRateLimiter } from '../../src/platform/sync/index.js';
import type { TeamSeed } from '../support/seed-full.js';
import { movement, setup, wodBody, type Env, type MovementIn } from '../wods/support.js';

export interface World extends Env {
  dir: string;
  fake: FakePdfClient;
  store: ObjectStore;
}

export async function buildWorld(label: string): Promise<World> {
  const dir = await mkdtemp(join(tmpdir(), 'evo-wod-test-'));
  process.env.STORAGE_DIR = dir; // lido pela configuração ao subir a API
  const env = await setup(label, true); // leituras reais da ficha (quadro e equipamento)
  const close = env.close;
  return {
    ...env, dir, fake: env.app.get<FakePdfClient>(PDF_CLIENT), store: env.app.get<ObjectStore>(OBJECT_STORE),
    close: async () => { await close(); await rm(dir, { recursive: true, force: true }); },
  };
}

export const idem = (): Record<string, string> => ({ 'idempotency-key': randomUUID() });

/** Cria o WOD pela rota 75 (rascunho) e, com `publish`, publica pela rota 78. Devolve o id. */
export async function mkWod(
  w: World, opts: { t?: TeamSeed; publish?: boolean; over?: Record<string, unknown>; movements?: MovementIn[] } = {},
): Promise<string> {
  const t = opts.t ?? w.A;
  const moves = (opts.movements ?? [{}]).map((m) => movement(t.ids.exerciseFreeId!, m));
  const made = await w.send('POST', '/v1/wods', t.tokens.coach, wodBody(moves, opts.over ?? {}));
  if (made.status !== 201) throw new Error(`criar WOD: ${made.status} ${made.text}`);
  if (opts.publish ?? true) {
    const p = await w.send('POST', `/v1/wods/${made.body.id}/publish`, t.tokens.coach, {}, idem());
    if (p.status !== 200) throw new Error(`publicar WOD: ${p.status} ${p.text}`);
  }
  return made.body.id as string;
}

/** WOD publicado há `days` dias: nasce rascunho e a data entra junto da publicação (o banco recusa mudar o WOD publicado). */
export async function wodPublishedDaysAgo(w: World, days: number, over: Record<string, unknown> = {}): Promise<string> {
  const id = await mkWod(w, { publish: false, over });
  await w.admin.query(`UPDATE wods SET state = 'published', published_at = now() - make_interval(days => $2::int) WHERE id = $1`, [id, days]);
  return id;
}

export const artifactsOfWod = async (w: World, wodId: string): Promise<any[]> =>
  (await w.admin.query('SELECT * FROM pdf_artifacts WHERE wod_id = $1 ORDER BY created_at, id', [wodId])).rows;
export const artifactRow = async (w: World, id: string): Promise<any> => (await w.admin.query('SELECT * FROM pdf_artifacts WHERE id = $1', [id])).rows[0];
export const jobsFor = async (w: World, objectId: string): Promise<number> =>
  Number((await w.admin.query("SELECT count(*) AS n FROM pgboss.job WHERE name = 'pdf.render' AND data->>'objectId' = $1", [objectId])).rows[0].n);

/** Trata um trabalho `pdf.render` como a fila trata (equipe e contexto da carga), direto no trabalhador. */
export function runJob(w: World, artifactId: string, tenantId: string = w.A.tenantId, requestId = 'req-wod'): Promise<void> {
  const job = w.app.get(PdfRenderJob);
  return TenantJob(w.app.get(Db), (p) => job.handle(p))([{ data: { tenantId, objectId: artifactId, requestId } }]);
}

/** Publica e gera o PDF (cenário `ok` do cliente falso). Devolve o WOD e o artefato. */
export async function readyWod(w: World, opts: Parameters<typeof mkWod>[1] = {}): Promise<{ wodId: string; artifactId: string }> {
  const wodId = await mkWod(w, opts);
  const [a] = await artifactsOfWod(w, wodId);
  w.fake.setScenario('ok');
  await runJob(w, a.id, (opts.t ?? w.A).tenantId);
  return { wodId, artifactId: a.id as string };
}

// ---- sincronização (rota 64) ----
export interface Op { seq: number; entity: string; id: string; rev: number; deleted: boolean; data: unknown }
let seq = 0;
export const op = (data: unknown, over: Partial<Op> = {}): Op => ({ seq: seq++, entity: 'wod_result', id: randomUUID(), rev: 1, deleted: false, data, ...over });
export const timeData = (wodId: string, over: Record<string, unknown> = {}) => ({
  wodId, scale: 'rx', resultKind: 'time', timeMs: 600_000, rounds: null, extraReps: null, loadKg: null, performedAt: '2026-11-02T10:00:00.000Z', ...over, // no passado: a hora do aparelho fica como veio
});

/** Esvazia a janela do limite de lotes (30 por minuto por usuário). */
export const freeLimiter = (w: World): void => { (w.app.get(SyncRateLimiter) as unknown as { hits: Map<string, number[]> }).hits.clear(); };

export async function batch(w: World, ops: Op[], token: string): Promise<any[]> {
  freeLimiter(w);
  const r = await w.send('POST', '/v1/sync/batch', token, { ops });
  if (r.status !== 200) throw new Error(`lote respondeu ${r.status}: ${r.text.slice(0, 300)}`);
  return r.body.results;
}
export const one = async (w: World, o: Op, token: string): Promise<any> => (await batch(w, [o], token))[0];

export const resultRows = async (w: World, where: string, args: unknown[]): Promise<any[]> =>
  (await w.admin.query(`SELECT id, athlete_id, wod_id, client_rev, time_ms, rounds, extra_reps, load_kg::text AS load_kg, scale, result_kind, deleted_at FROM wod_results WHERE ${where} ORDER BY created_at, id`, args)).rows;
