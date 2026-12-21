import { Injectable } from '@nestjs/common';
import { AccessGate, type AccessGrant } from '../../access/index.js';
import { Db, dbEnumOrNull } from '../../../platform/db/index.js';
import { AppError } from '../../../platform/errors/index.js';
import type { Actor } from '../../../platform/tenancy/index.js';
import { GOALS, LEVELS, PROFILE_FIELDS, type ProfileDto, type ProfileField } from '../domain/types.js';
import { ProfileRepository, type ProfileFields, type ProfileRow } from '../infra/profile.repository.js';

export interface PutProfileInput extends ProfileFields {
  equipment: string[];
}

const missingOf = (f: { goal: unknown; level: unknown; daysPerWeek: unknown; minutesPerSession: unknown }): ProfileField[] =>
  PROFILE_FIELDS.filter((k) => f[k] === null);
const fieldsOf = (r: ProfileRow | null) => ({
  goal: r?.goal ?? null,
  level: r?.level ?? null,
  daysPerWeek: r?.days_per_week ?? null,
  minutesPerSession: r?.minutes_per_session ?? null,
});

@Injectable()
export class ProfileService {
  constructor(
    private readonly db: Db,
    private readonly repo: ProfileRepository,
    private readonly gate: AccessGate,
  ) {}

  /** Rota 29. O administrador lê; o aluno lê a própria; o treinador lê o vinculado. */
  get(actor: Actor, athleteIdParam: string): Promise<ProfileDto> {
    return this.db.transaction(async () => {
      const grant = await this.gate.forAthlete(actor, athleteIdParam, { link: true, adminOk: true }, 'athlete.profile');
      return this.dto(grant.athleteId);
    });
  }

  /** Rota 30. Só o treinador vinculado (o papel `coach` é exigido no controlador). Equipamento desconhecido: 422 e nada é gravado. */
  put(actor: Actor, athleteIdParam: string, input: PutProfileInput): Promise<ProfileDto> {
    return this.db.transaction(async () => {
      const grant = await this.gate.forAthlete(actor, athleteIdParam, { link: true, write: true }, 'athlete.profile');
      await this.saveEquipment(grant.athleteId, input.equipment);
      await this.repo.upsert(grant.athleteId, input, actor.userId);
      return this.dto(grant.athleteId);
    });
  }

  /** Na transação do aceite ou da edição da ficha. */
  async saveEquipment(athleteId: string, codes: string[]): Promise<void> {
    const known = new Set(await this.repo.knownEquipment(codes));
    if (codes.some((code) => !known.has(code))) throw new AppError('VALIDATION_FAILED', 422);
    await this.repo.replaceEquipment(athleteId, codes);
  }

  /** Rota 36. Cada escolha do aluno preserva as demais e os campos do treinador. */
  setPreferences(actor: Actor, input: { showOnBoard?: boolean; equipment?: string[] }): Promise<void> {
    return this.db.transaction(async () => {
      const grant = await this.gate.forAthlete(actor, 'me', { link: true, write: true }, 'athlete.profile');
      if (input.equipment !== undefined) await this.saveEquipment(grant.athleteId, input.equipment);
      if (input.showOnBoard !== undefined) await this.repo.setShowOnBoard(grant.athleteId, input.showOnBoard);
    });
  }

  /** Para a geração de semana (HIST-ET-013): a ficha está completa e o que falta. */
  async completeness(grant: AccessGrant): Promise<{ complete: boolean; missing: ProfileField[]; bodyweightOnly: boolean }> {
    const missing = missingOf(fieldsOf(await this.repo.find(grant.athleteId)));
    const equipment = await this.repo.equipment(grant.athleteId);
    return { complete: missing.length === 0, missing, bodyweightOnly: equipment.length === 0 };
  }

  equipmentCodes(grant: AccessGrant): Promise<string[]> {
    return this.repo.equipment(grant.athleteId);
  }

  /**
   * Para o quadro da turma (HIST-ET-021): dos ids dados, os alunos que escolheram aparecer. Só devolve ids de alunos da equipe do contexto (RLS)
   * e nenhum outro dado do aluno. Exige transação aberta.
   */
  async showOnBoardAmong(athleteIds: string[]): Promise<Set<string>> {
    return new Set(await this.repo.showOnBoardAmong(athleteIds));
  }

  private async dto(athleteId: string): Promise<ProfileDto> {
    const row = await this.repo.find(athleteId);
    const f = fieldsOf(row);
    const equipment = await this.repo.equipment(athleteId);
    const missing = missingOf(f);
    return {
      athleteId,
      goal: dbEnumOrNull(GOALS, f.goal, 'athlete_profiles.goal'),
      level: dbEnumOrNull(LEVELS, f.level, 'athlete_profiles.level'),
      daysPerWeek: f.daysPerWeek,
      minutesPerSession: f.minutesPerSession,
      showOnBoard: row?.show_on_board ?? false,
      equipment,
      complete: missing.length === 0,
      missing,
      bodyweightOnly: equipment.length === 0,
    };
  }
}
