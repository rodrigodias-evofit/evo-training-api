/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// HIST-ET-027, critério 14: aviso de privacidade público (rota 103).
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONSENT_KINDS } from '../../src/modules/access/index.js';
import { parseNotice } from '../../src/modules/privacy/app/notice.service.js';
import { noticeSchema } from '../../src/modules/privacy/api/privacy.dto.js';
import { api, createTestApp } from '../support/app.js';
import { createTestDatabase, type TestDatabase } from '../support/db.js';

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
    expect(r.body.version).toBe('1');
    expect(r.body.contact).toEqual({ name: 'Contato Exemplo', email: 'privacidade@exemplo.test' });
    expect(r.body.sections.length).toBeGreaterThanOrEqual(5);
    expect(r.body.sections[0].title).toBe('Quem trata os seus dados');
    for (const s of r.body.sections) expect(s.body.length).toBeGreaterThan(20);
    expect(r.body.consents.map((c: any) => c.kind)).toEqual([...CONSENT_KINDS]);
    expect(r.body.consents.find((c: any) => c.kind === 'health')).toEqual({ kind: 'health', label: 'Dados de saúde', description: 'Guarda as suas lesões e dores e as mostra ao seu treinador.' });
    expect(r.body.consents.find((c: any) => c.kind === 'album_coach').label).toBe('Álbum para o treinador');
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
