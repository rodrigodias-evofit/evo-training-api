import { Injectable } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { AthleteEquipmentReader, BoardOptInReader } from '../domain/athlete-ports.js';

/** Alunos que ativaram "Aparecer no quadro da turma". Aluno sem ficha não aparece. A RLS limita à equipe do contexto. */
@Injectable()
export class SqlBoardOptInReader extends BoardOptInReader {
  constructor(private readonly db: Db) { super(); }

  async optedIn(athleteIds: readonly string[]): Promise<ReadonlySet<string>> {
    if (athleteIds.length === 0) return new Set();
    const rows = await this.db.client().$queryRaw<{ athlete_id: string }[]>`
      SELECT athlete_id FROM athlete_profiles WHERE show_on_board AND athlete_id = ANY(${[...athleteIds]}::uuid[])`;
    return new Set(rows.map((r) => r.athlete_id));
  }
}

/** Equipamento registrado na ficha de cada aluno. Aluno sem registro volta com conjunto vazio. */
@Injectable()
export class SqlAthleteEquipmentReader extends AthleteEquipmentReader {
  constructor(private readonly db: Db) { super(); }

  async equipmentOf(athleteIds: readonly string[]): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
    const owned = new Map(athleteIds.map((id) => [id, new Set<string>()]));
    if (athleteIds.length === 0) return owned;
    const rows = await this.db.client().$queryRaw<{ athlete_id: string; equipment_code: string }[]>`
      SELECT athlete_id, equipment_code FROM athlete_equipment WHERE athlete_id = ANY(${[...athleteIds]}::uuid[])`;
    for (const r of rows) owned.get(r.athlete_id)?.add(r.equipment_code);
    return owned;
  }
}
