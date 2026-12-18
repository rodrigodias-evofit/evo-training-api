// Estado da pilha de ponta a ponta (scripts/e2e-stack.mjs up) e da semente (scripts/e2e-seed.mjs).
// Sem a pilha, os testes desta pasta são pulados, a não ser que E2E_REQUIRE_STACK=1: aí falham.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../../..', import.meta.url).pathname;
export const OUT = join(root, 'test', 'e2e', 'out');
const STACK = join(OUT, '.stack.json');
const SEED = join(OUT, 'seed.json');

export interface StackState {
  db: string;
  apiUrl: string;
  ports: { api: number; pdf: number; spy: number };
  mailDir: string;
  storageDir: string;
  tmpDir: string;
}

/** A pilha e a semente existem? */
export const stackReady = existsSync(STACK) && existsSync(SEED);
if (!stackReady && process.env.E2E_REQUIRE_STACK === '1') {
  throw new Error('pilha e2e fora do ar: rode scripts/e2e-stack.mjs up e scripts/e2e-seed.mjs');
}

export function stack(): StackState {
  const s = JSON.parse(readFileSync(STACK, 'utf8')) as StackState & { pdfSecret?: string };
  delete s.pdfSecret; // o segredo do PDF não sai deste arquivo
  // E2E_API_URL aponta os testes para outra API ligada ao mesmo banco (usado só na prova de falha proposital, com uma cópia local alterada).
  if (process.env.E2E_API_URL) s.apiUrl = process.env.E2E_API_URL;
  return s;
}

/** Grava uma medida em test/e2e/out/metrics.json (junta com as anteriores). */
export function record(name: string, ms: number): void {
  mkdirSync(OUT, { recursive: true });
  const file = join(OUT, 'metrics.json');
  const prev = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, number>) : {};
  writeFileSync(file, JSON.stringify({ ...prev, [name]: ms, measuredAt: new Date().toISOString() }, null, 2));
}

export const seedFile = SEED;
