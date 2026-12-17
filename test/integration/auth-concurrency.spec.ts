// Critério 14: 40 requisições simultâneas a GET /v1/me, metade de cada equipe, em pool de 3.
import type { INestApplication } from '@nestjs/common';
import { Controller, Get } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CurrentActor } from '../../src/platform/http/index.js';
import { currentContext, type Actor } from '../../src/platform/tenancy/index.js';
import { api, createTestApp } from '../support/app.js';
import { createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';

@Controller('_teste')
class ContextProbeController {
  @Get('contexto')
  contexto(@CurrentActor() actor: Actor) {
    return { tenantId: currentContext()?.tenantId, userId: actor.userId, inTx: currentContext()?.inTx };
  }
}

let td: TestDatabase;
let app: INestApplication;
let A: TeamSeed;
let B: TeamSeed;
beforeAll(async () => {
  td = await createTestDatabase('conc');
  ({ teamA: A, teamB: B } = await seedFull(td.adminUrl));
  app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl, controllers: [ContextProbeController], poolMax: 3 });
});
afterAll(async () => {
  await app?.close();
  await td?.drop();
});

describe('contexto sob concorrência', () => {
  it('40 pedidos misturados devolvem cada um o nome da própria equipe', async () => {
    const calls = Array.from({ length: 40 }, (_, i) => {
      const t = i % 2 === 0 ? A : B;
      return api<{ team: { name: string }; user: { id: string } }>(app, 'GET', '/v1/me', { token: t.tokens.coach }).then((r) => ({ r, t }));
    });
    for (const { r, t } of await Promise.all(calls)) {
      expect(r.status).toBe(200);
      expect(r.body.team.name).toBe(t.name);
      expect(r.body.user.id).toBe(t.coachId);
    }
  });

  it('currentContext() dentro do controlador devolve a equipe e o ator do token', async () => {
    const calls = Array.from({ length: 40 }, (_, i) => {
      const t = i % 2 === 0 ? A : B;
      return api<{ tenantId: string; userId: string }>(app, 'GET', '/_teste/contexto', { token: t.tokens.admin }).then((r) => ({ r, t }));
    });
    for (const { r, t } of await Promise.all(calls)) {
      expect(r.body).toMatchObject({ tenantId: t.tenantId, userId: t.adminId });
    }
  });
});
