// HIST-ET-027, critérios 1 e 18 (complemento): toda tabela do mapa tem um destino declarado (L-42).
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tableRegistry, type TableEntry } from '../../src/platform/db/index.js';
import { NOT_PERSONAL, PersonalDataRegistry, type PersonalDataParticipant } from '../../src/platform/privacy/index.js';
import { createTestApp } from '../support/app.js';
import { createTestDatabase, type TestDatabase } from '../support/db.js';

let td: TestDatabase;
let app: INestApplication;
let participants: readonly PersonalDataParticipant[];

beforeAll(async () => {
  td = await createTestDatabase('privpart');
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl });
  participants = app.get(PersonalDataRegistry).all();
}, 60_000);
afterAll(async () => {
  await app?.close();
  await td?.drop();
});

/** Problemas de cobertura: tabela sem destino, em dois destinos, citada e inexistente, motivo vazio, ordem repetida. */
function problems(registry: readonly TableEntry[], ps: readonly PersonalDataParticipant[], notPersonal: Readonly<Record<string, string>>): string[] {
  const out: string[] = [];
  const where = new Map<string, string[]>();
  const add = (t: string, dest: string) => where.set(t, [...(where.get(t) ?? []), dest]);
  for (const p of ps) {
    for (const t of p.tables) add(t, `${p.module}.tables`);
    for (const t of p.keeps) add(t, `${p.module}.keeps`);
  }
  for (const [t, why] of Object.entries(notPersonal)) {
    add(t, 'NOT_PERSONAL');
    if (why.trim() === '') out.push(`NOT_PERSONAL sem motivo: ${t}`);
  }
  const names = new Set(registry.map((r) => r.name));
  for (const r of registry) {
    const d = where.get(r.name) ?? [];
    if (d.length === 0) out.push(`sem destino: ${r.name}`);
    if (d.length > 1) out.push(`dois destinos: ${r.name} (${d.join(', ')})`);
  }
  for (const t of where.keys()) if (!names.has(t)) out.push(`citada e fora do registro: ${t}`);
  const orders = ps.map((p) => p.order);
  if (new Set(orders).size !== orders.length) out.push('order repetido');
  return out;
}

describe('todo dado de aluno tem dono (critério 1)', () => {
  it('as 46 tabelas do registro estão em exatamente uma lista, com 12 participantes de ordem única', () => {
    expect(tableRegistry).toHaveLength(46);
    expect(participants.map((p) => p.module)).toEqual(['nutrition', 'body', 'media', 'ai', 'wods', 'training', 'pdf', 'weeks', 'athletes', 'access', 'identity', 'privacy']);
    expect(problems(tableRegistry, participants, NOT_PERSONAL)).toEqual([]);
    const total = participants.reduce((n, p) => n + p.tables.length + p.keeps.length, 0) + Object.keys(NOT_PERSONAL).length;
    expect(total).toBe(46);
  });

  it('as tabelas que ficam são as da L-8', () => {
    expect(participants.flatMap((p) => p.keeps).sort()).toEqual(['access_ip_log', 'ai_requests', 'audit_log', 'consents', 'deletion_requests', 'terms_acceptances', 'users']);
  });

  it('reprova tabela nova sem destino, tabela em dois destinos, motivo vazio, nome inexistente e ordem repetida', () => {
    const fake: TableEntry = { name: 'tabela_falsa', scope: 'T', health: false, tenantCol: 'tenant_id', pk: ['id'], mode: 'crud', athleteColumn: 'athlete_id', exporter: null, eraser: null };
    expect(problems([...tableRegistry, fake], participants, NOT_PERSONAL)).toEqual(['sem destino: tabela_falsa']);
    expect(problems(tableRegistry, participants, { ...NOT_PERSONAL, meals: 'x' })).toEqual(['dois destinos: meals (nutrition.tables, NOT_PERSONAL)']);
    expect(problems(tableRegistry, participants, { ...NOT_PERSONAL, teams: ' ' })).toEqual(['NOT_PERSONAL sem motivo: teams']);
    expect(problems(tableRegistry, participants, { ...NOT_PERSONAL, nao_existe: 'motivo' })).toEqual(['citada e fora do registro: nao_existe']);
    const twin = { ...participants[0]!, module: 'gemeo', tables: [], keeps: [] } as PersonalDataParticipant;
    expect(problems(tableRegistry, [...participants, twin], NOT_PERSONAL)).toEqual(['order repetido']);
  });

  it('o registro recusa módulo repetido, ordem repetida e tabela já declarada', () => {
    const reg = new PersonalDataRegistry();
    const base = { module: 'a', tables: ['x'], keeps: [], order: 1, export: async function* () { /* nada */ }, erase: async () => undefined } as PersonalDataParticipant;
    reg.register(base);
    expect(() => reg.register({ ...base, order: 2, tables: ['y'] })).toThrow('participante já registrado');
    expect(() => reg.register({ ...base, module: 'b', tables: ['y'] })).toThrow('ordem de participante repetida');
    expect(() => reg.register({ ...base, module: 'b', order: 2, tables: [], keeps: ['x'] })).toThrow('tabela x já declarada por a');
  });
});
