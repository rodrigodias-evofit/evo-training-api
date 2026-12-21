import { Injectable } from '@nestjs/common';

export interface InviteAcceptedEvent {
  tenantId: string;
  userId: string;
  coachId: string | null;
  isAthlete: boolean;
  equipment?: string[];
  invitedBy: string | null;
}
export interface InviteAcceptedHandler {
  handle(e: InviteAcceptedEvent): Promise<void>;
}

/** A HIST-ET-006 registra o tratador. `emit` roda dentro da transação do aceite: erro do tratador desfaz o aceite. */
@Injectable()
export class InviteAcceptedBus {
  private handlers: InviteAcceptedHandler[] = [];
  register(h: InviteAcceptedHandler): void {
    this.handlers.push(h);
  }
  async emit(e: InviteAcceptedEvent): Promise<void> {
    for (const h of this.handlers) await h.handle(e);
  }
}
