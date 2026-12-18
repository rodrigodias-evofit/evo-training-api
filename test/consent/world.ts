/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Mundo comum dos testes de autorização: duas equipes, uma API inteira e uma rota-sonda marcada com @HealthRoute('health').
import { Controller, Get, Inject, Param, type INestApplication } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type pg from 'pg';
import { AccessGate, HealthRoute, NoHealth, type AccessReason } from '../../src/modules/access/index.js';
import { Db } from '../../src/platform/db/index.js';
import { CurrentActor } from '../../src/platform/http/index.js';
import type { Actor } from '../../src/platform/tenancy/index.js';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';

/** Trava de teste: a sonda espera `release` depois de passar pelo gate (simula uma leitura lenta). */
export const hold: { enabled: boolean; entered: (() => void) | null; release: Promise<void> | null } = { enabled: false, entered: null, release: null };

@Controller('_sonda')
export class HealthProbeController {
  constructor(@Inject(ModuleRef) private readonly ref: ModuleRef) {}
  private get gate() { return this.ref.get(AccessGate, { strict: false }); }
  private get db() { return this.ref.get(Db, { strict: false }); }

  /** Rota de saúde: lê "dado" depois do gate, tudo na mesma transação. */
  @HealthRoute('health')
  @Get('saude/:athleteId')
  read(@CurrentActor() actor: Actor, @Param('athleteId') id: string) {
    return this.db.transaction(async () => {
      const g = await this.gate.forAthlete(actor, id, { consent: ['health'] }, 'health.read');
      if (hold.enabled) {
        hold.entered?.();
        await hold.release;
      }
      return { ok: true, grant: g.kind, athleteId: g.athleteId };
    });
  }

  /** O gate concede e a leitura falha depois: a linha de acesso precisa sumir junto. */
  @HealthRoute('health')
  @Get('falha/:athleteId')
  fail(@CurrentActor() actor: Actor, @Param('athleteId') id: string) {
    return this.db.transaction(async () => {
      await this.gate.forAthlete(actor, id, { consent: ['health'] }, 'health.read');
      throw new Error('FALHA_DEPOIS_DO_GATE');
    });
  }

  @NoHealth()
  @Get('sem-saude')
  none() {
    return { ok: true };
  }
}

export interface ConsentWorld {
  app: INestApplication;
  admin: pg.Client;
  td: TestDatabase;
  A: TeamSeed;
  B: TeamSeed;
  athleteId: string;
  athleteToken: string;
  coachToken: string;
  /** Decisão do aluno pela rota 39. Devolve a resposta HTTP. */
  decide(kind: string, decision: 'granted' | 'declined' | 'revoked', opts?: { eraseData?: boolean; textVersion?: number }): ReturnType<typeof api<any>>;
  /** Concede os tipos ao aluno principal pela rota 39 (bodyfat fica de fora: a chave está desligada). */
  decideAll(kinds: string[]): Promise<void>;
  close(): Promise<void>;
}
/** `as: 'athlete'` chama com o token do aluno principal (rotas só do aluno, como 86 a 88); sem `as`, com o do treinador vinculado. */
/** `kinds` (HIST-ET-023): os tipos de autorização que valem para esta chamada, quando não são os da marca da rota (rota servida por política de finalidade). */
export interface RequestSpec { method: string; path: string; body?: unknown; headers?: Record<string, string>; as?: 'athlete' | 'coach'; kinds?: string[] }

export async function createConsentWorld(label: string, poolMax = 12): Promise<ConsentWorld> {
  const td = await createTestDatabase(label);
  const admin = await connect(td.adminUrl);
  const { teamA: A, teamB: B } = await seedFull(td.adminUrl);
  const app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl, controllers: [HealthProbeController], poolMax });
  const w: ConsentWorld = {
    app, admin, td, A, B, athleteId: A.athleteId, athleteToken: A.tokens.athlete, coachToken: A.tokens.coach,
    decide: (kind, decision, o = {}) =>
      api<any>(app, 'POST', '/v1/athletes/me/consents', { token: A.tokens.athlete, body: { kind, textVersion: o.textVersion ?? 2, decision, ...(o.eraseData === undefined ? {} : { eraseData: o.eraseData }) } }),
    async decideAll(kinds) {
      for (const k of kinds) {
        const r = await w.decide(k, 'granted');
        if (r.status !== 200) throw new Error(`concessão de ${k} falhou: ${r.status}`);
      }
    },
    async close() {
      await app.close();
      await admin.end();
      await td.drop();
    },
  };
  return w;
}
export type { AccessReason };
