/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-017, critério 12: o PDF não carrega saúde. Nenhum texto de lesão, medida, refeição, foto ou autorização no corpo, nenhuma consulta a essas tabelas, e "Retorno gradual" no lugar de "Readaptação".
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { sealHealth } from '../support/health-text.js';
import { grantConsent } from '../support/seed-full.js';
import { buildBody, buildPdfWorld, contractSchema, customWeek, type PdfWorld } from './support.js';

let w: PdfWorld;
beforeAll(async () => { w = await buildPdfWorld('pdfhealth'); });
afterAll(async () => { await w?.close(); });
afterEach(() => { vi.restoreAllMocks(); });

const HEALTH_TABLES = ['injuries', 'measures', 'meals', 'photos', 'consents', 'body_measures', 'meal_photos', 'pain_alerts', 'health_diary'];

/** Registra o SQL de toda consulta que passa por `Db.client()` enquanto `fn` roda. */
async function spySql<T>(fn: () => Promise<T>): Promise<{ result: T; sql: string[] }> {
  const sql: string[] = [];
  const real = w.ai.db.client.bind(w.ai.db);
  vi.spyOn(w.ai.db, 'client').mockImplementation(() => {
    const tx = real() as any;
    return new Proxy(tx, {
      get(target, prop) {
        const v = target[prop];
        if (typeof v !== 'function') return v;
        return (...args: any[]) => {
          if (['$queryRaw', '$executeRaw', '$queryRawUnsafe', '$executeRawUnsafe'].includes(String(prop))) {
            const first = args[0];
            sql.push(Array.isArray(first) ? first.join('?') : String(first?.sql ?? first?.strings?.join('?') ?? first));
          }
          return v.apply(target, args);
        };
      },
    });
  });
  const result = await fn();
  vi.restoreAllMocks();
  return { result, sql };
}

describe('o corpo do PDF não leva saúde', () => {
  it('aluno com lesão, autorização de saúde e diário semeados: nenhum desses textos, nenhuma chave de saúde e nenhuma consulta às tabelas de saúde', async () => {
    const injuryId = randomUUID();
    await w.admin.query(
      "INSERT INTO injuries (id, tenant_id, athlete_id, region, note_enc, status, started_on, recorded_by) VALUES ($1, $2, $3, 'knee', $4, 'active', '2034-01-01', $5)",
      [injuryId, w.A.tenantId, w.A.athleteId, sealHealth('injuries', w.A.tenantId, injuryId, 'LESAO-SECRETA-JOELHO-XYZ'), w.A.coachId],
    );
    await grantConsent(w.admin, w.A.tenantId, w.A.athleteId, 'health');
    const v = await customWeek(w, '2035-01-01', [{ dayIndex: 1, blocks: [{ kind: 'core', items: [{ ex: w.ex[0]!, sets: 3, reps: 10, note: 'dói o joelho esquerdo' }] }] }]);

    const { result, sql } = await spySql(() => buildBody(w, v.versionId));
    const text = JSON.stringify(result.body);
    expect(text).not.toMatch(/LESAO-SECRETA|JOELHO|knee|dói o joelho/i);
    expect(text).not.toMatch(/injur|lesao|lesão|measure|medida|meal|refei|photo|foto|consent|health|autoriza|saude|saúde|diary|diário/i);
    expect(JSON.stringify(Object.keys(result.body))).not.toMatch(/injur|lesao|measure|meal|photo|consent|health|medida/i);
    expect(contractSchema.safeParse(result.body).success).toBe(true);

    expect(sql.length).toBeGreaterThan(3); // o espião viu as consultas do provedor
    const text2 = sql.join('\n').toLowerCase();
    for (const t of HEALTH_TABLES) expect(text2, `consulta à tabela ${t}`).not.toMatch(new RegExp(`\\b(from|join|into|update)\\s+${t}\\b`));
  });

  it('readaptação aparece como "Retorno gradual" na intenção e na fase; "Readaptação" não aparece em lugar nenhum', async () => {
    const v = await customWeek(w, '2035-01-08', [{ dayIndex: 1, blocks: [{ kind: 'core', items: [{ ex: w.ex[0]! }] }] }], { intent: 'readaptacao', phase: 'readaptacao' });
    const { body } = await buildBody(w, v.versionId);
    expect(body.index_page.summary).toBe('Retorno gradual');
    expect(body.index_page.cards[0]).toEqual({ title: 'Fase', text: 'Retorno gradual' });
    expect(JSON.stringify(body)).not.toMatch(/readapta/i);
  });

  it('as notas do item (note) ficam fora do corpo e o cond de toda linha é nulo', async () => {
    const v = await customWeek(w, '2035-01-15', [{ dayIndex: 1, blocks: [{ kind: 'core', items: [{ ex: w.ex[0]!, note: 'NOTA-LIVRE-DO-TREINO' }, { ex: w.ex[1]!, note: 'outra nota' }] }] }]);
    const { body } = await buildBody(w, v.versionId);
    expect(JSON.stringify(body)).not.toContain('NOTA-LIVRE');
    expect(body.days[0].pages[0].blocks[0].rows.map((r: any) => r.cond)).toEqual([null, null]);
    expect(body.days[0].note).toBeNull();
  });
});
