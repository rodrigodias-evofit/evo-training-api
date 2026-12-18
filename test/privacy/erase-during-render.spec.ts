// Auditoria final da v0.7.0 (achado MEDIUM): o apagamento da conta pode terminar enquanto o serviço de PDF renderiza.
// O trabalho grava o arquivo depois que a linha do artefato sumiu; antes, o arquivo ficava no armazenamento sem dono.
// Agora a fase 3 vê que a linha não existe e apaga a chave fora da transação.
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PdfRenderJob } from '../../src/modules/pdf/app/pdf-render.job.js';
import { FAKE_PDF_BYTES, type FakePdfClient } from '../../src/modules/pdf/infra/fake-pdf.client.js';
import { PDF_CLIENT } from '../../src/modules/pdf/infra/pdf.client.js';
import { Db } from '../../src/platform/db/index.js';
import { TenantJob } from '../../src/platform/queue/index.js';
import { pdfKey } from '../../src/platform/storage/index.js';
import { buildPrivacyWorld, freePasswords, person, requestDeletion, TEST_PASSWORD, type PrivacyWorld } from './support.js';

let w: PrivacyWorld;
beforeAll(async () => { w = await buildPrivacyWorld('priverender'); }, 120_000);
afterAll(async () => { await w?.close(); });
afterEach(() => { vi.restoreAllMocks(); });

/** Semana publicada com um dia e um item, e o artefato `pending` dela (como a aprovação deixa). */
async function publishedWithArtifact(athleteId: string): Promise<{ versionId: string; artifactId: string }> {
  const t = w.A;
  const c = w.admin;
  const weekId = (await c.query(`INSERT INTO weeks (tenant_id, athlete_id, coach_id, start_date) VALUES ($1, $2, $3, '2039-02-07') RETURNING id`, [t.tenantId, athleteId, t.coachId])).rows[0].id as string;
  const versionId = (await c.query(
    `INSERT INTO week_versions (tenant_id, week_id, version_no, state, intent, phase, source, started_from, method_version, created_by, approved_by, approved_at, published_at, change_summary)
     VALUES ($1, $2, 1, 'draft', 'progredir', 'base', 'manual', 'empty', 'method-v1', $3, $3, now(), now(), 'Adicionado: 1') RETURNING id`,
    [t.tenantId, weekId, t.coachId],
  )).rows[0].id as string;
  const day = (await c.query(`INSERT INTO week_days (tenant_id, version_id, day_index, parts) VALUES ($1, $2, 1, 1) RETURNING id`, [t.tenantId, versionId])).rows[0].id as string;
  const block = (await c.query(`INSERT INTO week_blocks (tenant_id, day_id, part, position, kind) VALUES ($1, $2, 1, 0, 'strength') RETURNING id`, [t.tenantId, day])).rows[0].id as string;
  await c.query(`INSERT INTO week_items (tenant_id, block_id, position, exercise_id, sets, reps, load_kind, origin) VALUES ($1, $2, 0, $3, 3, 8, 'none', 'coach')`, [t.tenantId, block, t.ids.exerciseId]);
  await c.query(`UPDATE week_versions SET state = 'published' WHERE id = $1`, [versionId]);
  const artifactId = randomUUID();
  await c.query(`INSERT INTO pdf_artifacts (id, tenant_id, kind, week_version_id, status) VALUES ($1, $2, 'week', $3, 'pending')`, [artifactId, t.tenantId, versionId]);
  return { versionId, artifactId };
}

describe('apagamento da conta durante a renderização do PDF', () => {
  it('cliente falso bloqueado, apagamento até done, liberar: a linha não existe e a chave não fica no armazenamento', async () => {
    await freePasswords(w);
    const p = await person(w);
    const { artifactId } = await publishedWithArtifact(p.id);
    const key = pdfKey(w.A.tenantId, artifactId);

    // O serviço de PDF falso só responde quando o teste liberar.
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let entered!: () => void;
    const rendering = new Promise<void>((r) => { entered = r; });
    const fake = w.app.get<FakePdfClient>(PDF_CLIENT);
    vi.spyOn(fake, 'render').mockImplementation(async (kind) => {
      entered();
      await gate;
      return { status: 'ok', pdf: FAKE_PDF_BYTES, qa: { ok: true, pages: kind === 'wod' ? 1 : 4, links: { expected: 0, actual: 0, with_entities: 0 }, slack: [], movement_lines: [], theme: { accent_hex: '#6B7280', fallback: true, text_on_accent: 4.83, accent_on_background: 3.93 }, problems: [] } };
    });

    const job = w.app.get(PdfRenderJob);
    const run = TenantJob(w.app.get(Db), (payload) => job.handle(payload))([{ data: { tenantId: w.A.tenantId, objectId: artifactId, requestId: 'req-apagar' } }]);
    await rendering; // fase 1 concluída: o artefato está `rendering` e o serviço está ocupado

    const r = await requestDeletion(w, p.token, TEST_PASSWORD);
    expect(r.status, r.text).toBe(202);
    expect((await w.boss.drain('privacy.erase')).failed).toBe(0);
    expect((await w.admin.query('SELECT status FROM deletion_requests WHERE user_id = $1', [p.id])).rows[0].status).toBe('done');
    expect((await w.admin.query('SELECT count(*)::int AS n FROM pdf_artifacts WHERE id = $1', [artifactId])).rows[0].n).toBe(0);

    release();
    await expect(run).resolves.toBeUndefined();
    expect(await w.store.exists(key)).toBe(false);
  }, 60_000);
});
