/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Apoio dos testes da HIST-ET-025 (medidas). Usa o mundo da HIST-ET-023: duas equipes do seed, a API inteira e o relógio ajustável.
import pg from 'pg';
import { api } from '../support/app.js';
import type { MediaWorld } from '../media/support.js';

export { buildMediaWorld as buildBodyWorld, count, decide, syncBatch, type MediaWorld as BodyWorld } from '../media/support.js';

let seq = 5000;
/** Operação `measurement`. `data: null` manda `{}` (para apagar). */
export const measOp = (id: string, data: Record<string, unknown> | null, over: { rev?: number; deleted?: boolean } = {}) => ({
  seq: seq++, entity: 'measurement', id, rev: over.rev ?? 1, deleted: over.deleted ?? false,
  data: data === null ? {} : { measuredOn: '2026-11-08', weightKg: 78.9, waistCm: 82, hipCm: null, chestCm: null, armCm: null, thighCm: null, ...data },
});

/** Rota 92. `query` começa com `?`. */
export const listMeasurements = (w: MediaWorld, token: string, athleteId = 'me', query = '') =>
  api<any>(w.app, 'GET', `/v1/athletes/${athleteId}/measurements${query}`, { token });

export const consentErr = (r: { status: number; body: any }) => [r.status, r.body?.error?.code, r.body?.error?.details?.[0]?.kinds];

/** Linha de `body_measurements` lida como evo_migrator (números como texto, com a casa decimal do banco). */
export const measRow = async (w: MediaWorld, id: string) =>
  (await w.admin.query(
    `SELECT athlete_id, tenant_id, client_rev, measured_on::text AS measured_on, weight_kg::text AS weight_kg, waist_cm::text AS waist_cm, thigh_cm::text AS thigh_cm
     FROM body_measurements WHERE id = $1`,
    [id],
  )).rows[0];

/** Roda uma instrução como papel `app` com a equipe pedida e devolve o código do erro (ou 'ok'). Sempre desfaz. */
export async function asApp(w: MediaWorld, tenantId: string, sql: string, args: unknown[] = []): Promise<string> {
  const c = new pg.Client({ connectionString: w.td.appUrl });
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    await c.query(sql, args);
    return 'ok';
  } catch (e) {
    return (e as { code?: string }).code ?? 'sem-codigo';
  } finally {
    await c.query('ROLLBACK').catch(() => undefined);
    await c.end();
  }
}

/** Data UTC deslocada em dias a partir de `base` (AAAA-MM-DD). */
export const utcDay = (base: Date, days: number): string => new Date(base.getTime() + days * 86_400_000).toISOString().slice(0, 10);
