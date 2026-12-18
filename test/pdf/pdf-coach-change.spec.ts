// Auditoria final da v0.7.0 (achado HIGH): o trabalho `pdf.render` usava o treinador que criou a semana (`weeks.coach_id`, que nunca muda).
// Com o aluno passado a outro treinador, o gate negava, o erro caía como transitório e o PDF nunca chegava. Agora vale o vínculo ativo de hoje,
// e a negação do AccessGate dentro de `build` é permanente: uma execução só, sem repetir.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessGate } from '../../src/modules/access/index.js';
import { ForbiddenError, NotFoundError } from '../../src/platform/errors/index.js';
import { approve, draftWeek, stateOf } from '../weeks/approve/support.js';
import { approvedWeek, artifactRow, buildPdfWorld, runJob, type PdfWorld } from './support.js';

let w: PdfWorld;
beforeAll(async () => { w = await buildPdfWorld('pdfcoachchg'); });
afterAll(async () => { await w?.close(); });
beforeEach(async () => {
  w.fake.setScenario('ok');
  w.fake.calls.length = 0;
  await w.admin.query("DELETE FROM pgboss.job WHERE name = 'pdf.render'");
});
afterEach(async () => {
  vi.restoreAllMocks();
  await linkTo(w.A.coachId); // cada teste começa com o vínculo do seed
});

/** Encerra o vínculo ativo do aluno e cria outro com o treinador dado (como a troca feita pelo administrador). */
async function linkTo(coachId: string): Promise<void> {
  const cur = (await w.admin.query('SELECT coach_id FROM athlete_links WHERE athlete_id = $1 AND ended_at IS NULL', [w.A.athleteId])).rows[0];
  if (cur?.coach_id === coachId) return;
  await w.admin.query('UPDATE athlete_links SET ended_at = now() WHERE athlete_id = $1 AND ended_at IS NULL', [w.A.athleteId]);
  await w.admin.query('INSERT INTO athlete_links (tenant_id, athlete_id, coach_id, created_by) VALUES ($1, $2, $3, $4)', [w.A.tenantId, w.A.athleteId, coachId, w.A.adminId]);
}
const deniedLines = async (): Promise<number> =>
  Number((await w.admin.query("SELECT count(*) AS n FROM audit_log WHERE action = 'authz.denied' AND subject_user_id = $1", [w.A.athleteId])).rows[0].n);

describe('PDF da semana depois da troca de treinador', () => {
  it('semana criada pelo treinador A, vínculo passa ao treinador B, B aprova: o PDF fica ready e a entrega é marcada', async () => {
    const before = await deniedLines();
    const { versionId, weekId } = await draftWeek(w, { start: '2037-03-02', items: [{ exerciseId: w.ex[0]! }, { exerciseId: w.ex[1]! }] });
    await linkTo(w.A.ids.otherCoachId!);
    const r = await approve(w, versionId, undefined, { token: w.A.ids.otherCoachToken! });
    expect(r.status).toBe(200);
    const artifactId = (await w.admin.query('SELECT id FROM pdf_artifacts WHERE week_version_id = $1', [versionId])).rows[0].id as string;
    expect((await w.admin.query('SELECT coach_id FROM weeks WHERE id = $1', [weekId])).rows[0].coach_id).toBe(w.A.coachId); // o criador não muda

    await expect(runJob(w, artifactId)).resolves.toBeUndefined();
    expect(await artifactRow(w, artifactId)).toMatchObject({ status: 'ready', attempt: 1 });
    expect((await stateOf(w, versionId)).delivered_at).not.toBeNull();
    expect(w.fake.calls).toHaveLength(1);
    expect(await deniedLines()).toBe(before);
  });

  it('aluno sem vínculo ativo quando o trabalho roda: failed na primeira execução, sem chamar o serviço', async () => {
    const { artifactId, versionId } = await approvedWeek(w, '2037-03-09');
    await w.admin.query('UPDATE athlete_links SET ended_at = now() WHERE athlete_id = $1 AND ended_at IS NULL', [w.A.athleteId]);
    await expect(runJob(w, artifactId)).resolves.toBeUndefined(); // não lança: a fila não repete
    expect(await artifactRow(w, artifactId)).toMatchObject({ status: 'failed', failure_code: 'PDF_RENDER_FAILED' });
    expect((await stateOf(w, versionId)).delivered_at).toBeNull();
    expect(w.fake.calls).toHaveLength(0);
  });

  for (const [nome, make] of [['ForbiddenError', () => new ForbiddenError()], ['NotFoundError', () => new NotFoundError()]] as const) {
    it(`${nome} do AccessGate dentro de build: failed na primeira execução, sem repetir`, async () => {
      const { artifactId } = await approvedWeek(w, nome === 'ForbiddenError' ? '2037-03-16' : '2037-03-23');
      const spy = vi.spyOn(AccessGate.prototype, 'forAthlete').mockRejectedValue(make());
      await expect(runJob(w, artifactId)).resolves.toBeUndefined();
      expect(spy).toHaveBeenCalledTimes(1);
      const a = await artifactRow(w, artifactId);
      expect(a).toMatchObject({ status: 'failed', failure_code: 'PDF_RENDER_FAILED' });
      expect(w.fake.calls).toHaveLength(0);
      await runJob(w, artifactId); // trabalho que chegar de novo não executa outra vez
      expect(spy).toHaveBeenCalledTimes(1);
    });
  }

  it('negação real do gate (aluno em apagamento): failed na primeira execução, sem nova tentativa', async () => {
    const { artifactId } = await approvedWeek(w, '2037-03-30');
    await w.admin.query("UPDATE users SET status = 'erasing' WHERE id = $1", [w.A.athleteId]); // o gate não acha o aluno: NotFoundError
    try {
      await expect(runJob(w, artifactId)).resolves.toBeUndefined();
      expect(await artifactRow(w, artifactId)).toMatchObject({ status: 'failed', failure_code: 'PDF_RENDER_FAILED' });
      expect(w.fake.calls).toHaveLength(0);
    } finally {
      await w.admin.query("UPDATE users SET status = 'active' WHERE id = $1", [w.A.athleteId]);
    }
  });
});
