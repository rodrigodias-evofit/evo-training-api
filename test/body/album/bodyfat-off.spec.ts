/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste */
// HIST-ET-026, critérios 7 e 8: a estimativa de gordura por foto fica desligada. A rota 96 responde sempre 403 FEATURE_DISABLED, sem IA, sem
// `ai_requests`, sem foto; não existe tabela nem coluna de gordura. O contrato `BodyFatEstimate` existe só para teste com imagem fictícia.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import pg from 'pg';
import { BodyFatEstimate, BodyFatRequest } from '../../../src/modules/ai/contracts/bodyfat.js';
import { AI_GATEWAY, FakeAiGateway } from '../../../src/modules/ai/index.js';
import { BodyFatController } from '../../../src/modules/body/api/bodyfat.controller.js';
import { PhotoService } from '../../../src/modules/media/index.js';
import { api, baseUrl, uniqueIp } from '../../support/app.js';
import { gradientJpeg } from '../../support/fake-image.js';
import { buildMediaWorld, count, type MediaWorld } from '../../media/support.js';
import { albumPhoto, athlete, grant } from './support.js';

let w: MediaWorld;
beforeAll(async () => { w = await buildMediaWorld('album_bodyfat'); }, 120_000);
afterAll(async () => { await w?.close(); });

const ROOT = new URL('../../..', import.meta.url).pathname;
const bodyFat = (token: string | undefined, body?: unknown, headers: Record<string, string> = {}) =>
  api<any>(w.app, 'POST', '/v1/athletes/me/body-fat', { token, body, headers });
/** Corpo cru (texto fora do JSON), para provar que a rota nem lê o corpo. */
async function rawBodyFat(token: string, text: string, type: string) {
  const r = await fetch(`${baseUrl(w.app)}/v1/athletes/me/body-fat`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': type, 'x-forwarded-for': uniqueIp() }, body: text });
  return { status: r.status, body: JSON.parse(await r.text()) };
}
async function setFlag(on: boolean): Promise<void> {
  const ops = new pg.Client({ connectionString: w.td.opsUrl }); // chave geral: só o papel evo_ops escreve feature_flags
  await ops.connect();
  try {
    await ops.query(`UPDATE feature_flags SET enabled = $1 WHERE key = 'body_fat_estimate'`, [on]);
  } finally {
    await ops.end();
  }
}

describe('rota 96 sempre desligada (critério 7)', () => {
  it('chave desligada ou ligada, com e sem corpo, corpo inválido, com e sem (e): 403 FEATURE_DISABLED; sem IA, sem ai_requests, sem foto', async () => {
    const p = await athlete(w, { consents: ['album'] });
    const photoId = await albumPhoto(w, p);
    const ai = w.app.get(AI_GATEWAY) as FakeAiGateway;
    const photos = w.app.get(PhotoService);
    const aiSpies = (['generateWeek', 'analyzeMeal', 'estimateBodyFat'] as const).map((m) => vi.spyOn(ai, m));
    const photoSpies = (['store', 'issueLink', 'readContent', 'readMealPhotoBytes', 'listMeta', 'listIdsForAthlete', 'readForOwnExport'] as const).map((m) => vi.spyOn(photos, m));
    const aiBefore = await count(w, 'SELECT count(*) AS n FROM ai_requests');
    const jpeg = (await gradientJpeg()).toString('base64');
    const bodies: unknown[] = [undefined, {}, { imageJpegBase64: jpeg }, { photoId }, { valuePct: 'x', extra: [1, 2] }, [1, 2, 3]];
    try {
      for (const flag of [false, true]) {
        await setFlag(flag);
        expect((await w.admin.query(`SELECT enabled FROM feature_flags WHERE key = 'body_fat_estimate'`)).rows[0].enabled).toBe(flag);
        for (const withConsent of [false, true]) {
          if (withConsent) await grant(w, p, 'bodyfat');
          for (const b of bodies) {
            const r = await bodyFat(p.token, b);
            expect([r.status, r.body.error.code], `chave ${flag}, (e) ${withConsent}, corpo ${JSON.stringify(b)}`).toEqual([403, 'FEATURE_DISABLED']);
          }
          expect((await rawBodyFat(p.token, 'imagem=sim', 'text/plain')).body.error.code).toBe('FEATURE_DISABLED');
        }
        // treinador: o 403 do papel
        const c = await bodyFat(w.A.tokens.coach, { imageJpegBase64: jpeg });
        expect([c.status, c.body.error.code]).toEqual([403, 'FORBIDDEN']);
        expect((await bodyFat(undefined, {})).status).toBe(401);
      }
      for (const s of [...aiSpies, ...photoSpies]) expect(s).not.toHaveBeenCalled();
      expect(await count(w, 'SELECT count(*) AS n FROM ai_requests')).toBe(aiBefore);
    } finally {
      for (const s of [...aiSpies, ...photoSpies]) s.mockRestore();
      await setFlag(false);
    }
  });

  it('o controlador não recebe dependência e o módulo body não importa o módulo ai', () => {
    expect(Reflect.getMetadata('design:paramtypes', BodyFatController) ?? []).toEqual([]);
    const files: string[] = [];
    const walk = (d: string): void => {
      for (const n of readdirSync(d)) {
        const f = join(d, n);
        if (statSync(f).isDirectory()) walk(f);
        else if (f.endsWith('.ts') && !f.endsWith('.spec.ts')) files.push(f);
      }
    };
    walk(join(ROOT, 'src/modules/body'));
    expect(files.length).toBeGreaterThan(5);
    expect(files.filter((f) => /from '[^']*\/ai\/|AiGateway|AI_GATEWAY|ai_requests/.test(readFileSync(f, 'utf8'))).map((f) => f.slice(ROOT.length))).toEqual([]);
  });

  it('não existe tabela com fat ou gordura no nome nem coluna de percentual de gordura', async () => {
    const tables = (await w.admin.query(`SELECT table_schema, table_name FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog', 'information_schema') AND (table_name ILIKE '%fat%' OR table_name ILIKE '%gordura%')`)).rows;
    expect(tables).toEqual([]);
    const cols = (await w.admin.query(`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
        AND (column_name ILIKE '%gordura%' OR column_name ILIKE '%body_fat%' OR column_name ILIKE '%bodyfat%' OR column_name ILIKE '%fat_pct%' OR column_name ILIKE '%fat_percent%')`)).rows;
    expect(cols).toEqual([]);
  });
});

describe('contrato BodyFatEstimate (critério 8)', () => {
  it('aceita o resultado do FakeAiGateway com imagem fictícia e recusa valores fora da faixa, aviso diferente, data inválida e campo extra', async () => {
    const fake = new FakeAiGateway();
    const req = BodyFatRequest.parse({ imageJpegBase64: (await gradientJpeg()).toString('base64') });
    const r = await fake.estimateBodyFat(req);
    if (!r.ok) throw new Error(`o FakeAiGateway falhou: ${r.failure.code}`);
    const ok = BodyFatEstimate.parse(r.data);
    expect(ok).toMatchObject({ schemaVersion: 1, disclaimer: 'ESTIMATE_NOT_MEDICAL' });
    for (const bad of [
      { valuePct: 1 }, { valuePct: 71 }, { marginPct: 0 }, { disclaimer: 'MEDICAL' }, { estimatedAt: 'ontem' }, { extra: true }, { schemaVersion: 2 },
    ]) {
      expect(BodyFatEstimate.safeParse({ ...ok, ...bad }).success, JSON.stringify(bad)).toBe(false);
    }
    expect((await fake.estimateBodyFat({ imageJpegBase64: '' } as never)).ok).toBe(false);
  });
});
