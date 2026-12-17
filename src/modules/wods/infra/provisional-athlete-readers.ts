import { Injectable } from '@nestjs/common';
import { AthleteEquipmentReader, BoardOptInReader } from '../domain/athlete-ports.js';

/** Provisório até a HIST-ET-011: ninguém autorizou aparecer (nome oculto). */
@Injectable()
export class ProvisionalBoardOptInReader extends BoardOptInReader {
  optedIn(): Promise<ReadonlySet<string>> {
    return Promise.resolve(new Set<string>());
  }
}

/** Provisório até a HIST-ET-011: nenhum equipamento conhecido (todo aluno aparece como sem o equipamento). */
@Injectable()
export class ProvisionalAthleteEquipmentReader extends AthleteEquipmentReader {
  equipmentOf(athleteIds: readonly string[]): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
    return Promise.resolve(new Map(athleteIds.map((id) => [id, new Set<string>()])));
  }
}
