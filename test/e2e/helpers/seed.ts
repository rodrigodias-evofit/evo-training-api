// Leitura de test/e2e/out/seed.json, gravado por scripts/e2e-seed.mjs.
import { readFileSync } from 'node:fs';
import { seedFile } from './stack.js';

export interface SeedPerson { id: string; email: string; name: string }
export interface SeedTeam {
  name: string;
  teamId: string;
  admin: SeedPerson;
  coach: SeedPerson;
  athlete: SeedPerson;
  marks?: Array<{ exerciseId: string; slug: string; oneRmKg: number }>;
}
export interface Seed { password: string; apiUrl: string; A: SeedTeam; B: SeedTeam }

export const loadSeed = (): Seed => JSON.parse(readFileSync(seedFile, 'utf8')) as Seed;
