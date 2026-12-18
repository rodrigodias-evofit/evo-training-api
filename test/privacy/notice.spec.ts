/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-027, critério 14: aviso de privacidade público (rota 103).
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONSENT_KINDS } from '../../src/modules/access/index.js';
import { parseNotice } from '../../src/modules/privacy/app/notice.service.js';
import { noticeSchema } from '../../src/modules/privacy/api/privacy.dto.js';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';

let td: TestDatabase;
let app: INestApplication;

beforeAll(async () => {
  td = await createTestDatabase('privnotice');
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl });
}, 60_000);
afterAll(async () => {
  await app?.close();
  await td?.drop();
});

describe('aviso de privacidade (critério 14)', () => {
  it('responde sem autenticação com versão, contato, seções e os seis tipos de autorização; Cache-Control público de 300 s', async () => {
    const r = await api<any>(app, 'GET', '/v1/privacy/notice');
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('public, max-age=300');
    expect(noticeSchema.parse(r.body)).toEqual(r.body);
    expect(r.body.version).toBe('2');
    expect(r.body.contact).toEqual({ name: 'Contato Exemplo', email: 'privacidade@exemplo.test' });
    expect(r.body.sections.length).toBeGreaterThanOrEqual(5);
    expect(r.body.sections[0].title).toBe('Quem trata os seus dados');
    for (const s of r.body.sections) expect(s.body.length).toBeGreaterThan(20);
    expect(r.body.consents.map((c: any) => c.kind)).toEqual([...CONSENT_KINDS]);
    expect(r.body.consents.find((c: any) => c.kind === 'health')).toEqual({ kind: 'health', label: 'Dados de saúde', description: 'Guarda as suas lesões e dores e as mostra ao seu treinador.' });
    expect(r.body.consents.find((c: any) => c.kind === 'album_coach').label).toBe('Álbum para o treinador');
  });

  // Auditoria final: guarda por tipo, IA e envio para fora do Brasil, só maiores de 18 anos e direitos de treinador e administrador.
  it('a rota serve as seções de idade, IA, tempo de guarda e direitos da equipe, com os números do código', async () => {
    const r = await api<any>(app, 'GET', '/v1/privacy/notice');
    const sec = (title: string): string => r.body.sections.find((s: any) => s.title === title)?.body ?? '';
    expect(sec('Quem pode usar')).toMatch(/só para maiores de 18 anos/);
    const ia = sec('Análise por inteligência artificial e envio para fora do Brasil');
    for (const t of ['"Análise de refeição por IA"', '"Diário de saúde"', 'OpenRouter', 'fora do Brasil', 'não pode guardar os dados para treinar modelos', 'não retêm os dados', 'a definir com revisão jurídica']) {
      expect(ia, t).toContain(t);
    }
    const guarda = sec('Por quanto tempo guardamos');
    for (const t of ['48 horas', '5 minutos', '13 meses', '90 dias', '7 dias']) expect(guarda, t).toContain(t);
    // Prazos de guarda aprovados pelo dono em 18/12/2026 (os mesmos mínimos de RETENTION_MIN).
    for (const t of ['12 meses', '30 dias depois do aviso', 'último administrador', 'Endereço IP e data e hora de cada acesso: guardados por 6 meses', 'Marco Civil da Internet',
      'Registro de auditoria', 'guardado por 6 meses e depois apagado', 'por mais 5 anos depois que a conta é apagada', 'incidente de segurança: guardado por 5 anos']) {
      expect(guarda, t).toContain(t);
    }
    expect(guarda).not.toContain('pelo menos 5 anos');
    expect(sec('Os seus direitos')).toMatch(/treinador e o administrador escrevem ao encarregado pelo contato de privacidade/);
  });

  // Aviso versão 2: o número da rota é o mesmo do texto 'privacy' vigente no banco, e o aviso diz o que mudou.
  it('a versão da rota é a do texto privacy vigente no banco e a seção "O que mudou nesta versão" fala da versão 2', async () => {
    const r = await api<any>(app, 'GET', '/v1/privacy/notice');
    const c = await connect(td.adminUrl);
    try {
      const v = (await c.query(`SELECT max(version)::int AS v FROM consent_texts WHERE kind = 'privacy'`)).rows[0].v as number;
      expect(r.body.version).toBe(String(v));
    } finally {
      await c.end();
    }
    expect(r.body.sections.find((s: any) => s.title === 'O que mudou nesta versão')?.body).toMatch(/^Versão 2: .*aceite o aviso e as suas autorizações de novo/);
  });

  it('os números do aviso são os do código (link da foto, exportação, pedidos de IA)', async () => {
    const { PHOTO_LINK_TTL_SEC } = await import('../../src/modules/media/app/photo-link.service.js');
    expect(PHOTO_LINK_TTL_SEC).toBe(5 * 60);
    const { readFileSync } = await import('node:fs');
    const src = (f: string) => readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8');
    expect(src('modules/privacy/app/export.job.ts')).toContain('const READY_MS = 48 * 3600_000;');
    expect(src('modules/privacy/app/sweep.service.ts')).toContain('monthsAgo.getUTCMonth() - 13');
    expect(src('modules/ai/infra/chat-body.ts')).toContain("data_collection: 'deny', zdr: true");
    const { RETENTION_MIN } = await import('../../src/platform/config/index.js');
    expect(RETENTION_MIN).toEqual({ accessMonths: 6, auditMonths: 6, inactiveMonths: 12, inactiveGraceDays: 30, proofYears: 5 });
  });

  it('separa as seções pelos títulos ## e ignora o texto antes do primeiro', () => {
    expect(parseNotice('# Título\nintro\n## Um\nlinha 1\nlinha 2\n\n## Dois\nfim\n')).toEqual([{ title: 'Um', body: 'linha 1\nlinha 2' }, { title: 'Dois', body: 'fim' }]);
  });

  it('sem PRIVACY_CONTACT_EMAIL o servidor falha ao iniciar', async () => {
    const old = process.env.PRIVACY_CONTACT_EMAIL;
    delete process.env.PRIVACY_CONTACT_EMAIL;
    try {
      await expect(createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl })).rejects.toThrow('PRIVACY_CONTACT_EMAIL ausente');
    } finally {
      process.env.PRIVACY_CONTACT_EMAIL = old;
    }
  });
});
