/* eslint-disable @typescript-eslint/no-explicit-any -- corpo de resposta de teste, sem tipo fixo */
// Ambiente comum dos testes de API do catálogo: banco com os 120 base, duas equipes e a API no ar.
import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { api, createTestApp } from '../support/app.js';
import { connect, createTestDatabase, type TestDatabase } from '../support/db.js';
import { seedFull, type TeamSeed } from '../support/seed-full.js';

export interface Env {
  td: TestDatabase;
  admin: pg.Client;
  app: INestApplication;
  A: TeamSeed;
  B: TeamSeed;
  as(role: 'admin' | 'coach' | 'athlete', team?: TeamSeed): string;
  get(path: string, token: string): Promise<{ status: number; body: any }>;
  send(method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, token: string, body?: unknown): Promise<{ status: number; body: any }>;
  close(): Promise<void>;
}

export async function setup(label: string): Promise<Env> {
  const td = await createTestDatabase(label, { catalog: true });
  const admin = await connect(td.adminUrl);
  const { teamA: A, teamB: B } = await seedFull(td.adminUrl);
  const app = await createTestApp({ appUrl: td.appUrl, opsUrl: td.opsUrl });
  return {
    td, admin, app, A, B,
    as: (role, team = A) => team.tokens[role],
    get: (path, token) => api<any>(app, 'GET', path, { token }),
    send: (method, path, token, body) => api<any>(app, method, path, { token, body }),
    async close() {
      await app?.close();
      await admin?.end();
      await td?.drop();
    },
  };
}

export const newExercise = (over: Record<string, unknown> = {}) => ({
  namePt: 'Agachamento Búlgaro Exemplo', patternCode: 'lunge', kind: 'accessory', stressRegions: ['knee', 'hip'], equipment: [], ...over,
});
