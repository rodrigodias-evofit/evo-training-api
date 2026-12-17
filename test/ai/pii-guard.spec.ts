import { describe, expect, it } from 'vitest';
import { buildChatBody } from '../../src/modules/ai/infra/chat-body.js';
import { buildForbidden } from '../../src/modules/ai/infra/forbidden.js';
import { assertClean, PiiLeakError } from '../../src/modules/ai/infra/pii-guard.js';
import { FakeAiGateway } from '../../src/modules/ai/infra/fake-ai.gateway.js';
import { buildWeekRequest } from '../../src/modules/ai/app/week-request.js';
import { weekInput } from './helpers.js';

const people = {
  athlete: { name: 'Pessoa Exemplo', email: 'pessoa@exemplo.test', phone: '11987654321', birthDate: '1990-05-17' },
  coach: { name: 'Treinador Exemplo', email: 'treinador@exemplo.test', phone: null, birthDate: null },
};

describe('buildForbidden (B7)', () => {
  const list = buildForbidden(people);
  it('traz nome, e-mail e telefone do aluno e do treinador e as três grafias do nascimento', () => {
    for (const v of ['Pessoa Exemplo', 'pessoa@exemplo.test', '11987654321', 'Treinador Exemplo', 'treinador@exemplo.test', '1990-05-17', '17/05/1990', '17051990']) expect(list).toContain(v);
  });
  it('ignora valor curto ou ausente', () => {
    expect(buildForbidden({ athlete: { name: 'Al', email: null, phone: null, birthDate: null }, coach: { name: null, email: null, phone: null, birthDate: null } })).toEqual([]);
  });
});

describe('assertClean', () => {
  const list = buildForbidden(people);
  it.each(list)('barra o corpo que contém %s', (item) => {
    expect(() => assertClean(JSON.stringify({ x: `texto ${item} texto` }), list)).toThrow(PiiLeakError);
  });
  it('barra sem acento e sem caixa', () => {
    expect(() => assertClean('{"x":"PESSOA EXEMPLO"}', ['Pessoa Exemplo'])).toThrow(PiiLeakError);
    expect(() => assertClean('{"x":"joao"}', ['João'])).toThrow(PiiLeakError);
  });
  it('nome curto vale como palavra inteira: "Ana" não trava a palavra "semana", mas é barrada quando aparece', () => {
    const { request } = buildWeekRequest(weekInput());
    const body = JSON.stringify(buildChatBody('modelo/exemplo', request, {}));
    expect(body).toContain('semana');
    expect(() => assertClean(body, ['Ana'])).not.toThrow();
    for (const name of ['Treino da Ana', 'ANA', 'linha\nAna', '"Ana"', 'x_ana_y', 'Ána 2']) {
      const leak = JSON.stringify({ messages: [{ content: JSON.stringify({ name }) }] });
      expect(() => assertClean(leak, ['Ana']), name).toThrow(PiiLeakError);
    }
    expect(() => assertClean('{"x":"maria  da-silva"}', ['Maria da-Silva'])).toThrow(PiiLeakError);
  });
  it('barra e-mail e telefone mesmo fora da lista', () => {
    expect(() => assertClean('{"x":"alguem@qualquer.test"}', [])).toThrow(PiiLeakError);
    expect(() => assertClean('{"x":"(11) 98765-4321"}', [])).toThrow(PiiLeakError);
  });
  it('barra a data de nascimento escrita só com dígitos espalhados', () => {
    expect(() => assertClean('{"d":"17","m":"05","y":"1990"}', ['17051990'])).toThrow(PiiLeakError);
  });
  it('aceita um pedido limpo e a mensagem do erro não repete o dado', () => {
    const { request } = buildWeekRequest(weekInput());
    const body = JSON.stringify(buildChatBody('modelo/exemplo', request, {}));
    expect(() => assertClean(body, list)).not.toThrow();
    try { assertClean('{"x":"pessoa@exemplo.test"}', list); } catch (e) { expect((e as Error).message).not.toContain('pessoa@'); }
  });
});

describe('cenário pii_leak do FakeAiGateway, uma vez por item', () => {
  const { request } = buildWeekRequest(weekInput());
  const ctx = (forbidden: string[]) => ({ requestId: 'r', tenantId: 't', timeoutMs: 1000, attempt: 1 as const, forbidden, scenario: 'pii_leak' as const });
  it.each(buildForbidden(people))('com %s na lista, nada é enviado', async (item) => {
    const g = new FakeAiGateway();
    await expect(g.generateWeek(request, ctx([item]))).rejects.toBeInstanceOf(PiiLeakError);
    expect(g.sent).toBe(0);
    expect(g.sentBodies).toEqual([]);
  });
  it('sem lista, o vazamento ainda é barrado pelo e-mail', async () => {
    const g = new FakeAiGateway();
    await expect(g.generateWeek(request, ctx([]))).rejects.toBeInstanceOf(PiiLeakError);
    expect(g.sent).toBe(0);
  });
});
