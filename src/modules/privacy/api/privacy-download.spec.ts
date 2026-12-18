// Achado de qualidade (onda 3): a rota 100 sem `req.signedLink` responde o 404 do contrato, não um TypeError (500).
import { describe, expect, it } from 'vitest';
import type { Response } from 'express';
import { NotFoundError } from '../../../platform/errors/index.js';
import type { SignedLinkRequest } from '../../../platform/http/index.js';
import type { AccessHistoryService } from '../app/access-history.service.js';
import type { EraseService } from '../app/erase.service.js';
import type { ExportService } from '../app/export.service.js';
import type { NoticeService } from '../app/notice.service.js';
import { PrivacyController } from './privacy.controller.js';

const calls: string[] = [];
const exports = { download: async (userId: string) => (calls.push(userId), Buffer.from('zip')) } as unknown as ExportService;
const ctl = new PrivacyController(exports, {} as EraseService, {} as AccessHistoryService, {} as NoticeService);
const res = { set: () => undefined } as unknown as Response;

describe('rota 100 sem o link gravado pela guarda', () => {
  it('sem signedLink: NotFoundError e nenhuma leitura', async () => {
    await expect(ctl.download({} as SignedLinkRequest, 'e1', res)).rejects.toBeInstanceOf(NotFoundError);
    expect(calls).toEqual([]);
  });
  it('com signedLink: lê a exportação do usuário do link', async () => {
    await ctl.download({ signedLink: { tenantId: 't1', userId: 'u1' } } as SignedLinkRequest, 'e1', res);
    expect(calls).toEqual(['u1']);
  });
});
