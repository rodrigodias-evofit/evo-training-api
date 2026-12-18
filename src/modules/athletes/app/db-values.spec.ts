// Achado de qualidade (onda 3): texto do banco que não pertence à lista fechada falha com DB_VALUE_UNKNOWN em vez de passar adiante como tipo da união.
import { describe, expect, it } from 'vitest';
import type { AccessGate, AccessGrant, ConsentService } from '../../access/index.js';
import type { Db } from '../../../platform/db/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import type { InjuryRepository } from '../infra/injury.repository.js';
import type { ProfileRepository, ProfileRow } from '../infra/profile.repository.js';
import { InjuryService } from './injury.service.js';
import { ProfileService } from './profile.service.js';

const ATHLETE = '0190a1b2-c3d4-7e5f-8a9b-000000000001';
const db = { transaction: <T>(fn: () => Promise<T>) => fn() } as unknown as Db;
const gate = { forAthlete: async () => ({ athleteId: ATHLETE }) } as unknown as AccessGate;
const actor: Actor = { userId: ATHLETE, sessionId: 's', roles: { admin: false, coach: false, athlete: true } };

const profileWith = (row: Partial<ProfileRow>) => {
  const full: ProfileRow = { goal: null, level: null, days_per_week: 3, minutes_per_session: 60, show_on_board: false, ...row };
  const repo = { find: async () => full, equipment: async () => [] } as unknown as ProfileRepository;
  return new ProfileService(db, repo, gate);
};

describe('ficha: goal e level do banco passam pela lista', () => {
  it('valores conhecidos e nulos continuam iguais', async () => {
    const dto = await profileWith({ goal: 'strength', level: 'advanced' }).get(actor, ATHLETE);
    expect(dto).toMatchObject({ goal: 'strength', level: 'advanced' });
    expect(await profileWith({}).get(actor, ATHLETE)).toMatchObject({ goal: null, level: null });
  });
  it('goal desconhecido: DB_VALUE_UNKNOWN', async () => {
    await expect(profileWith({ goal: 'voar' }).get(actor, ATHLETE)).rejects.toThrow('DB_VALUE_UNKNOWN: valor desconhecido em athlete_profiles.goal');
  });
  it('level desconhecido: DB_VALUE_UNKNOWN', async () => {
    await expect(profileWith({ level: 'mestre' }).get(actor, ATHLETE)).rejects.toThrow('DB_VALUE_UNKNOWN: valor desconhecido em athlete_profiles.level');
  });
});

describe('lesão: região do banco passa pela lista', () => {
  const injuryWith = (region: string) => {
    const repo = { activeRestrictions: async () => [{ region, pattern_code: null }] } as unknown as InjuryRepository;
    return new InjuryService(db, repo, {} as ProfileRepository, gate, {} as ConsentService);
  };
  const grant = { athleteId: ATHLETE, consents: ['health'] } as unknown as AccessGrant;
  it('região conhecida passa', async () => {
    expect((await injuryWith('knee').activeRestrictionsForGeneration(grant)).regions).toEqual(['knee']);
  });
  it('região desconhecida: DB_VALUE_UNKNOWN, sem o valor na mensagem', async () => {
    const p = injuryWith('cauda').activeRestrictionsForGeneration(grant);
    await expect(p).rejects.toThrow('DB_VALUE_UNKNOWN: valor desconhecido em injuries.region');
    await expect(injuryWith('cauda').activeRestrictionsForGeneration(grant)).rejects.not.toThrow('cauda');
  });
});
