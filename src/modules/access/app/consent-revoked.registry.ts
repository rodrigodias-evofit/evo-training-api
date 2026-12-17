import { Injectable } from '@nestjs/common';
import type { ConsentKind } from '../domain/consent-kind.js';

export interface ConsentRevokedEvent {
  tenantId: string;
  athleteId: string;
  kind: ConsentKind;
  textVersion: number;
  eraseData: boolean;
}
export interface ConsentRevokedHandler {
  readonly kinds: readonly ConsentKind[];
  onRevoked(e: ConsentRevokedEvent): Promise<void>;
}

/** Os módulos com dado de aluno registram o tratador em onModuleInit. O dispatch roda na transação da revogação: erro de tratador desfaz tudo. */
@Injectable()
export class ConsentRevokedRegistry {
  private readonly handlers: ConsentRevokedHandler[] = [];
  register(h: ConsentRevokedHandler): void {
    this.handlers.push(h);
  }
  async dispatch(e: ConsentRevokedEvent): Promise<void> {
    for (const h of this.handlers) if (h.kinds.includes(e.kind)) await h.onRevoked(e);
  }
}
