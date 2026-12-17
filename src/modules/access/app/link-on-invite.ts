import { Injectable, OnModuleInit } from '@nestjs/common';
import { Db } from '../../../platform/db/index.js';
import { InviteAcceptedBus, type InviteAcceptedEvent, type InviteAcceptedHandler } from '../../../platform/events/index.js';
import { AthleteLinkRepository } from '../infra/athlete-link.repository.js';

/** Aluno convidado com treinador já nasce vinculado, na transação do aceite. Mesma ordem de travas do LinkService. */
@Injectable()
export class LinkOnInviteAccepted implements InviteAcceptedHandler, OnModuleInit {
  constructor(
    private readonly bus: InviteAcceptedBus,
    private readonly db: Db,
    private readonly repo: AthleteLinkRepository,
  ) {}

  onModuleInit(): void {
    this.bus.register(this);
  }

  async handle(e: InviteAcceptedEvent): Promise<void> {
    if (!e.isAthlete || !e.coachId) return; // aluno sem treinador não recebe proposta
    if (!e.invitedBy) throw new Error('convite de aluno com treinador sem quem convidou');
    await this.repo.lockActiveAdmins(); // 1
    await this.repo.lockAthlete(e.userId); // 2 (a linha recém-criada nesta transação)
    // 3. L-90: treinador que deixou de ser treinador ativo não derruba o aceite; o aluno entra sem vínculo.
    if (!(await this.repo.lockCoach(e.coachId))) return;
    await this.repo.insert(e.userId, e.coachId, e.invitedBy);
  }
}
