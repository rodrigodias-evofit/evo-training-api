import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import type { Goal, Level } from '../domain/types.js';

/** Linha crua do banco: `goal` e `level` chegam como texto e o serviço confere contra a lista (dbEnumOrNull). */
export interface ProfileRow {
  goal: string | null;
  level: string | null;
  days_per_week: number | null;
  minutes_per_session: number | null;
  show_on_board: boolean;
}
export interface ProfileFields {
  goal: Goal | null;
  level: Level | null;
  daysPerWeek: number | null;
  minutesPerSession: number | null;
}

/** Ficha e equipamento do aluno. SQL na transação atual: a RLS limita à equipe. Nunca toca lesão. */
@Injectable()
export class ProfileRepository {
  constructor(private readonly db: Db) {}

  /** Fuso da equipe do contexto. */
  async teamTimezone(): Promise<string> {
    const r = await this.db.client().$queryRaw<{ timezone: string }[]>`SELECT timezone FROM teams WHERE id = app_tenant_id()`;
    return r[0]?.timezone ?? 'America/Sao_Paulo';
  }

  async find(athleteId: string): Promise<ProfileRow | null> {
    const r = await this.db.client().$queryRaw<ProfileRow[]>`
      SELECT goal, level, days_per_week, minutes_per_session, show_on_board FROM athlete_profiles WHERE athlete_id = ${athleteId}::uuid`;
    return r[0] ?? null;
  }

  async equipment(athleteId: string): Promise<string[]> {
    const r = await this.db.client().$queryRaw<{ equipment_code: string }[]>`
      SELECT equipment_code FROM athlete_equipment WHERE athlete_id = ${athleteId}::uuid ORDER BY equipment_code`;
    return r.map((x) => x.equipment_code);
  }

  /** Códigos da lista que existem em `equipment_types`. */
  async knownEquipment(codes: string[]): Promise<string[]> {
    if (codes.length === 0) return [];
    const r = await this.db.client().$queryRaw<{ code: string }[]>`SELECT code FROM equipment_types WHERE code = ANY(${codes}::text[])`;
    return r.map((x) => x.code);
  }

  /** Não toca em `show_on_board`. */
  async upsert(athleteId: string, f: ProfileFields, actorId: string): Promise<void> {
    await this.db.client().$executeRaw`
      INSERT INTO athlete_profiles (tenant_id, athlete_id, goal, level, days_per_week, minutes_per_session, updated_by)
      VALUES (app_tenant_id(), ${athleteId}::uuid, ${f.goal}, ${f.level}, ${f.daysPerWeek}::smallint, ${f.minutesPerSession}::smallint, ${actorId}::uuid)
      ON CONFLICT (athlete_id) DO UPDATE SET
        goal = EXCLUDED.goal, level = EXCLUDED.level, days_per_week = EXCLUDED.days_per_week,
        minutes_per_session = EXCLUDED.minutes_per_session, updated_by = EXCLUDED.updated_by`;
  }

  async replaceEquipment(athleteId: string, codes: string[]): Promise<void> {
    // Aluno e treinador podem salvar ao mesmo tempo, inclusive quando ainda não há linhas para travar.
    await this.db.client().$executeRaw`SELECT pg_advisory_xact_lock(hashtext('evo.athlete_equipment'), hashtext(${athleteId}::uuid::text))`;
    await this.db.client().$executeRaw`DELETE FROM athlete_equipment WHERE athlete_id = ${athleteId}::uuid`;
    if (codes.length === 0) return;
    await this.db.client().$executeRaw`
      INSERT INTO athlete_equipment (tenant_id, athlete_id, equipment_code)
      SELECT app_tenant_id(), ${athleteId}::uuid, c FROM unnest(${codes}::text[]) AS c`;
  }

  /** Cria a linha com campos nulos se não existir. */
  async setShowOnBoard(athleteId: string, value: boolean): Promise<void> {
    await this.db.client().$executeRaw`
      INSERT INTO athlete_profiles (tenant_id, athlete_id, show_on_board) VALUES (app_tenant_id(), ${athleteId}::uuid, ${value})
      ON CONFLICT (athlete_id) DO UPDATE SET show_on_board = EXCLUDED.show_on_board`;
  }

  async showOnBoardAmong(athleteIds: string[]): Promise<string[]> {
    if (athleteIds.length === 0) return [];
    const r = await this.db.client().$queryRaw<{ athlete_id: string }[]>`
      SELECT athlete_id FROM athlete_profiles WHERE show_on_board AND athlete_id = ANY(${athleteIds}::uuid[])`;
    return r.map((x) => x.athlete_id);
  }
}
