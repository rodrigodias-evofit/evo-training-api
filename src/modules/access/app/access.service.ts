import { Injectable } from '@nestjs/common';
import type { ConsentKind } from '../domain/consent-kind.js';

@Injectable()
export class AccessService {
  /** Vazio nesta história; a HIST-ET-010 implementa sem mexer na lista de alunos. */
  async consentStates(athleteId: string): Promise<{ kind: ConsentKind; state: string }[]> {
    void athleteId;
    return [];
  }
}
