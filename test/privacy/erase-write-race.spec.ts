// Correção da auditoria final: escrita do aluno x apagamento da conta.
// Uma escrita que já passou pela checagem da sessão não pode gravar dado depois das fases `health` e `rest` do apagamento.
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessGate } from '../../src/modules/access/index.js';
import { EraseOrchestrator } from '../../src/modules/privacy/app/erase-orchestrator.js';
import { Db } from '../../src/platform/db/index.js';
import { PersonalDataRegistry } from '../../src/platform/privacy/index.js';
import { SyncRegistry } from '../../src/platform/sync/index.js';
import type { Actor } from '../../src/platform/tenancy/index.js';
import { measOp } from '../body/support.js';
import { syncBatch } from '../media/support.js';
import { asTenant, buildPrivacyWorld, freePasswords, person, requestDeletion, type PrivacyWorld } from './support.js';

let w: PrivacyWorld;
/** Aluno cuja passada final recebe uma escrita atrasada (participante falso, por último). */
let lateWriteFor: string | null = null;

const status = async (id: string): Promise<string> => (await w.admin.query('SELECT status FROM users WHERE id = $1', [id])).rows[0].status as string;
const measurements = async (id: string): Promise<number> =>
  Number((await w.admin.query('SELECT count(*) AS n FROM body_measurements WHERE athlete_id = $1', [id])).rows[0].n);
const athleteActor = (id: string): Actor => ({ userId: id, sessionId: randomUUID(), roles: { admin: false, coach: false, athlete: true } });

/** Tenta levar o usuário a `erasing` por outra conexão, com espera curta. Devolve o código do erro do banco, ou 'ok'. */
async function tryBeginErase(id: string): Promise<string> {
  await w.admin.query(`SET lock_timeout = '300ms'`);
  try {
    await w.admin.query(`UPDATE users SET status = 'erasing' WHERE id = $1 AND status = 'active'`, [id]);
    return 'ok';
  } catch (e) {
    return (e as { code?: string }).code ?? 'erro';
  } finally {
    await w.admin.query('RESET lock_timeout');
  }
}

beforeAll(async () => {
  w = await buildPrivacyWorld('privrace');
  w.app.get(PersonalDataRegistry).register({
    module: 'escrita-atrasada', tables: [], keeps: [], order: 999,
    async *export() { /* nada */ },
    erase: async () => undefined,
    // Simula uma escrita que entrou depois das fases `health` e `rest` e antes da passada final (por exemplo, a do treinador).
    finalize: async (athleteId) => {
      if (athleteId !== lateWriteFor) return;
      lateWriteFor = null;
      await w.admin.query(`INSERT INTO body_measurements (tenant_id, athlete_id, measured_on, weight_kg) SELECT tenant_id, id, '2026-11-08', 70 FROM users WHERE id = $1`, [athleteId]);
    },
  });
}, 120_000);
afterAll(async () => { await w?.close(); });
beforeEach(async () => { await freePasswords(w); });
afterEach(() => { vi.restoreAllMocks(); lateWriteFor = null; });

describe('lote de sincronização x apagamento da conta', () => {
  it('operação do lote em curso: o pedido de apagamento espera a operação terminar, e o apagamento remove o que ela gravou', async () => {
    const p = await person(w, { consents: ['health_diary'] });
    const handler = w.app.get(SyncRegistry).get('measurement')!;
    const original = handler.apply.bind(handler);
    let entered!: () => void;
    const reached = new Promise<void>((r) => { entered = r; });
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    vi.spyOn(handler, 'apply').mockImplementation(async (o, a) => { entered(); await held; return original(o, a); });

    const batch = syncBatch(w, [measOp(randomUUID(), {})], p.token); // a sessão foi conferida; a operação para dentro da transação dela
    await reached;
    const deletion = requestDeletion(w, p.token);
    const first = await Promise.race([deletion.then(() => 'respondeu' as const), sleep(1500).then(() => 'esperando' as const)]);
    if (first === 'respondeu') await w.boss.drain('privacy.erase'); // sem a trava, o apagamento inteiro roda antes de a operação gravar
    release();
    const [b, d] = await Promise.all([batch, deletion]);
    await w.boss.drain('privacy.erase');

    expect(await measurements(p.id)).toBe(0); // nenhum dado de saúde sobra na conta apagada
    expect(await status(p.id)).toBe('erased');
    expect(first).toBe('esperando');
    expect(b.body.results[0]).toMatchObject({ result: 'applied' }); // a operação começou antes do pedido: grava, e o apagamento a remove
    expect(d.status).toBe(202);
  }, 60_000);

  it('a trava do lote segura o UPDATE para erasing enquanto a operação está aberta', async () => {
    const p = await person(w, { consents: ['health_diary'] });
    const handler = w.app.get(SyncRegistry).get('measurement')!;
    const original = handler.apply.bind(handler);
    let code = '';
    vi.spyOn(handler, 'apply').mockImplementation(async (o, a) => { code = await tryBeginErase(p.id); return original(o, a); });
    const r = await syncBatch(w, [measOp(randomUUID(), {})], p.token);
    expect(code).toBe('55P03'); // lock_not_available: o UPDATE esperou a operação
    expect(r.body.results[0]).toMatchObject({ result: 'applied' });
    expect(await status(p.id)).toBe('active');
  }, 30_000);
});

describe('outras escritas do aluno pelo AccessGate (need.write)', () => {
  it('escrita do próprio aluno e do treinador: a linha do aluno fica travada até o fim da transação', async () => {
    const p = await person(w);
    const gate = w.app.get(AccessGate);
    const db = w.app.get(Db);
    const coach: Actor = { userId: p.t.coachId, sessionId: randomUUID(), roles: { admin: false, coach: true, athlete: false } };
    for (const [actor, param] of [[athleteActor(p.id), 'me'], [coach, p.id]] as const) {
      const code = await asTenant(w, p.t.tenantId, () => db.transaction(async () => {
        await gate.forAthlete(actor, param, { link: true, write: true }, 'athlete.marks');
        return tryBeginErase(p.id);
      }));
      expect(code).toBe('55P03');
    }
    // Leitura não trava.
    const read = await asTenant(w, p.t.tenantId, () => db.transaction(async () => {
      await gate.forAthlete(athleteActor(p.id), 'me', { link: true }, 'athlete.marks');
      return tryBeginErase(p.id);
    }));
    expect(read).toBe('ok');
  }, 30_000);

  it('aluno já em erasing: a escrita pelo gate recebe 404 e não grava; escrita sem transação é erro de programa', async () => {
    const p = await person(w);
    await w.admin.query(`UPDATE users SET status = 'erasing' WHERE id = $1`, [p.id]);
    const gate = w.app.get(AccessGate);
    const db = w.app.get(Db);
    await expect(asTenant(w, p.t.tenantId, () => db.transaction(() => gate.forAthlete(athleteActor(p.id), 'me', { write: true }, 'athlete.marks'))))
      .rejects.toMatchObject({ status: 404 });
    await expect(asTenant(w, p.t.tenantId, () => gate.forAthlete(athleteActor(p.id), 'me', { write: true }, 'athlete.marks'))).rejects.toThrow('GATE_REQUIRES_TX');
  });
});

describe('passada final (L-68)', () => {
  it('repete as fases health e rest: dado gravado depois da primeira passada também sai', async () => {
    const p = await person(w, { consents: ['health_diary'] });
    const r = await requestDeletion(w, p.token);
    expect(r.status).toBe(202);
    lateWriteFor = p.id;
    await asTenant(w, p.t.tenantId, () => w.app.get(EraseOrchestrator).run(r.body.deletionId as string));
    expect(lateWriteFor).toBeNull(); // a escrita atrasada aconteceu
    expect(await measurements(p.id)).toBe(0);
    expect(await status(p.id)).toBe('erased');
  }, 60_000);
});
